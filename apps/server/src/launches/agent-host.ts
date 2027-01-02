import type { LaunchConfig, LaunchConfigEntry, LaunchConfigKind, LaunchSourceFailure, LaunchStartResult, LaunchStatus } from '@ruimte/contracts';
import type { WorktreePlace } from '../git/worktree-place.ts';
import type { WorktreePort } from '../git/worktree-ports.ts';
import { worktreeOf, type LaunchApprovalRequests, type UnheardOutcome } from './approval-requests.ts';
import type { LaunchRunner } from './runner.ts';
import { startedMembersOf, startsApproved, type AgentSave, type AgentSaveOptions, type LaunchStore, type ResolvedLaunch } from './store.ts';

/* A launch of a project as an agent sees it: what it is, whether a person approved it here, and what runs of it now. */
export interface LaunchReading {
    launchId: string;
    name: string;
    kind: LaunchConfigKind;
    /* For the worktree it was asked about, or for the project folder. A group counts once every launch it starts is (`startsApproved`). */
    approved: boolean;
    url: string | null;
    port: number | null;
    members: string[];
    /* The folder a start runs it in; null for a group, whose members each have one. */
    cwd: string | null;
    /* The folder it last ran in, a worktree the daemon ran it in included; null for one that has not run since the daemon started. */
    ranIn: string | null;
    /* Null for one that has not run since the daemon started, and for a group. */
    status: LaunchStatus | null;
    /* What a person calls the source of an extension that lists it; null for a launch of the project's own files. */
    source: string | null;
}

/* What an agent's save came to, as the store says it (`AgentSave`), without the rev the tools never show. */
export type LaunchSaved = Omit<AgentSave, 'rev'>;

/*
 * A start as an agent hears it. A held one says where its card stands, and how the last card of that chat for the launch
 * ended when that woke nobody, which the chat hears only here.
 */
export interface AgentLaunchStart extends LaunchStartResult {
    card?: 'yours' | 'another-chat' | 'project';
    previous?: UnheardOutcome;
}

/*
 * The launches of a project. Every start through here is an agent's, so only a launch approved on this
 * machine starts, and a stop is Ctrl+C and then SIGTERM, never a kill. With `place`, the worktree of the agent that
 * asks, a launch is read, started and stopped there; without it, in the project folder.
 */
export interface LaunchHost {
    list(projectId: string, place?: WorktreePlace | null): Promise<LaunchReading[]>;
    /* The launch sources of extensions that failed, so an agent does not read a missing launch as one that does not exist. */
    failures(projectId: string): Promise<LaunchSourceFailure[]>;
    /* The port the launches of a worktree get and the variable they read it from; null when the project gives none. */
    portOf(projectId: string, place: WorktreePlace): Promise<WorktreePort | null>;
    /* The screen and scrollback of the launch's terminal; null when it has not run since the daemon started. */
    text(projectId: string, launchId: string, place?: WorktreePlace | null): Promise<string | null>;
    /* `chatId` is the AI chat of this machine that asks, under which a card for a held start stands; null raises the project's card. */
    start(projectId: string, launchId: string, restart: boolean, chatId: string | null, place?: WorktreePlace | null): Promise<AgentLaunchStart>;
    /* How many of its launches ran and are being stopped. `worktree` as `LaunchRunner.stop` takes it. */
    stop(projectId: string, launchId: string, worktree?: string | null): Promise<number>;
    /* The launches as their files hold them, which an agent's edit starts from. */
    entries(projectId: string): Promise<LaunchConfigEntry[]>;
    /*
     * One that exists keeps its file. `approve` is for an agent of this machine in Full access only, which the action
     * judges, and approves only what the save decided; `expected` is the launch as the agent read it (`LaunchStore.saveByAgent`).
     */
    save(projectId: string, launch: LaunchConfig, shared: boolean, options: Required<AgentSaveOptions>): Promise<LaunchSaved>;
}

/* Where a card stands for the chat that asked. */
function cardFor(chatId: string | null, owner: string | null | undefined): AgentLaunchStart['card'] {
    if (owner === null || owner === undefined) {
        return 'project';
    }

    return owner === chatId ? 'yours' : 'another-chat';
}

