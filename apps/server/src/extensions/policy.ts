/*
 * What an extension may do, decided without doing it: the host refuses with it, and `ruimte extension test` holds an
 * author's code to the same answers. Pure, so both carry it, and it imports nothing that needs zod.
 */
import type { ExtensionManifest } from '@ruimte/contracts';
import { missingPermissionMessage } from '@ruimte/contracts/extension-client';
import { extensionActionPermission } from '@ruimte/contracts/extension-permissions';
import { EXTENSION_PROJECT_EVENTS, isExtensionProjectEvent } from '@ruimte/contracts/extension-project-calls';
import { EXTENSION_POINTS, providedIds } from '@ruimte/contracts/extension-providers';
import type { ExtensionErrorCode } from '@ruimte/contracts/extension-results';

/* Why the host does not do what an extension asked, under the code it reads. */
export interface Refusal {
    code: ExtensionErrorCode;
    message: string;
}

export function permissionsOf(manifest: Pick<ExtensionManifest, 'permissions'> | null | undefined): ReadonlySet<string> {
    return new Set(Object.keys(manifest?.permissions ?? {}));
}

/* A tool only exists once its process said so, and an agent cannot ask for what it does not see. */
export function startsWithMachine(manifest: Pick<ExtensionManifest, 'autostart' | 'permissions'>): boolean {
    return manifest.autostart === true || permissionsOf(manifest).has('tools.provide');
}

export function eventRefusal(name: string, permissions: ReadonlySet<string>): string | null {
    if (!isExtensionProjectEvent(name)) {
        return `${name} is no event an extension can follow`;
    }

    const permission = EXTENSION_PROJECT_EVENTS[name].server;

    return permissions.has(permission) ? null : `${name} needs the permission ${permission} in manifest.json`;
}

export function missingPermission(id: string, permission: string, permissions: ReadonlySet<string>): Refusal | null {
    if (permissions.has(permission)) {
        return null;
    }

    return { code: 'permission-denied', message: missingPermissionMessage(id, permission) };
}

/* Why a chat does not start: its worktree is behind a permission of its own. */
export function agentStartRefusal(id: string, { worktree }: { worktree?: unknown }, permissions: ReadonlySet<string>): Refusal | null {
    return missingPermission(id, 'agents.start', permissions) ?? (worktree === undefined ? null : missingPermission(id, 'worktrees.write', permissions));
}

export function actionRefusal(id: string, action: string, permissions: ReadonlySet<string>): Refusal | null {
    const permission = extensionActionPermission(action);

    if (permission === null) {
        return { code: 'not-found', message: `An extension cannot ask for ${action}` };
    }

    return missingPermission(id, permission, permissions);
}

/* The asks of an extension's own storage, which takes no permission, as `useStorage` takes none. */
export const STORAGE_ASKS: ReadonlySet<string> = new Set(['storage.get', 'storage.set', 'storage.delete', 'storage.keys']);

// Everything else the process asks for, under the permission each takes.
const ASK_PERMISSIONS: Readonly<Record<string, string>> = {
    'projects.list': 'projects.read',
    'languages.add': 'languageServers.provide',
    'machine.linuxRuntime': 'machineSources.provide',
    // Stopping a watch is part of having one.
    'files.unwatch': 'files.read'
};

