import { join } from 'node:path';
import { type ChatCore, runningInBackground } from '@adecore/agents/chat';
import type { OutboxOutcome } from '@adecore/agents/coordination';
import type { AgentEvent } from '@adecore/agents/host';
import { isWithin } from '@adecore/utils/path';
import { chatActivity, type ChatItem, type ChatTurnItem, type LaunchStatus } from '@ruimte/contracts';
import { z } from 'zod';
import { loadStoredChat } from '../chat/stored-chat.ts';
import { errorText } from '../error-text.ts';
import type { TestLaunch, WorktreeFiles, WorktreeTestStore } from '../git/worktree-tests.ts';
import type { OutboxWork, RunAfterSettleEntry } from '../outbox/outbox.ts';
import type { LaunchRunner, WorktreeRun } from './runner.ts';
import { LaunchError, type LaunchStore, type ResolvedLaunch } from './store.ts';
import { WorktreeChoicesSchema, WorktreeChoiceStore } from './worktree-choices.ts';

const FileSchema = z.object({
    // The task each project runs after a worktree chat settles, and when a person chose it.
    choices: WorktreeChoicesSchema,
    // The last settled turn each chat ran its project's task for, so neither an event nor a restart runs it twice.
    handled: z.record(z.string(), z.object({ projectId: z.string().min(1), turnId: z.string().min(1) }))
});

/*
 * What a person chose to run after a worktree chat settles, and what already ran. Under `$RUIMTE_HOME`
 * and never in a project file: an agent with a shell can rewrite `project.json`, and only a person's
 * choice here makes the daemon start anything.
 */
export class AfterSettleStore extends WorktreeChoiceStore<z.infer<typeof FileSchema>> {
    constructor(options: { path: string; now?: () => number }) {
        super(options, FileSchema, { choices: {}, handled: {} }, 'no launch runs after a chat settles until a person chooses one again');
    }

    handledTurn(chatId: string): string | null {
        return this.file.handled[chatId]?.turnId ?? null;
    }

    markHandled(projectId: string, chatId: string, turnId: string): void {
        this.file.handled[chatId] = { projectId, turnId };
        this.save();
    }

    /* The run did not start after all, so the turn is still owed one. */
    unmarkHandled(chatId: string): void {
        delete this.file.handled[chatId];
        this.save();
    }

    /* For `ProjectIndex.onPlaces`: a chat that left its project takes what it ran along. */
    places(projectId: string, ids: ReadonlySet<string>): void {
        const leaving = Object.entries(this.file.handled).filter(([chatId, entry]) => entry.projectId === projectId && !ids.has(chatId));
        for (const [chatId] of leaving) {
            delete this.file.handled[chatId];
        }
        if (leaving.length > 0) {
            this.save();
        }
    }
}

export interface AfterSettleDeps {
    store: AfterSettleStore;
    chats: Pick<ChatCore, 'get' | 'isLoading' | 'loaded' | 'hasStored' | 'create' | 'deliverNote'>;
    launches: Pick<LaunchStore, 'inWorktree'>;
    runner: Pick<LaunchRunner, 'startIn' | 'ended'>;
    /* How the runs went, per worktree, for who decides about a merge. */
    tests: Pick<WorktreeTestStore, 'filesOf' | 'running' | 'waiting' | 'held' | 'ended' | 'lapsed'>;
    projectOf(chatId: string): string | null;
    /* Whether another machine gave this chat its task, which never starts a command of this machine's project on its own. */
    isPeerChat(chatId: string): boolean;
    folderOf(projectId: string): string | null;
    /* The worktrees of the repository the folder is in, without the main checkout and without one that is gone. */
    worktreesOf(folder: string): Promise<string[]>;
    /* The project folder within its repository, which is the same in each of its worktrees. */
    pathInRepo(folder: string): Promise<string>;
    ofKind(kind: 'run-after-settle'): readonly RunAfterSettleEntry[];
    enqueue(projectId: string, target: string, work: OutboxWork): Promise<void>;
    /* Has the outbox look again at what waits for this chat. */
    wake(chatId: string): void;
}

