import type { LaunchConfig, LaunchConfigEntry, LaunchConfigKind, LaunchSourceFailure, LaunchStartResult, LaunchStatus } from '@ruimte/contracts';
import type { LaunchApprovalRequests, UnheardOutcome } from './approval-requests.ts';
import type { LaunchRunner } from './runner.ts';
import type { AgentSave, AgentSaveOptions, LaunchStore } from './store.ts';

/* A launch of a project as an agent sees it: what it is, whether a person approved it here, and what runs of it now. */
export interface LaunchReading {
    launchId: string;
    name: string;
    kind: LaunchConfigKind;
    /* A group counts as approved once every launch it starts is. */
    approved: boolean;
    url: string | null;
    port: number | null;
    members: string[];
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
 * machine starts, and a stop is Ctrl+C and then SIGTERM, never a kill.
 */
export interface LaunchHost {
    list(projectId: string): Promise<LaunchReading[]>;
    /* The launch sources of extensions that failed, so an agent does not read a missing launch as one that does not exist. */
    failures(projectId: string): Promise<LaunchSourceFailure[]>;
    /* The screen and scrollback of the launch's terminal; null when it has not run since the daemon started. */
    text(projectId: string, launchId: string): Promise<string | null>;
    /* `chatId` is the AI chat of this machine that asks, under which a card for a held start stands; null raises the project's card. */
    start(projectId: string, launchId: string, restart: boolean, chatId: string | null): Promise<AgentLaunchStart>;
    /* How many of its launches ran and are being stopped. */
    stop(projectId: string, launchId: string): Promise<number>;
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

/*
 * The launches as the tools reach them. The actor of a start is fixed to an agent here rather than passed
 * in, so no tool can approve a launch on its way or ask for a person's Force stop, and a save is the store's
 * `saveByAgent`, which approves only what an agent in Full access saved.
 */
export function agentLaunches(
    store: Pick<LaunchStore, 'resolveAll' | 'read' | 'saveByAgent'>,
    runner: Pick<LaunchRunner, 'list' | 'sessionOf' | 'start' | 'restart' | 'stop'>,
    screenOf: (sessionId: string) => Promise<string | null>,
    cards: Pick<LaunchApprovalRequests, 'ownerOf' | 'takeUnheard'>
): LaunchHost {
    return {
        list: async (projectId) => {
            const resolved = await store.resolveAll(projectId);
            const statuses = new Map(
                runner
                    .list()
                    .filter((status) => status.projectId === projectId)
                    .map((status) => [status.launchId, status])
            );
            const approved = new Set(resolved.filter((entry) => entry.approved).map((entry) => entry.launch.id));
            return resolved.map(({ launch, url, port, sourced }) => {
                const members = launch.kind === 'group' ? (launch.launches ?? []) : [];
                return {
                    source: sourced?.source.title ?? null,
                    launchId: launch.id,
                    name: launch.name,
                    kind: launch.kind,
                    approved: launch.kind === 'group' ? members.length > 0 && members.every((id) => approved.has(id)) : approved.has(launch.id),
                    url,
                    port: statuses.get(launch.id)?.port ?? port,
                    members,
                    status: launch.kind === 'group' ? null : (statuses.get(launch.id) ?? null)
                };
            });
        },
        failures: async (projectId) => (await store.read(projectId)).sourceFailures ?? [],
        text: async (projectId, launchId) => {
            const sessionId = runner.sessionOf(projectId, launchId);
            return sessionId === null ? null : screenOf(sessionId);
        },
        start: async (projectId, launchId, restart, chatId) => {
            const options = { actor: 'agent', ...(chatId === null ? {} : { chatId }) } as const;
            // Taken before the start, so a start that runs leaves nothing stale for the next one.
            const previous = chatId === null ? null : cards.takeUnheard(chatId, projectId, launchId);
            const result = await (restart ? runner.restart(projectId, launchId, options) : runner.start(projectId, launchId, options));

            if (result.outcome !== 'held' || result.requestId === undefined) {
                return result;
            }

            const card = cardFor(chatId, cards.ownerOf(result.requestId));

            return { ...result, card, ...(previous === null ? {} : { previous }) };
        },
        stop: (projectId, launchId) => runner.stop(projectId, launchId),
        entries: async (projectId) => (await store.read(projectId)).launches,
        save: async (projectId, launch, shared, options) => {
            const { rev: _rev, ...saved } = await store.saveByAgent(projectId, launch, shared, options);

            return saved;
        }
    };
}
