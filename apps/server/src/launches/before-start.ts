import { join } from 'node:path';
import type { ChatCore, ChatSession } from '@adecore/agents/chat';
import type { OutboxOutcome } from '@adecore/agents/coordination';
import type { AgentEvent } from '@adecore/agents/host';
import { KeyedSerializer } from '@adecore/utils/async';
import { isWithin } from '@adecore/utils/path';
import type { LaunchStatus, Worktree } from '@ruimte/contracts';
import { z } from 'zod';
import { bestEffort } from '../best-effort.ts';
import { errorText } from '../error-text.ts';
import { JsonFileStore } from '../json-file-store.ts';
import type { OutboxWork, RunBeforeStartEntry } from '../outbox/outbox.ts';
import { endedText } from './after-settle.ts';
import type { LaunchClock, LaunchRunner } from './runner.ts';
import { LaunchError, type LaunchStore, type ResolvedLaunch, type WorktreeTaskChoices } from './store.ts';

const SETUP_LIMIT_MINUTES = 10;
export const SETUP_LIMIT_MS = SETUP_LIMIT_MINUTES * 60_000;

// How much of a failed task's output the chat reads.
const OUTPUT_LINES = 30;
const OUTPUT_CHARS = 3_000;

const FileSchema = z.object({
    // The task each project runs in a new worktree, and when a person chose it.
    choices: z.record(z.string(), z.object({ launchId: z.string().min(1), chosenAt: z.number() })),
    // By path, the worktrees it ran in and when each was made, since a new worktree may take the path of one that is gone.
    prepared: z.record(z.string(), z.object({ projectId: z.string().min(1), madeAt: z.number() }))
});
type BeforeStartFile = z.infer<typeof FileSchema>;

/*
 * What a person chose to run in a new worktree before its first chat starts, and where it ran. Under
 * `$RUIMTE_HOME` and never in a project file, for the reason `AfterSettleStore` gives.
 */
export class BeforeStartStore implements WorktreeTaskChoices {
    private readonly store: JsonFileStore<BeforeStartFile>;
    private readonly now: () => number;
    private readonly file: BeforeStartFile;

    constructor(options: { path?: string; now?: () => number } = {}) {
        this.store = new JsonFileStore(options.path, FileSchema, 'no launch prepares a new worktree until a person chooses one again');
        this.now = options.now ?? Date.now;
        this.file = this.store.read() ?? { choices: {}, prepared: {} };
    }

    choiceOf(projectId: string): { launchId: string; chosenAt: number } | null {
        return this.file.choices[projectId] ?? null;
    }

    /* The projects that chose a task. */
    projects(): string[] {
        return Object.keys(this.file.choices);
    }

    async choose(projectId: string, launchId: string | null): Promise<void> {
        if (launchId === null) {
            delete this.file.choices[projectId];
        } else {
            this.file.choices[projectId] = { launchId, chosenAt: this.now() };
        }

        this.save();
    }

    isPrepared(worktree: string, madeAt: number): boolean {
        return this.file.prepared[worktree]?.madeAt === madeAt;
    }

    markPrepared(projectId: string, worktree: string, madeAt: number): void {
        this.file.prepared[worktree] = { projectId, madeAt };
        this.save();
    }

    /* `present` are the worktrees the project has at this moment; what is kept of any other goes. */
    forgetGone(projectId: string, present: ReadonlySet<string>): void {
        const gone = Object.entries(this.file.prepared).filter(([path, entry]) => entry.projectId === projectId && !present.has(path));

        if (gone.length === 0) {
            return;
        }

        for (const [path] of gone) {
            delete this.file.prepared[path];
        }

        this.save();
    }

    private save(): void {
        this.store.write(this.file);
    }
}

type OpeningChat = Pick<ChatSession, 'id' | 'info' | 'beginRelocate' | 'endRelocate'>;