function lastTurn(items: readonly ChatItem[]): ChatTurnItem | null {
    return items.findLast((item): item is ChatTurnItem => item.kind === 'turn') ?? null;
}

/* What a turn of the chat leaves the agent to read about the run, said in the words its launches tool takes. */
function endedPreamble(name: string, launchId: string, status: LaunchStatus): string {
    return `${endedText(name, status)} It ran in your worktree after your last turn; launch_read ${launchId} shows its output.`;
}

/* How a run in a worktree ended, as the chat in it reads it. */
export function endedText(name: string, status: LaunchStatus): string {
    if (status.stopped) {
        return `${name} was stopped.`;
    }
    return status.exitCode === null ? `${name} ended with its project.` : `${name} ended with exit code ${status.exitCode}.`;
}

/*
 * Runs a project's chosen task in a chat's worktree once that chat settles: its last turn ended done,
 * with nothing in the background, no goal holding it, nothing queued and nothing waiting on a person.
 * Hearing that only owes a `run-after-settle` entry; the outbox starts the task, once per settled turn,
 * and the chat gets notes, never a wake. A launch has one session, so while the task runs elsewhere the
 * entry waits in the outbox, which keeps the line across a restart.
 */
export class AfterSettleLaunches {
    private readonly deps: AfterSettleDeps;
    // Turns being owed right now, so two events of one settle owe it once.
    private readonly owing = new Set<string>();
    // Settled turns of chats outside any worktree, so the events after one ask git nothing again.
    private readonly outside = new Set<string>();

    constructor(deps: AfterSettleDeps) {
        this.deps = deps;
    }

    chatEvent(event: AgentEvent): void {
        if (event.event !== 'chat.event') {
            return;
        }
        const { chatId } = event.payload;
        // A streamed piece of text comes while a turn runs, which never settles a chat, and comes most often.
        if (event.payload.event.type === 'delta' || this.deps.chats.isLoading(chatId)) {
            return;
        }
        void this.consider(chatId).catch((e: unknown) => console.error(`Owing the launch after ${chatId} settled failed:`, errorText(e)));
    }

    async handle(entry: RunAfterSettleEntry): Promise<OutboxOutcome> {
        const { store, chats, tests } = this.deps;
        const { turnId, launchId, worktree } = entry.payload;
        const chatId = entry.target;
        tests.lapsed(worktree);
        if (this.deps.isPeerChat(chatId)) {
            return;
        }
        // A person who chose another task or none since takes this one along, as does a worktree that went.
        if (store.handledTurn(chatId) === turnId || store.choiceOf(entry.projectId)?.launchId !== launchId) {
            return;
        }
        const folder = this.deps.folderOf(entry.projectId);
        const worktrees = folder === null ? [] : await this.deps.worktreesOf(folder);
        if (folder === null || !worktrees.includes(worktree)) {
            return;
        }
        // A later turn may change what this run would test, and owes a run of its own once it settles.
        if (!(await loadStoredChat(chats, chatId)) || lastTurn(chats.get(chatId)?.thread.list() ?? [])?.id !== turnId) {
            return;
        }
        // Written before the start, so a restart in between misses a run rather than run it twice.
        store.markHandled(entry.projectId, chatId, turnId);
        const note = (suffix: string, text: string, preamble = text): Promise<boolean> =>
            chats.deliverNote(chatId, { noteId: `after-settle-${turnId}-${suffix}`, note: text, preamble });
        let resolved: ResolvedLaunch;
        let run: WorktreeRun;
        let launch: TestLaunch;
        let tested: WorktreeFiles | null;
        try {
            resolved = await this.deps.launches.inWorktree(entry.projectId, launchId, join(worktree, await this.deps.pathInRepo(folder)));
            launch = { projectId: entry.projectId, launchId, name: resolved.launch.name };
            if (!resolved.approved) {
                tests.held(worktree, launch);
                await note(
                    'held',
                    `${resolved.launch.name} did not run in this worktree: it waits until a person approves its command and environment again in the launch menu.`
                );
                return;
            }
            tested = await tests.filesOf(worktree);
            run = await this.deps.runner.startIn(resolved, worktree);
        } catch (e) {
            // The project or the machine is closing, and the entry runs once that is open again.
            if (e instanceof LaunchError && e.code === 'launch-closed') {
                store.unmarkHandled(chatId);
                return 'wait';
            }
            // Marked already, so the outbox trying again would run nothing; the chat hears why instead.
            await note('failed', `The task that runs after this turn did not start: ${errorText(e)}`);
            return;
        }
        const name = resolved.launch.name;
        if (run.outcome === 'running') {
            store.unmarkHandled(chatId);
            tests.waiting(worktree, launch);
            await note('waits', `${name} is already running. It runs in this worktree once that ends, unless this chat takes another turn first.`);
            void (this.deps.runner.ended(entry.projectId, launchId) ?? Promise.resolve()).then(() => this.deps.wake(chatId));
            return 'wait';
        }
        tests.running(worktree, launch);
        const ended = run.ended.then((status) => {
            tests.ended(worktree, launch, tested, status);

            return status;
        });
        await note('started', `${name} started in this worktree after this turn.`);
        void ended
            .then((status) => note('ended', endedText(name, status), endedPreamble(name, launchId, status)))
            .catch((e: unknown) => console.error(`Noting how ${name} ended in ${chatId} failed:`, errorText(e)));
    }

