/*
 * What an extension may do, decided without doing it: the host refuses with it, and `ruimte extension test` holds an
 * author's code to the same answers. Pure, so both carry it, and it imports nothing that needs zod.
 */
import type { AgentInfo, ChatInfo, ExtensionManifest, LaunchStatus } from '@ruimte/contracts';
import { EXTENSION_CALLS_WITHOUT_PERMISSION, extensionCallPermission, missingPermissionMessage } from '@ruimte/contracts/extension-client';
import { extensionActionPermission } from '@ruimte/contracts/extension-permissions';
import { EXTENSION_POINTS, providedIds } from '@ruimte/contracts/extension-providers';
import { extensionAgentStatus, type ExtensionErrorCode } from '@ruimte/contracts/extension-results';

/* Why the host does not do what an extension asked, under the code it reads. */
export interface Refusal {
    code: ExtensionErrorCode;
    message: string;
}

/*
 * The machine events `server/` may follow, the `ServerEvents` of `@ruimte/extension`: the permission each takes, and
 * what of the event it hears. A chat's thread says as much as reading it, so it takes that permission; what an agent is
 * doing takes `agents.status`, as the agent of a node does in `client/`.
 */
const SERVER_EVENTS: Readonly<Record<string, { permission: string; payload(payload: never): object | null }>> = {
    'chat.status': {
        permission: 'agents.status',
        payload: ({ info }: { info: ChatInfo }) => ({
            chat: { id: info.chatId },
            status: extensionAgentStatus(info.status, (info.requests?.length ?? 0) > 0)
        })
    },
    'chat.event': {
        permission: 'chats.read',
        payload: chatEventPayload
    },
    'session.status': {
        permission: 'agents.status',
        payload: ({ sessionId, agent }: { sessionId: string; agent: AgentInfo | null }) => ({
            node: { id: sessionId },
            status: extensionAgentStatus(agent?.status, (agent?.requests?.length ?? 0) > 0)
        })
    },
    // Not the session it runs in nor where: its output is `launch.read`'s to give.
    'launch.status': {
        permission: 'launches.read',
        payload: ({ projectId, launchId, state, exitCode }: LaunchStatus) => ({ project: { id: projectId }, launch: { id: launchId }, state, exitCode })
    },
    'project.opened': {
        permission: 'projects.read',
        payload: ({ project }: { project: { id: string; name: string; folder: string } }) => ({
            project: { id: project.id, name: project.name, folder: project.folder }
        })
    },
    'project.closed': {
        permission: 'projects.read',
        payload: ({ projectId }: { projectId: string }) => ({ project: { id: projectId } })
    }
};

/* What changed in a chat, never what was said: that is `chats.read`'s to give. An event the chat's log did not number is left out, since no `since` reaches it. */
function chatEventPayload({ chatId, event, seq }: { chatId: string; event: { type: string; item?: { id?: unknown }; itemId?: unknown }; seq?: number }) {
    if (seq === undefined) {
        return null;
    }

    const chat = { id: chatId };

    switch (event.type) {
        case 'item':
            return { chat, seq, change: 'item', item: typeof event.item?.id === 'string' ? event.item.id : null };
        case 'delta':
            return { chat, seq, change: 'text', item: typeof event.itemId === 'string' ? event.itemId : null };
        case 'info':
        case 'reset':
            return { chat, seq, change: event.type, item: null };
        default:
            return null;
    }
}

function serverEvent(name: string): (typeof SERVER_EVENTS)[string] | null {
    return Object.hasOwn(SERVER_EVENTS, name) ? (SERVER_EVENTS[name] ?? null) : null;
}

export function permissionsOf(manifest: Pick<ExtensionManifest, 'permissions'> | null | undefined): ReadonlySet<string> {
    return new Set(Object.keys(manifest?.permissions ?? {}));
}

/* A tool only exists once its process said so, and an agent cannot ask for what it does not see. */
export function startsWithMachine(manifest: Pick<ExtensionManifest, 'autostart' | 'permissions'>): boolean {
    return manifest.autostart === true || permissionsOf(manifest).has('tools.provide');
}

export function eventRefusal(name: string, permissions: ReadonlySet<string>): string | null {
    const event = serverEvent(name);

    if (event === null) {
        return `${name} is no event an extension can follow`;
    }

    return permissions.has(event.permission) ? null : `${name} needs the permission ${event.permission} in manifest.json`;
}

/* As much of a machine event as `ServerEvents` names, or null for one an extension cannot follow. */
export function eventPayload(name: string, payload: unknown): object | null {
    return serverEvent(name)?.payload(payload as never) ?? null;
}

export function missingPermission(id: string, permission: string, permissions: ReadonlySet<string>): Refusal | null {
    if (permissions.has(permission)) {
        return null;
    }

    return { code: 'permission-denied', message: missingPermissionMessage(id, permission) };
}

export function actionRefusal(id: string, action: string, permissions: ReadonlySet<string>): Refusal | null {
    const permission = extensionActionPermission(action);

    if (permission === null) {
        return { code: 'not-found', message: `An extension cannot ask for ${action}` };
    }

    return missingPermission(id, permission, permissions);
}