/* Where the run stands that a caller in `place` means: its own worktree, or the project folder for a launch with no place in it. */
function runIn(entry: ResolvedLaunch, place: WorktreePlace | null): string | null | undefined {
    return place === null ? undefined : (entry.worktree ?? null);
}

/*
 * The launches as the tools reach them. The actor of a start is fixed to an agent here rather than passed
 * in, so no tool can approve a launch on its way or ask for a person's Force stop, and a save is the store's
 * `saveByAgent`, which approves only what an agent in Full access saved.
 */
export function agentLaunches(
    store: Pick<LaunchStore, 'resolveAll' | 'read' | 'saveByAgent'>,
    runner: Pick<LaunchRunner, 'list' | 'inPlace' | 'portOf' | 'ranIn' | 'sessionOf' | 'start' | 'restart' | 'stop'>,
    screenOf: (sessionId: string) => Promise<string | null>,
    cards: Pick<LaunchApprovalRequests, 'ownerOf' | 'takeUnheard'>
): LaunchHost {
    return {
        list: async (projectId, place = null) => {
            const resolved = await store.resolveAll(projectId, place);
            const statuses = new Map(runner.list().map((status) => [status.sessionId, status]));

            return Promise.all(
                resolved.map(async (entry) => {
                    const { launch } = entry;
                    const { url, port, cwd } = await runner.inPlace(entry);
                    const sessionId = runner.sessionOf(projectId, launch.id, runIn(entry, place));
                    const status = sessionId === null ? null : (statuses.get(sessionId) ?? null);

                    return {
                        launchId: launch.id,
                        name: launch.name,
                        kind: launch.kind,
                        approved: startsApproved(entry, resolved),
                        url,
                        port: status?.port ?? port,
                        members: launch.kind === 'group' ? (launch.launches ?? []) : [],
                        cwd: launch.kind === 'group' ? null : cwd,
                        ranIn: runner.ranIn(projectId, launch.id, runIn(entry, place)),
                        status: launch.kind === 'group' ? null : status,
                        source: entry.sourced?.source.title ?? null
                    };
                })
            );
        },
        failures: async (projectId) => (await store.read(projectId)).sourceFailures ?? [],
        portOf: (projectId, place) => runner.portOf(projectId, place.path),
        text: async (projectId, launchId, place = null) => {
            const entry = place === null ? undefined : (await store.resolveAll(projectId, place)).find(({ launch }) => launch.id === launchId);
            const sessionId = runner.sessionOf(projectId, launchId, entry === undefined ? undefined : runIn(entry, place));

            return sessionId === null ? null : screenOf(sessionId);
        },
        start: async (projectId, launchId, restart, chatId, place = null) => {
            const options = { actor: 'agent', place, ...(chatId === null ? {} : { chatId }) } as const;
            const all = chatId === null ? [] : await store.resolveAll(projectId, place);
            const wanted = all.find(({ launch }) => launch.id === launchId);
            // Taken before the start, so a start that runs leaves nothing stale for the next one.
            const previous =
                chatId === null
                    ? null
                    : cards.takeUnheard(chatId, { projectId, launchId, ...(wanted === undefined ? {} : worktreeOf(startedMembersOf(wanted, all))) });
            const result = await (restart ? runner.restart(projectId, launchId, options) : runner.start(projectId, launchId, options));

            if (result.outcome !== 'held' || result.requestId === undefined) {
                return result;
            }

            const card = cardFor(chatId, cards.ownerOf(result.requestId));

            return { ...result, card, ...(previous === null ? {} : { previous }) };
        },
        stop: (projectId, launchId, worktree) => runner.stop(projectId, launchId, worktree === undefined ? {} : { worktree }),
        entries: async (projectId) => (await store.read(projectId)).launches,
        save: async (projectId, launch, shared, options) => {
            const { rev: _rev, ...saved } = await store.saveByAgent(projectId, launch, shared, options);

            return saved;
        }
    };
}