export interface BeforeStartDeps {
    store: BeforeStartStore;
    chats: Pick<ChatCore, 'get' | 'loaded' | 'hasStored' | 'create' | 'addNote' | 'deliverNote'>;
    launches: Pick<LaunchStore, 'inWorktree'>;
    runner: Pick<LaunchRunner, 'startIn' | 'ended' | 'stop'>;
    clock: Pick<LaunchClock, 'set'>;
    /* The screen and scrollback of the task's last run; null when there is none. */
    outputOf(projectId: string, launchId: string): Promise<string | null>;
    /* Null as well for a chat a client opens before the project that places it is saved. */
    projectOf(chatId: string): string | null;
    /* Whether another machine gave this chat its task, which never starts a command of this machine's project on its own. */
    isPeerChat(chatId: string): boolean;
    folderOf(projectId: string): string | null;
    /* The worktrees of the repository the folder is in, without the main checkout and without one that is gone. */
    worktreesOf(folder: string): Promise<Pick<Worktree, 'path' | 'projectId' | 'madeAt'>[]>;
    /* The project folder within its repository, which is the same in each of its worktrees. */
    pathInRepo(folder: string): Promise<string>;
    /* Queues the prompt an agent's node was made with, ahead of what was sent since. It stays stored until then, since the queue of a chat loses the brief beside it in a restart. */
    sendFirstPrompt(chatId: string): Promise<void>;
    /* Whether the chat's `run-before-start` entry still stands. */
    owes(chatId: string): boolean;
    enqueue(projectId: string, target: string, work: OutboxWork): Promise<void>;
}

/* What the preparation of a worktree came to: the line a person reads, and what the agent hears before its first prompt. */
interface Outcome {
    note: string;
    preamble: string;
}

/* Why a run is waited for no longer: it took too long, or every chat that waited is gone. */
type Over = 'late' | 'left';

/* One preparation, which every chat that opens in the worktree meanwhile waits for. */
interface Setup {
    entry: RunBeforeStartEntry;
    waiting: Set<string>;
    // Whether its turn came; until then another choice lets its chats go.
    started: boolean;
    over: { promise: Promise<Over>; resolve(over: Over): void };
    letGo(): void;
    outcome: Promise<Outcome | null>;
}

/* What a worktree gets now: the task to run in it, or what its chats hear instead, with null for nothing. */
type Plan = { resolved: ResolvedLaunch; mark(): void } | { outcome: Outcome | null };

/* A chat an entry is being worked off for. */
interface Held {
    leave(): void;
    // Settles once the chat waits no longer and its queue stands as it stays.
    released: Promise<void>;
}

function said(text: string): Outcome {
    return { note: text, preamble: text };
}

function failed(text: string, output: string | null): Outcome {
    const shown = output === null ? '' : `\n\n${output}`;

    return {
        note: `${text}${shown}`,
        preamble: `${text} It prepares a new worktree before you start, so what it sets up may be missing here.${output === null ? '' : ` The end of its output:${shown}`}`
    };
}

/* The machine ends no task on a clock, so a slow one goes on beside the chat. */
function stillRuns(name: string, output: string | null): Outcome {
    const text = `${name} still runs in this worktree after ${SETUP_LIMIT_MINUTES} minutes, so this chat starts now. What it sets up may be missing here until it ends.`;

    return said(output === null ? text : `${text} The end of its output so far:\n\n${output}`);
}

function endOf(output: string | null): string | null {
    const lines = (output ?? '').trimEnd().split('\n').slice(-OUTPUT_LINES).join('\n').slice(-OUTPUT_CHARS).trim();

    return lines === '' ? null : lines;
}

/*
 * Runs a project's chosen task in a new worktree before the first chat in it starts. The chat opens held: what
 * is sent to it queues, and the queue goes out once the task ended, however it ended, or passed the limit.
 * Holding also owes a `run-before-start` entry, so a restart runs the task again instead of leaving the chat waiting.
 */
export class BeforeStartLaunches {
    private readonly deps: BeforeStartDeps;
    // One run at a time per task, since a launch has one session: agents started together prepare their worktrees in turn.
    private readonly runs = new KeyedSerializer();
    // By worktree.
    private readonly setups = new Map<string, Setup>();
    private readonly held = new Map<string, Held>();
    // The tasks that passed the limit and still run, which no worktree in line waits for.
    private readonly overdue = new Set<string>();
    private closed = false;