/* What `server/` asks the host, each behind the permission it names. A `project` call is held to its own where it runs. */
export function askRefusal(id: string, method: string, permissions: ReadonlySet<string>): Refusal | null {
    if (STORAGE_ASKS.has(method) || method === 'project') {
        return null;
    }

    const permission = Object.hasOwn(ASK_PERMISSIONS, method) ? ASK_PERMISSIONS[method] : undefined;

    return permission === undefined ? { code: 'not-found', message: `An extension cannot ask for ${method}` } : missingPermission(id, permission, permissions);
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

/* Why an extension may not end a terminal: by the same record, and an agent that waits in its own holds nothing back, since an end answers nothing. */
export function terminalStopRefusal(id: string, nodeId: string, record: TerminalRecord | null): Refusal | null {
    return record?.openedBy === id ? null : { code: 'refused', message: `${id} did not open the terminal ${nodeId}, so it cannot stop it` };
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
const MAX_SENDS_PER_HOUR = 20;
// A person who is told more often than this turns the extension off.
export const MAX_NOTIFICATIONS_PER_HOUR = 10;
const HOUR_MS = 3_600_000;

/* What an extension sent this hour. The daemon counts, so an extension whose process starts again is no further. */
export class SendLimit {
    private readonly sends = new Map<string, number[]>();
    private readonly now: () => number;

    constructor(now: () => number) {
        this.now = now;
    }

    /* Counts a message to a chat, or refuses one past the limit without counting it. */
    take(id: string, chatId: string): Refusal | null {
        return this.counted(`${id}:${chatId}`, MAX_SENDS_PER_HOUR)
            ? null
            : { code: 'limit', message: `${id} sent ${chatId} ${MAX_SENDS_PER_HOUR} messages this hour and has to wait` };
    }

    /* Counts a notification to the person, whichever project it is about. */
    takeNotification(id: string): Refusal | null {
        return this.counted(id, MAX_NOTIFICATIONS_PER_HOUR)
            ? null
            : { code: 'limit', message: `${id} sent ${MAX_NOTIFICATIONS_PER_HOUR} notifications this hour and has to wait` };
    }

    private counted(key: string, max: number): boolean {
        const now = this.now();
        const recent = (this.sends.get(key) ?? []).filter((at) => now - at < HOUR_MS);
        const fits = recent.length < max;

        this.sends.set(key, fits ? [...recent, now] : recent);

        return fits;
    }
}

// Far more than wait in the queues of a machine, so what falls off started long ago.
const MAX_SENT_TURNS = 1000;

/* Which messages an extension sent, by the turn each starts. In memory, so none is its own after the machine starts again. */
export class SentTurns {
    private readonly turns = new Set<string>();

    of(id: string): { add(chatId: string, turnId: string): void; has(chatId: string, turnId: string): boolean } {
        const keyOf = (chatId: string, turnId: string): string => JSON.stringify([id, chatId, turnId]);

        return {
            add: (chatId, turnId) => {
                this.turns.add(keyOf(chatId, turnId));

                if (this.turns.size > MAX_SENT_TURNS) {
                    this.turns.delete(this.turns.values().next().value!);
                }
            },
            has: (chatId, turnId) => this.turns.has(keyOf(chatId, turnId))
        };
    }
}

/* Why an extension may not end the turn of a chat: anyone else started that chat, so its turn is theirs. */
export function chatStopRefusal(id: string, chatId: string, startedBy: string | null): Refusal | null {
    return startedBy === id ? null : { code: 'refused', message: `${id} did not start the chat ${chatId}, so it cannot stop its turn` };
}

export function chatUnqueueRefusal(id: string, chatId: string, sent: boolean): Refusal | null {
    return sent ? null : { code: 'refused', message: `${id} did not send that message to ${chatId}, so it cannot take it back` };
}

/* Why nothing about a chat changes now: a turn runs in it, which only a person cuts into. */
export function chatWorkingRefusal(chatId: string, working: boolean): Refusal | null {
    return working ? { code: 'refused', message: `The chat ${chatId} is working; try again once its turn ended` } : null;
}

export const TOOL_NEEDS_PERMISSION = 'defineAgentTool needs the permission tools.provide in manifest.json';
export const SCHEDULE_NEEDS_CLOCK = 'schedule needs the permission clock in manifest.json';

const UNITS: Readonly<Record<string, number>> = { s: 1000, m: 60_000, h: 3_600_000 };
const MIN_EVERY_MS = 10_000;
// The longest delay a timer holds; past it Bun and Node fire after 1 ms instead.
const MAX_EVERY_MS = 2 ** 31 - 1;

/* How often `schedule` runs a task, from like 30s, 5m or 1h, of at least 10 seconds and at most 596 hours. A wrong one is the author's mistake. */
export function everyMs(every: string): number {
    const match = /^(\d+)([smh])$/.exec(every);
    const ms = match === null ? 0 : Number(match[1]) * (UNITS[match[2] as string] as number);

    if (ms < MIN_EVERY_MS || ms > MAX_EVERY_MS) {
        throw new Error(`schedule takes something like 30s, 5m or 1h, of at least 10 seconds and at most 596h, not ${every}`);
    }

    return ms;
}
