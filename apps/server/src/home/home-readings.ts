import { randomUUID } from 'node:crypto';
import { CodedError } from '@adecore/agents';
import { ChatUiRefusal } from '@adecore/agents/chat';
import type { Clock } from '@adecore/agents/coordination';
import { copyUiValue, resolveUiChoice, UI_HOST_LIMITS, UiBudget, UiFailure, uiLinkTargets, uiQueryArguments, type UiLinkTarget } from '@adecore/intelligent-ui';
import type { ChatUiLinkReading, ChatUiQueryReading, HomeCard } from '@ruimte/contracts';
import type { ReachableProject } from '../agent-calls/reach.ts';
import { errorText } from '../error-text.ts';
import type { HomeSource } from './home-sources.ts';

/* One Home reads every card as it opens, so what is over this waits its turn instead of failing. */
const MAX_ACTIVE = 6;
const MAX_WAITING = 64;

// From the ask on, waiting included, and well under what a client waits for an answer.
const READ_TIMEOUT_MS = 15_000;

const MAX_READING_BYTES = 64 * 1024;
const MAX_KEPT = 256;

const STALE_READ = 'This card read its data again. Try once more.';

type Values = Readonly<Record<string, unknown>> | undefined;
type Reads = Readonly<Record<string, string>> | undefined;

interface KeptReading {
    /* What was read: the source with its arguments and the project, shared by every card that asks the same. */
    key: string;
    reading: ChatUiQueryReading;
}

interface HomeReadingsDeps {
    sources: Readonly<Record<string, HomeSource>>;
    openProjects(): Promise<ReachableProject[]>;
    link(project: ReachableProject | null, target: UiLinkTarget): Promise<ChatUiLinkReading>;
    clock: Clock;
}

/* Refuses a choice that would tell an agent what a card read while agents may not reach the other projects. */
export function projectsNotReachable(): CodedError {
    return new CodedError('projects-not-reachable', 'Agents may not reach your other projects, and this choice needs what the card read there.');
}

function failureOf(error: unknown): { code: string; reason: string } {
    if (error instanceof ChatUiRefusal) {
        return { code: error.reason, reason: error.message };
    }

    if (error instanceof CodedError || error instanceof UiFailure) {
        return { code: String(error.code), reason: error.message };
    }

    // The words of anything else are for the log; a person cannot act on them.
    console.error('Reading a card on Home failed:', errorText(error));

    return { code: 'read-failed', reason: 'This could not be read.' };
}

function shownKey(deviceId: string, card: HomeCard, query: string): string {
    return JSON.stringify([deviceId, card.revision, query]);
}

function dropOldest(kept: Map<string, unknown>): void {
    while (kept.size > MAX_KEPT) {
        kept.delete(kept.keys().next().value!);
    }
}

/*
 * Reads the live data of the cards on Home for the clients that draw them. A reading answers everybody who asks
 * within ten seconds, and it never goes to an agent (`apps/server/src/home/CLAUDE.md`).
 */
export class HomeReadings {
    private readonly deps: HomeReadingsDeps;
    private readonly byId = new Map<string, KeptReading>();
    private readonly newest = new Map<string, ChatUiQueryReading>();
    /* The newest reading of a query of one version of a card on one device, whose rows are the ones a person picks from. */
    private readonly ofQuery = new Map<string, ChatUiQueryReading>();
    private readonly pending = new Map<string, Promise<ChatUiQueryReading>>();
    private readonly waiting: Array<() => void> = [];
    private active = 0;

    constructor(deps: HomeReadingsDeps) {
        this.deps = deps;
    }

    async query(deviceId: string, card: HomeCard, query: string, values?: Values): Promise<ChatUiQueryReading> {
        try {
            const { source, args, project, key } = await this.placed(card, query, values, this.held(deviceId, card));
            const reading = await this.read(key, source, args, project);

            if (reading.state === 'fresh') {
                this.ofQuery.set(shownKey(deviceId, card, query), reading);
                dropOldest(this.ofQuery);
            }

            return reading;
        } catch (error) {
            return { state: 'refused', readAt: this.deps.clock.now(), ...failureOf(error) };
        }
    }

