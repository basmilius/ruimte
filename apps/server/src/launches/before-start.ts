import { join, relative } from 'node:path';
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
import type { LaunchStore, ResolvedLaunch, WorktreeTaskChoices } from './store.ts';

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

    /* `present` are the worktrees the project still has; what is kept of any other goes. */
    markPrepared(projectId: string, worktree: string, madeAt: number, present: ReadonlySet<string>): void {
        for (const [path, entry] of Object.entries(this.file.prepared)) {
            if (entry.projectId === projectId && !present.has(path)) {
                delete this.file.prepared[path];
            }
        }

        this.file.prepared[worktree] = { projectId, madeAt };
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
    repoRootOf(folder: string): Promise<string>;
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
    waiting: Set<string>;
    over: { promise: Promise<Over>; resolve(over: Over): void };
    outcome: Promise<Outcome | null>;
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

function endOf(output: string | null): string | null {
    const lines = (output ?? '').trimEnd().split('\n').slice(-OUTPUT_LINES).join('\n').slice(-OUTPUT_CHARS).trim();

    return lines === '' ? null : lines;
}

/*
 * Runs a project's chosen task in a new worktree before the first chat in it starts. The chat opens held: what
 * is sent to it queues, and the queue goes out once the task ended, however it ended. Holding also owes a
 * `run-before-start` entry, so a restart runs the task again instead of leaving the chat waiting.
 */
export class BeforeStartLaunches {
    private readonly deps: BeforeStartDeps;
    // One run at a time per task, since a launch has one session: agents started together prepare their worktrees in turn.
    private readonly runs = new KeyedSerializer();
    // By worktree.
    private readonly setups = new Map<string, Setup>();
    // The chats an entry is being worked off for, with how to let each go.
    private readonly held = new Map<string, () => void>();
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

        const { promise: left, resolve: leave } = Promise.withResolvers<null>();
        this.held.set(chatId, () => leave(null));

        try {
            const outcome = await Promise.race([this.prepare(entry), left]);

            // The daemon stops: the entry and the queue stay for the next start.
            if (this.closed) {
                return 'wait';
            }

            if (outcome !== null) {
                await chats.deliverNote(chatId, { noteId: `before-start-${entry.payload.madeAt}`, ...outcome });
            }
        } finally {
            this.held.delete(chatId);

            const session = chats.get(chatId);

            if (!this.closed && session?.isRelocating === true) {
                session.endRelocate();
            }
        }
    }

    /* Stopping the agent that opened a chat drops the entry of that chat, which then waits for nothing. */
    chatEvent(event: AgentEvent): void {
        if (event.event === 'chat.event' && this.held.has(event.payload.chatId) && !this.deps.owes(event.payload.chatId)) {
            this.leave(event.payload.chatId);
        }
    }

    /* The chat is being stopped, deleted or closed with its project. */
    ended(chatId: string): void {
        if (!this.held.has(chatId)) {
            return;
        }

        // Pauses the queue, so letting go of the chat does not send what waited in it.
        this.deps.chats.get(chatId)?.cancel();
        this.leave(chatId);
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
        const { store } = this.deps;
        const { projectId, target: chatId } = entry;
        const { launchId, worktree, madeAt } = entry.payload;

        // A person who chose another task or none since takes this one along.
        if (store.isPrepared(worktree, madeAt) || store.choiceOf(projectId)?.launchId !== launchId || this.deps.isPeerChat(chatId)) {
            return null;
        }

        const folder = this.deps.folderOf(projectId);
        const worktrees = folder === null ? [] : await this.deps.worktreesOf(folder);

        if (folder === null || !worktrees.some((candidate) => candidate.path === worktree && candidate.madeAt === madeAt)) {
            return null;
        }

        const mark = (): void => store.markPrepared(projectId, worktree, madeAt, new Set(worktrees.map(({ path }) => path)));
        let resolved: ResolvedLaunch;

        try {
            const projectFolder = join(worktree, relative(await this.deps.repoRootOf(folder), folder));
            resolved = await this.deps.launches.inWorktree(projectId, launchId, projectFolder);
        } catch (e) {
            mark();

            return said(`The launch chosen to prepare this worktree did not start: ${errorText(e)}`);
        }

        const { name } = resolved.launch;

        if (!resolved.approved) {
            mark();

            return said(
                `${name} did not run in this worktree before this chat started. It waits until a person approves its command and environment again in the launch menu.`
            );
        }

        await this.deps.chats.addNote(
            chatId,
            'info',
            `${name} runs in this worktree first, and this chat starts once it ends. Stop ${name} in the launch menu to start sooner.`
        );

        return this.held.has(chatId) ? this.join(chatId, worktree, resolved, mark) : null;
    }

    private join(chatId: string, worktree: string, resolved: ResolvedLaunch, mark: () => void): Promise<Outcome | null> {
        const running = this.setups.get(worktree);

        if (running !== undefined) {
            running.waiting.add(chatId);

            return running.outcome;
        }

        const waiting = new Set([chatId]);
        const over = Promise.withResolvers<Over>();

        const outcome = this.runs.run(`${resolved.projectId}\t${resolved.launch.id}`, async () => {
            try {
                const found = waiting.size === 0 ? null : await this.run(resolved, worktree, over);

                if (found !== null && !this.closed) {
                    mark();
                }

                return found;
            } finally {
                if (this.setups.get(worktree) === setup) {
                    this.setups.delete(worktree);
                }
            }
        });

        const setup: Setup = { waiting, over, outcome };
        this.setups.set(worktree, setup);

        return outcome;
    }

    /* Null when every chat that waited left, which leaves the worktree as new as it was. */
    private async run(resolved: ResolvedLaunch, worktree: string, over: Setup['over']): Promise<Outcome | null> {
        const { runner, clock } = this.deps;
        const { projectId, launch } = resolved;
        const cancelLimit = clock.set(() => over.resolve('late'), SETUP_LIMIT_MS);

        try {
            for (;;) {
                const run = await runner.startIn(resolved, worktree);
                const ended = run.outcome === 'started' ? run.ended : (runner.ended(projectId, launch.id) ?? Promise.resolve(null));
                const first = await Promise.race<LaunchStatus | Over | null>([ended, over.promise]);

                if (first === 'left' || first === 'late') {
                    return await this.giveUp(resolved, first, run.outcome === 'started');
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

    private async giveUp(resolved: ResolvedLaunch, over: Over, ours: boolean): Promise<Outcome | null> {
        const { projectId, launch } = resolved;

        if (!ours) {
            return over === 'left'
                ? null
                : failed(
                      `${launch.name} did not run in this worktree, because it was still running somewhere else after ${SETUP_LIMIT_MINUTES} minutes.`,
                      null
                  );
        }

        const output = over === 'left' ? null : await this.outputEnd(resolved);
        await bestEffort('Stopping the launch that prepares a worktree', this.deps.runner.stop(projectId, launch.id));

        return over === 'left' ? null : failed(`${launch.name} did not end within ${SETUP_LIMIT_MINUTES} minutes, so it was stopped.`, output);
    }

    private async outputEnd({ projectId, launch }: ResolvedLaunch): Promise<string | null> {
        return endOf(await this.deps.outputOf(projectId, launch.id).catch(() => null));
    }

    private leave(chatId: string): void {
        const letGo = this.held.get(chatId);
        this.held.delete(chatId);

        for (const [worktree, setup] of this.setups) {
            if (setup.waiting.delete(chatId) && setup.waiting.size === 0) {
                // Gone from the list at once, so a chat that opens here later starts a run of its own behind this one.
                this.setups.delete(worktree);
                setup.over.resolve('left');
            }
        }

        letGo?.();
    }
}