    private async consider(chatId: string): Promise<void> {
        // Most projects chose no task, so that is asked first; asking whether a peer gave the chat its task reads the disk.
        const projectId = this.deps.projectOf(chatId);
        const choice = projectId === null ? null : this.deps.store.choiceOf(projectId);
        const turn = choice === null ? null : this.settledTurn(chatId);
        if (projectId === null || choice === null || turn === null || (turn.endedAt ?? 0) < choice.chosenAt) {
            return;
        }
        if (this.deps.isPeerChat(chatId)) {
            return;
        }
        const key = `${chatId}\t${turn.id}`;
        if (this.deps.store.handledTurn(chatId) === turn.id || this.owing.has(key) || this.outside.has(key) || this.owes(chatId, turn.id)) {
            return;
        }
        this.owing.add(key);
        try {
            const worktree = await this.worktreeOf(projectId, chatId);
            if (worktree === null) {
                this.outside.add(key);
                return;
            }
            await this.deps.enqueue(projectId, chatId, { kind: 'run-after-settle', payload: { turnId: turn.id, launchId: choice.launchId, worktree } });
        } finally {
            this.owing.delete(key);
        }
    }

    /* The chat's last turn when the chat has settled on it; null while anything still holds the chat. */
    private settledTurn(chatId: string): ChatTurnItem | null {
        const chat = this.deps.chats.get(chatId);
        if (!chat) {
            return null;
        }
        const { info } = chat;
        if (chatActivity(info) !== 'settled') {
            return null;
        }
        const items = chat.thread.list();
        const turn = lastTurn(items);
        return turn?.state === 'done' && runningInBackground(items).length === 0 ? turn : null;
    }

    private owes(chatId: string, turnId: string): boolean {
        return this.deps.ofKind('run-after-settle').some((entry) => entry.target === chatId && entry.payload.turnId === turnId);
    }

    private async worktreeOf(projectId: string, chatId: string): Promise<string | null> {
        const folder = this.deps.folderOf(projectId);
        const cwd = this.deps.chats.get(chatId)?.info.cwd;
        if (folder === null || cwd === undefined) {
            return null;
        }
        const worktrees = await this.deps.worktreesOf(folder);
        return worktrees.find((path) => isWithin(path, cwd)) ?? null;
    }
}