    constructor(deps: BeforeStartDeps) {
        this.deps = deps;
    }

    /* A chat opens, with its first prompt still to come: held when its worktree is new and a task prepares those. */
    async opening(chat: OpeningChat): Promise<void> {
        if (this.deps.owes(chat.id)) {
            chat.beginRelocate();

            return;
        }

        try {
            const owed = await this.owedFor(chat);

            if (owed === null) {
                return;
            }

            // The hold of a move to another folder: messages queue and nothing else opens a turn until it ends.
            chat.beginRelocate();
            await this.deps.enqueue(owed.projectId, chat.id, { kind: 'run-before-start', payload: owed.payload });
        } catch (e) {
            // A chat has to open either way.
            console.error(`Preparing the worktree of chat ${chat.id} failed:`, errorText(e));

            if (this.deps.chats.get(chat.id)?.isRelocating === true) {
                chat.endRelocate();
            }
        }
    }

    async handle(entry: RunBeforeStartEntry): Promise<OutboxOutcome> {
        const { chats } = this.deps;
        const chatId = entry.target;

        // After a restart nobody may have opened the chat yet, and its prompt waits in its stored queue.
        await chats.loaded(chatId);

        if (chats.get(chatId) === undefined) {
            if (!(await chats.hasStored(chatId))) {
                return;
            }

            await chats.create({ chatId });
        }

        const { promise: left, resolve: leave } = Promise.withResolvers<'left'>();
        const { promise: released, resolve: release } = Promise.withResolvers<void>();
        this.held.set(chatId, { leave: () => leave('left'), released });

        try {
            const outcome = await Promise.race([this.prepare(entry), left]);

            // The daemon stops: the entry, the first prompt and the queue stay for the next start.
            if (this.closed) {
                return 'wait';
            }

            if (outcome === 'left') {
                // Pauses the queue, so letting go of the chat does not send what waits in it.
                chats.get(chatId)?.cancel();
            } else if (outcome !== null) {
                await chats.deliverNote(chatId, { noteId: `before-start-${entry.payload.madeAt}`, ...outcome });
            }
        } finally {
            if (!this.closed && chats.get(chatId)?.isRelocating === true) {
                await bestEffort('Queueing the first prompt of a chat', this.deps.sendFirstPrompt(chatId));
                chats.get(chatId)?.endRelocate();
            }

            this.held.delete(chatId);
            release();
        }
    }

    /* Stopping the agent that opened a chat drops the entry of that chat, which then waits for nothing. */
    chatEvent(event: AgentEvent): void {
        if (event.event === 'chat.event' && this.held.has(event.payload.chatId) && !this.deps.owes(event.payload.chatId)) {
            this.leave(event.payload.chatId);
        }
    }

    /* The chat is being stopped, deleted or closed with its project; that goes on once the chat waits no longer. */
    async ended(chatId: string): Promise<void> {
        const held = this.held.get(chatId);

        if (held !== undefined) {
            this.leave(chatId);
            await held.released;
        }
    }

    /* A person chose what prepares the worktrees of this project: the ones in line for another task start at once. */
    choiceChanged(projectId: string): void {
        const launchId = this.deps.store.choiceOf(projectId)?.launchId;

        for (const [worktree, setup] of this.setups) {
            if (!setup.started && setup.entry.projectId === projectId && setup.entry.payload.launchId !== launchId) {
                this.setups.delete(worktree);
                setup.letGo();
            }
        }
    }

    /* The daemon stops. Every run ends with its session, which must not start the chats that wait for it. */
    close(): void {
        this.closed = true;
    }