    async link(deviceId: string, card: HomeCard, nodeId: string, values?: Values, reads?: Reads): Promise<ChatUiLinkReading> {
        try {
            const target = uiLinkTargets(card.block, values, await this.seen(deviceId, card, values, reads))[nodeId];

            if (target === undefined) {
                throw new ChatUiRefusal('link-unsupported', 'This card has no such link.');
            }

            return await this.deps.link(target.type === 'Node' ? null : await this.projectOf(card), target);
        } catch (error) {
            return { state: 'plain', ...failureOf(error) };
        }
    }

    /*
     * The label and context of a choice, which go to the Home chat as a message. `live` says whether readings may fill
     * them in: without it a choice that prints one is refused, since its agent may not read other projects.
     */
    async choice(
        deviceId: string,
        card: HomeCard,
        choiceId: string,
        live: boolean,
        values?: Values,
        reads?: Reads
    ): Promise<{ label: string; context: string }> {
        try {
            const scope = live ? await this.scope() : null;
            const seen = live ? await this.seen(deviceId, card, values, reads) : {};

            // One query may read for seconds, and what an earlier one read of a project that closed meanwhile goes to no agent.
            if (live && (await this.scope()) !== scope) {
                throw new ChatUiRefusal('stale-read', STALE_READ);
            }

            const { label, context } = resolveUiChoice(card.block, choiceId, values, seen);

            return { label, context };
        } catch (error) {
            if (!live && Object.keys(card.block.queries).length > 0) {
                throw projectsNotReachable();
            }

            const { code, reason } = failureOf(error);

            throw new CodedError(code, reason);
        }
    }

    /* The projects open now, which is what a query that names none reads. */
    private async scope(): Promise<string> {
        const open = await this.deps.openProjects();

        return JSON.stringify(open.map(({ projectId }) => projectId).sort());
    }

    private held(deviceId: string, card: HomeCard): Record<string, unknown> {
        const values: Record<string, unknown> = Object.create(null);

        for (const name of Object.keys(card.block.queries)) {
            const reading = this.ofQuery.get(shownKey(deviceId, card, name));

            if (reading !== undefined) {
                values[name] = reading.value;
            }
        }

        return values;
    }

    /* What every query of the card read: the reading a client says it drew, else the newest one. A query that fails is left out. */
    private async seen(deviceId: string, card: HomeCard, values: Values, reads: Reads): Promise<Record<string, unknown>> {
        const seen: Record<string, unknown> = Object.create(null);
        const held = this.held(deviceId, card);

        for (const query of Object.keys(card.block.queries).slice(0, UI_HOST_LIMITS.queries)) {
            const readId = reads !== undefined && Object.hasOwn(reads, query) ? reads[query] : undefined;

            if (readId === undefined) {
                const reading = await this.query(deviceId, card, query, values);

                if (reading.state === 'fresh') {
                    seen[query] = reading.value;
                }

                continue;
            }

            const kept = this.byId.get(readId);
            const { key } = await this.placed(card, query, values, held);

            if (kept?.key !== key) {
                throw new ChatUiRefusal('stale-read', STALE_READ);
            }

            seen[query] = kept.reading.value;
        }

        return seen;
    }

    /* The project a card names, as long as it is open here. */
    private async projectOf(card: HomeCard): Promise<ReachableProject | null> {
        return card.projectId === undefined ? null : await this.openProject(card.projectId);
    }

    private async openProject(projectId: string): Promise<ReachableProject> {
        const project = (await this.deps.openProjects()).find((candidate) => candidate.projectId === projectId);

        if (project === undefined) {
            throw new ChatUiRefusal('project-not-open', 'The project of this card is not open on this machine.');
        }

        return project;
    }