/* The asks of an extension's own storage, which takes no permission, as `useStorage` takes none. */
const STORAGE_ASKS: ReadonlySet<string> = new Set(['storage.get', 'storage.set', 'storage.delete']);

/* What `server/` asks the host, each behind the permission it names: `action` takes the action's own. */
export function askRefusal(id: string, method: string, args: readonly unknown[], permissions: ReadonlySet<string>): Refusal | null {
    if (STORAGE_ASKS.has(method) || EXTENSION_CALLS_WITHOUT_PERMISSION.includes(method)) {
        return null;
    }

    if (method === 'action') {
        return actionRefusal(id, String(args[1]), permissions);
    }

    if (method === 'languages.add') {
        return missingPermission(id, 'languageServers.provide', permissions);
    }

    // Stopping a watch is part of having one.
    if (method === 'files.unwatch') {
        return missingPermission(id, 'files.read', permissions);
    }

    return missingPermission(id, extensionCallPermission(method) ?? method, permissions);
}

/* What the machine keeps of a terminal an extension had a hand in; null for one a person or an agent opened. */
export interface TerminalRecord {
    openedBy?: string | undefined;
}

/*
 * Why an extension may not type into a terminal: it did not open that terminal itself, by the machine's own record and
 * never by what the extension says, or an agent in it waits for the person, whose answer stays theirs.
 */
export function terminalWriteRefusal(id: string, nodeId: string, record: TerminalRecord | null, awaitsPerson: boolean): Refusal | null {
    if (record?.openedBy !== id) {
        return { code: 'refused', message: `${id} did not open the terminal ${nodeId}, so it cannot type into it` };
    }

    if (awaitsPerson) {
        return { code: 'refused', message: `An agent in the terminal ${nodeId} waits for the person, so nothing is typed into it` };
    }

    return null;
}

type ProvidingManifest = Pick<ExtensionManifest, 'id' | 'permissions' | 'provides' | 'proposed'>;

/* Why an extension may not act for one thing of a kind it supplies: without the permission, or an id its manifest may not supply here. */
function providedRefusal(manifest: ProvidingManifest, kind: string, what: string, id: string, proposedAllowed: boolean): Refusal | null {
    const permission = EXTENSION_POINTS[kind]?.permission;
    const missing = permission === undefined ? null : missingPermission(manifest.id, permission, permissionsOf(manifest));

    if (missing !== null) {
        return missing;
    }

    return providedIds(manifest, kind, proposedAllowed).includes(id) ? null : { code: 'not-found', message: `${manifest.id} supplies no ${what} ${id}` };
}

/* Why a terminal cannot run a profile of an extension: one its manifest may not supply here. Null when it can. */
export function terminalProfileRefusal(manifest: ProvidingManifest, profile: string, proposedAllowed: boolean): Refusal | null {
    return providedRefusal(manifest, 'terminalProfiles', 'terminal profile', profile, proposedAllowed);
}

/* Why an extension cannot report or clear problems under a source: one its manifest may not supply here. Null when it can. */
export function problemSourceRefusal(manifest: ProvidingManifest, source: string, proposedAllowed: boolean): Refusal | null {
    return providedRefusal(manifest, 'problemSources', 'problem source', source, proposedAllowed);
}

// A loop of an extension and a chat costs the person's plan, so a chat stops listening well before that hurts.
export const MAX_SENDS_PER_HOUR = 20;
const HOUR_MS = 3_600_000;

export class SendLimit {
    private readonly sends = new Map<string, number[]>();
    private readonly now: () => number;

    constructor(now: () => number) {
        this.now = now;
    }

    /* Counts a send, or refuses one past the limit without counting it. */
    take(id: string, chatId: string): Refusal | null {
        const now = this.now();
        const key = `${id}:${chatId}`;
        const recent = (this.sends.get(key) ?? []).filter((at) => now - at < HOUR_MS);

        if (recent.length >= MAX_SENDS_PER_HOUR) {
            this.sends.set(key, recent);

            return { code: 'limit', message: `${id} sent ${chatId} ${MAX_SENDS_PER_HOUR} messages this hour and has to wait` };
        }

        this.sends.set(key, [...recent, now]);

        return null;
    }
}

export const SCHEDULE_NEEDS_CLOCK = 'schedule needs the permission clock in manifest.json';

const UNITS: Readonly<Record<string, number>> = { s: 1000, m: 60_000, h: 3_600_000 };
const MIN_EVERY_MS = 10_000;
// The longest delay a timer holds; past it Bun and Node fire after 1 ms instead.
const MAX_EVERY_MS = 2 ** 31 - 1;

/* How often `schedule` runs a task, from like 30s, 5m or 1h, of at least 10 seconds and at most 596 hours. A wrong one is the author's mistake. */
export function everyMs(every: string): number {
    const match = /^(\d+)([smh])$/.exec(every);
    const ms = match === null ? 0 : Number(match[1]) * (UNITS[match[2] as string] as number);

    if (!Number.isFinite(ms) || ms < MIN_EVERY_MS || ms > MAX_EVERY_MS) {
        throw new Error(`schedule takes something like 30s, 5m or 1h, of at least 10 seconds and at most 596h, not ${every}`);
    }

    return ms;
}