    private async owedFor(chat: OpeningChat): Promise<{ projectId: string; payload: RunBeforeStartEntry['payload'] } | null> {
        const { store } = this.deps;
        const placedIn = this.deps.projectOf(chat.id);

        for (const projectId of placedIn === null ? store.projects() : [placedIn]) {
            const choice = store.choiceOf(projectId);
            const folder = choice === null ? null : this.deps.folderOf(projectId);

            if (choice === null || folder === null) {
                continue;
            }

            const worktree = (await this.deps.worktreesOf(folder)).find(({ path }) => isWithin(path, chat.info.cwd));

            // Only the register says when a worktree was made, so one made outside Ruimte is not known to be new.
            if (worktree?.madeAt === undefined || worktree.madeAt < choice.chosenAt || store.isPrepared(worktree.path, worktree.madeAt)) {
                continue;
            }

            if ((placedIn === null && worktree.projectId !== projectId) || this.deps.isPeerChat(chat.id)) {
                continue;
            }

            return { projectId, payload: { launchId: choice.launchId, worktree: worktree.path, madeAt: worktree.madeAt } };
        }

        return null;
    }

    /* Null when there is nothing to tell the chat. */
    private async prepare(entry: RunBeforeStartEntry): Promise<Outcome | null> {
        const chatId = entry.target;
        const plan = await this.planOf(entry);

        if ('outcome' in plan) {
            return plan.outcome;
        }

        const { name } = plan.resolved.launch;
        const text = `${name} runs in this worktree first, and this chat starts once it ends. Stop ${name} in the launch menu to start sooner.`;
        const items = this.deps.chats.get(chatId)?.thread.list() ?? [];

        // A restart prepares the worktree again, and the note of the first time still stands.
        if (!items.some((item) => item.kind === 'note' && item.text === text)) {
            await this.deps.chats.addNote(chatId, 'info', text);
        }

        return this.held.has(chatId) ? this.join(entry) : null;
    }

    /* Read again when the turn of a worktree in line comes, since the choice, the command and the approval may have changed by then. */
    private async planOf(entry: RunBeforeStartEntry): Promise<Plan> {
        const { store } = this.deps;
        const { projectId, target: chatId } = entry;
        const { launchId, worktree, madeAt } = entry.payload;

        // A person who chose another task or none since takes this one along.
        if (store.isPrepared(worktree, madeAt) || store.choiceOf(projectId)?.launchId !== launchId || this.deps.isPeerChat(chatId)) {
            return { outcome: null };
        }

        const mark = (): void => store.markPrepared(projectId, worktree, madeAt);
        const folder = this.deps.folderOf(projectId);
        let worktrees: Awaited<ReturnType<BeforeStartDeps['worktreesOf']>>;

        try {
            worktrees = folder === null ? [] : await this.deps.worktreesOf(folder);
        } catch (e) {
            // Thrown on, the chat would start and the outbox would then prepare the worktree under it.
            mark();

            return { outcome: said(`The launch chosen to prepare this worktree did not start: ${errorText(e)}`) };
        }

        if (folder === null || !worktrees.some((candidate) => candidate.path === worktree && candidate.madeAt === madeAt)) {
            return { outcome: null };
        }

        // Here and not when the run ends, since a worktree made and prepared meanwhile is not in this list.
        store.forgetGone(projectId, new Set(worktrees.map(({ path }) => path)));

        let resolved: ResolvedLaunch;

        try {
            resolved = await this.deps.launches.inWorktree(projectId, launchId, join(worktree, await this.deps.pathInRepo(folder)));
        } catch (e) {
            // The menu shows no launch that is gone, so a person could not turn this off there.
            if (e instanceof LaunchError && e.code === 'launch-not-found') {
                if (store.choiceOf(projectId)?.launchId === launchId) {
                    await store.choose(projectId, null);
                }

                return { outcome: said('The launch chosen to prepare new worktrees is gone, so none runs from now on. Choose another in the launch menu.') };
            }

            mark();

            return { outcome: said(`The launch chosen to prepare this worktree did not start: ${errorText(e)}`) };
        }

        if (!resolved.approved) {
            mark();

            return {
                outcome: said(
                    `${resolved.launch.name} did not run in this worktree before this chat started. It waits until a person approves its command and environment again in the launch menu.`
                )
            };
        }

        return { resolved, mark };
    }

