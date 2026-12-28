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

/* Who draws a card. A device may have it in several windows, each with inputs of its own. */
export interface HomeReader {
    clientId: string;
    deviceId: string;
}

/* A choice as it goes to the Home chat, and the projects whose readings it may print, which `requireOpen` checks before it is sent. */
export interface HomeChoice {
    label: string;
    context: string;
    about: readonly string[];
}

interface Seen {
    values: Record<string, unknown>;
    about: ReadonlySet<string>;
}

const NOTHING_SEEN: Seen = { values: {}, about: new Set() };

/* A query with its arguments filled in, against one list of open projects. */
interface Placed {
    source: HomeSource;
    args: Record<string, unknown>;
    project: ReachableProject | null;
    about: readonly string[];
    key: string;
}

function shownKey(reader: string, card: HomeCard, query: string): string {
    return JSON.stringify([reader, card.revision, query]);
}

function openProject(open: readonly ReachableProject[], projectId: string): ReachableProject {
    const project = open.find((candidate) => candidate.projectId === projectId);

    if (project === undefined) {
        throw new ChatUiRefusal('project-not-open', 'The project of this card is not open on this machine.');
    }

    return project;
}

/* The project a card names, as long as it is open here. */
function projectOf(card: HomeCard, open: readonly ReachableProject[]): ReachableProject | null {
    return card.projectId === undefined ? null : openProject(open, card.projectId);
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
    /*
     * The newest reading of a query of one version of a card, whose rows are the ones a person picks from. Kept per
     * connection, and per device for a connection that is new and has read nothing yet.
     */
    private readonly ofQuery = new Map<string, ChatUiQueryReading>();
    private readonly pending = new Map<string, Promise<ChatUiQueryReading>>();
    private readonly waiting: Array<() => void> = [];
    private active = 0;

    constructor(deps: HomeReadingsDeps) {
        this.deps = deps;
    }

    async query(reader: HomeReader, card: HomeCard, query: string, values?: Values): Promise<ChatUiQueryReading> {
        try {
            const open = await this.deps.openProjects();
            const placed = this.placed(open, card, query, values, this.held(reader, card));

            return await this.readFor(reader, card, query, placed, open);
        } catch (error) {
            return { state: 'refused', readAt: this.deps.clock.now(), ...failureOf(error) };
        }
    }

    async link(reader: HomeReader, card: HomeCard, nodeId: string, values?: Values, reads?: Reads): Promise<ChatUiLinkReading> {
        try {
            const open = await this.deps.openProjects();
            const seen = await this.seen(open, reader, card, values, reads);
            const target = uiLinkTargets(card.block, values, seen.values)[nodeId];

            if (target === undefined) {
                throw new ChatUiRefusal('link-unsupported', 'This card has no such link.');
            }

            return await this.deps.link(target.type === 'Node' ? null : projectOf(card, open), target);
        } catch (error) {
            return { state: 'plain', ...failureOf(error) };
        }
    }

    /*
     * What a choice sends to the Home chat. `live` says whether readings may fill it in: without it a choice that prints
     * one is refused, since its agent may not read other projects.
     */
    async choice(reader: HomeReader, card: HomeCard, choiceId: string, live: boolean, values?: Values, reads?: Reads): Promise<HomeChoice> {
        try {
            const { values: seen, about } = live ? await this.seen(await this.deps.openProjects(), reader, card, values, reads) : NOTHING_SEEN;
            const { label, context } = resolveUiChoice(card.block, choiceId, values, seen);

            return { label, context, about: [...about] };
        } catch (error) {
            if (!live && Object.keys(card.block.queries).length > 0) {
                // Only a choice that its readings would complete is refused for the switch; any other says what is wrong with it.
                await this.choice(reader, card, choiceId, true, values, reads);

                throw projectsNotReachable();
            }

            const { code, reason } = failureOf(error);

            throw new CodedError(code, reason);
        }
    }

    /* Refuses what was read once one of the projects it is about has closed. */
    async requireOpen(projectIds: readonly string[]): Promise<void> {
        if (projectIds.length === 0) {
            return;
        }

        const open = new Set((await this.deps.openProjects()).map(({ projectId }) => projectId));

        if (projectIds.some((projectId) => !open.has(projectId))) {
            throw new CodedError('stale-read', STALE_READ);
        }
    }

    private async readFor(
        { clientId, deviceId }: HomeReader,
        card: HomeCard,
        query: string,
        placed: Placed,
        open: readonly ReachableProject[]
    ): Promise<ChatUiQueryReading> {
        const reading = await this.read(placed, open);

        if (reading.state === 'fresh') {
            this.ofQuery.set(shownKey(deviceId, card, query), reading);
            this.ofQuery.set(shownKey(clientId, card, query), reading);
            dropOldest(this.ofQuery);
        }

        return reading;
    }

    private held({ clientId, deviceId }: HomeReader, card: HomeCard): Record<string, unknown> {
        const values: Record<string, unknown> = Object.create(null);

        for (const name of Object.keys(card.block.queries)) {
            const reading = this.ofQuery.get(shownKey(clientId, card, name)) ?? this.ofQuery.get(shownKey(deviceId, card, name));

            if (reading !== undefined) {
                values[name] = reading.value;
            }
        }

        return values;
    }

    /* What every query of the card read: the reading a client says it drew, else the newest one. A query that fails is left out. */
    private async seen(open: readonly ReachableProject[], reader: HomeReader, card: HomeCard, values: Values, reads: Reads = {}): Promise<Seen> {
        const seen: Record<string, unknown> = Object.create(null);
        const about = new Set<string>();
        const queries = Object.keys(card.block.queries).slice(0, UI_HOST_LIMITS.queries);
        const drawn = new Map(queries.flatMap((query) => (Object.hasOwn(reads, query) ? [[query, this.byId.get(reads[query]!)] as const] : [])));
        const held = this.held(reader, card);

        // The inputs were picked from what the client drew, which is not the newest reading once another window read after it.
        for (const [query, kept] of drawn) {
            if (kept !== undefined) {
                held[query] = kept.reading.value;
            }
        }

        const take = (query: string, reading: ChatUiQueryReading, placed: Placed): void => {
            if (reading.state === 'fresh') {
                seen[query] = reading.value;
                placed.about.forEach((projectId) => about.add(projectId));
            }
        };

        for (const query of queries) {
            if (!drawn.has(query)) {
                try {
                    const placed = this.placed(open, card, query, values, held);
                    take(query, await this.readFor(reader, card, query, placed, open), placed);
                } catch (error) {
                    // Left out as a reading that failed is; this only logs what nobody expected.
                    failureOf(error);
                }

                continue;
            }

            const kept = drawn.get(query);
            const placed = this.placed(open, card, query, values, held);

            if (kept?.key !== placed.key) {
                throw new ChatUiRefusal('stale-read', STALE_READ);
            }

            take(query, kept.reading, placed);
        }

        return { values: seen, about };
    }

    /* `about` is the projects a reading may tell of, and one over all of them counts only for that set of projects. */
    private placed(open: readonly ReachableProject[], card: HomeCard, query: string, values: Values, held: Readonly<Record<string, unknown>>): Placed {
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
        const project = projectOf(card, open);
        const all = args.project === null ? open.map(({ projectId }) => projectId).sort() : [];
        const named = typeof args.project === 'string' ? [openProject(open, args.project).projectId] : [];

        return {
            source,
            args,
            project,
            about: [...all, ...named, ...(project === null ? [] : [project.projectId])],
            key: JSON.stringify([name, project?.projectId ?? null, args, all])
        };
    }

    private async read({ key, source, args, project }: Placed, open: readonly ReachableProject[]): Promise<ChatUiQueryReading> {
        const kept = this.newest.get(key);

        // A failure is kept as long, so a source that is out of reach is not asked by every card in turn.
        if (kept !== undefined && this.deps.clock.now() - kept.readAt < (source.keepMs ?? UI_HOST_LIMITS.refreshMilliseconds)) {
            return kept;
        }

        const underway = this.pending.get(key);

        if (underway !== undefined) {
            return await underway;
        }

        const reading = this.run(source, args, project, open).finally(() => this.pending.delete(key));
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

    private async run(
        source: HomeSource,
        args: Record<string, unknown>,
        project: ReachableProject | null,
        open: readonly ReachableProject[]
    ): Promise<ChatUiQueryReading> {
        const { clock } = this.deps;
        const controller = new AbortController();
        const timer = clock.setTimeout(() => controller.abort(), READ_TIMEOUT_MS);

        const timedOut = new Promise<never>((_resolve, reject) =>
            controller.signal.addEventListener('abort', () => reject(new ChatUiRefusal('timed-out', 'This took too long to read.')), { once: true })
        );

        try {
            const value = copyUiValue(
                source.result.parse(await Promise.race([this.inTurn(controller.signal, () => source.read(args, project, open, controller.signal)), timedOut])),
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