    private async placed(
        card: HomeCard,
        query: string,
        values: Values,
        held: Readonly<Record<string, unknown>>
    ): Promise<{ source: HomeSource; args: Record<string, unknown>; project: ReachableProject | null; key: string }> {
        const { queries } = card.block;

        if (!Object.hasOwn(queries, query) || Object.keys(queries).length > UI_HOST_LIMITS.queries) {
            throw new ChatUiRefusal('query-undeclared', 'This card does not declare that query.');
        }

        const name = queries[query]!.source;

        if (!Object.hasOwn(this.deps.sources, name)) {
            throw new ChatUiRefusal('source-unregistered', 'This machine does not know what this card reads.');
        }

        const source = this.deps.sources[name]!;
        const args = source.args.parse(uiQueryArguments(card.block, query, values, {}, held)) as Record<string, unknown>;
        const project = await this.projectOf(card);
        // The source checks the projects as it reads, but a reading that is kept would outlive the project it is about.
        const scope = args.project === null ? await this.scope() : null;

        if (typeof args.project === 'string') {
            await this.openProject(args.project);
        }

        return { source, args, project, key: JSON.stringify([name, project?.projectId ?? null, args, scope]) };
    }

    private async read(key: string, source: HomeSource, args: Record<string, unknown>, project: ReachableProject | null): Promise<ChatUiQueryReading> {
        const kept = this.newest.get(key);

        // A failure is kept as long, so a source that is out of reach is not asked by every card in turn.
        if (kept !== undefined && this.deps.clock.now() - kept.readAt < (source.keepMs ?? UI_HOST_LIMITS.refreshMilliseconds)) {
            return kept;
        }

        const underway = this.pending.get(key);

        if (underway !== undefined) {
            return await underway;
        }

        const reading = this.run(source, args, project).finally(() => this.pending.delete(key));
        this.pending.set(key, reading);
        const read = await reading;
        this.newest.set(key, read);
        dropOldest(this.newest);

        if (read.readId !== undefined) {
            this.byId.set(read.readId, { key, reading: read });
            dropOldest(this.byId);
        }

        return read;
    }

    private async run(source: HomeSource, args: Record<string, unknown>, project: ReachableProject | null): Promise<ChatUiQueryReading> {
        const { clock } = this.deps;
        const controller = new AbortController();
        const timer = clock.setTimeout(() => controller.abort(), READ_TIMEOUT_MS);

        const timedOut = new Promise<never>((_resolve, reject) =>
            controller.signal.addEventListener('abort', () => reject(new ChatUiRefusal('timed-out', 'This took too long to read.')), { once: true })
        );

        try {
            const value = copyUiValue(
                source.result.parse(await Promise.race([this.inTurn(controller.signal, () => source.read(args, project, controller.signal)), timedOut])),
                new UiBudget()
            );

            if (Buffer.byteLength(JSON.stringify(value)) > MAX_READING_BYTES) {
                throw new ChatUiRefusal('result-too-large', 'This is too much to show on a card.');
            }

            return { state: 'fresh', value, readId: randomUUID(), readAt: clock.now() };
        } catch (error) {
            return { state: 'failed', readAt: clock.now(), ...failureOf(error) };
        } finally {
            clock.clearTimeout(timer);
        }
    }

    /* Runs the work once there is room. Work past its time keeps its room until it really ends, so slow sources never pile up. */
    private async inTurn<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
        if (this.active >= MAX_ACTIVE) {
            if (this.waiting.length >= MAX_WAITING) {
                throw new ChatUiRefusal('busy', 'Too much is being read at once.');
            }

            // Whoever ends hands its room over, so `active` stays as it is.
            await new Promise<void>((resolve) => this.waiting.push(resolve));
        } else {
            this.active++;
        }

        try {
            signal.throwIfAborted();

            return await work();
        } finally {
            const next = this.waiting.shift();

            if (next === undefined) {
                this.active--;
            } else {
                next();
            }
        }
    }
}