    private join(entry: RunBeforeStartEntry): Promise<Outcome | null> {
        const { launchId, worktree } = entry.payload;
        const running = this.setups.get(worktree);

        if (running !== undefined) {
            running.waiting.add(entry.target);

            return running.outcome;
        }

        const { promise: dropped, resolve: drop } = Promise.withResolvers<null>();

        const outcome = this.runs.run(`${entry.projectId}\t${launchId}`, async () => {
            // Every chat that waited left while it was in line, or a person chose something else.
            if (this.closed || this.setups.get(worktree) !== setup) {
                return null;
            }

            setup.started = true;

            try {
                const plan = await this.planOf(entry);

                if ('outcome' in plan) {
                    return plan.outcome;
                }

                const found = await this.run(plan.resolved, worktree, setup.over);

                if (found !== null && !this.closed) {
                    plan.mark();
                }

                return found;
            } finally {
                if (this.setups.get(worktree) === setup) {
                    this.setups.delete(worktree);
                }
            }
        });

        const setup: Setup = {
            entry,
            waiting: new Set([entry.target]),
            started: false,
            over: Promise.withResolvers<Over>(),
            letGo: () => drop(null),
            outcome: Promise.race([outcome, dropped])
        };

        this.setups.set(worktree, setup);

        return setup.outcome;
    }

    /* Null when every chat that waited left, which leaves the worktree as new as it was. */
    private async run(resolved: ResolvedLaunch, worktree: string, over: Setup['over']): Promise<Outcome | null> {
        const { runner, clock } = this.deps;
        const { projectId, launch } = resolved;
        const key = `${projectId}\t${launch.id}`;

        if (this.overdue.has(key)) {
            return failed(`${launch.name} did not run in this worktree, because it was still running somewhere else.`, null);
        }

        const cancelLimit = clock.set(() => over.resolve('late'), SETUP_LIMIT_MS);

        try {
            for (;;) {
                const run = await runner.startIn(resolved, worktree);
                const ended = run.outcome === 'started' ? run.ended : (runner.ended(projectId, launch.id) ?? Promise.resolve(null));
                const first = await Promise.race<LaunchStatus | Over | null>([ended, over.promise]);

                if (first === 'left') {
                    if (run.outcome === 'started') {
                        await bestEffort('Stopping the launch that prepares a worktree', runner.stop(projectId, launch.id));
                    }

                    return null;
                }

                if (first === 'late') {
                    this.overdue.add(key);
                    void ended.finally(() => this.overdue.delete(key));

                    return run.outcome === 'started'
                        ? stillRuns(launch.name, await this.outputEnd(resolved))
                        : failed(
                              `${launch.name} did not run in this worktree, because it was still running somewhere else after ${SETUP_LIMIT_MINUTES} minutes.`,
                              null
                          );
                }

                // A run a person started, in the project folder or elsewhere; the launch is free now.
                if (run.outcome === 'running' || first === null) {
                    continue;
                }

                const text = endedText(launch.name, first);

                if (first.exitCode === 0 && !first.stopped) {
                    return { note: text, preamble: `${text} It ran in your worktree before you started.` };
                }

                return failed(text, await this.outputEnd(resolved));
            }
        } catch (e) {
            return failed(`${launch.name} did not start in this worktree: ${errorText(e)}`, null);
        } finally {
            cancelLimit();
        }
    }

    private async outputEnd({ projectId, launch }: ResolvedLaunch): Promise<string | null> {
        return endOf(await this.deps.outputOf(projectId, launch.id).catch(() => null));
    }

    private leave(chatId: string): void {
        const held = this.held.get(chatId);
        this.held.delete(chatId);

        for (const [worktree, setup] of this.setups) {
            if (setup.waiting.delete(chatId) && setup.waiting.size === 0) {
                // Gone from the list at once, so a chat that opens here later starts a run of its own behind this one.
                this.setups.delete(worktree);
                setup.over.resolve('left');
            }
        }

        held?.leave();
    }
}
