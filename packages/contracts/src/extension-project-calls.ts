import type { ProjectApi, ProjectEvents } from '../../extension/project';
import { base64Of, bytesOfBase64 } from './base64.ts';
import type { ExtensionActionName } from './extension-actions.ts';

/*
 * The calls and events of `ProjectApi`, the one list both sides, the machine and the test hosts are built from. Adding a call is
 * its type in `packages/extension/project.d.ts`, its permission here, its arguments in `extension-project-inputs.ts`, its handler
 * in `apps/server/src/extensions/calls` and its scenario in `extensions/poc/contract/contract/project.ts`. Nothing here imports
 * zod, so the runtime of `server/` carries it.
 */
type ProjectCallsOf<Api> = { [Area in keyof Api & string]: `${Area}.${keyof Api[Area] & string}` }[keyof Api & string];

export type ExtensionProjectCall = ProjectCallsOf<ProjectApi>;

/* The function behind the path of a call. */
export type ExtensionProjectFunction<Name extends ExtensionProjectCall> = Name extends `${infer Area extends keyof ProjectApi}.${infer Call}`
    ? Call extends keyof ProjectApi[Area]
        ? ProjectApi[Area][Call]
        : never
    : never;

/* The permission of each call, or null for one that needs none. */
export const EXTENSION_PROJECT_CALLS: Readonly<Record<ExtensionProjectCall, string | null>> = {
    'files.readText': 'files.read',
    'files.readBytes': 'files.read',
    'files.write': 'files.write',
    'files.writeBytes': 'files.write',
    'files.list': 'files.read',
    'files.find': 'files.read',
    'files.search': 'files.read',
    'files.createFolder': 'files.write',
    'files.rename': 'files.write',
    'files.remove': 'files.write',
    'files.watch': 'files.read',
    'git.status': 'git.read',
    'git.repositories': 'git.read',
    'git.diff': 'git.read',
    'git.log': 'git.read',
    'git.refs': 'git.read',
    'git.tags': 'git.read',
    'git.blob': 'git.read',
    'git.compare': 'git.read',
    'git.stage': 'git.write',
    'git.unstage': 'git.write',
    'git.commit': 'git.write',
    'git.createBranch': 'git.write',
    'git.fetch': 'git.write',
    'worktrees.list': 'worktrees.read',
    'worktrees.diff': 'worktrees.read',
    'worktrees.create': 'worktrees.write',
    'canvas.nodes': 'context.read',
    'canvas.texts': 'context.read',
    // Only the extension's own nodes, whose data it wrote, as `useNodeData` reads it.
    'canvas.ownNodes': null,
    'canvas.createNote': 'canvas.write',
    'canvas.createFile': 'canvas.write',
    'canvas.createBrowser': 'canvas.write',
    'canvas.createNode': 'canvas.write',
    'canvas.update': 'canvas.write',
    'canvas.writeNote': 'canvas.write',
    'canvas.arrange': 'canvas.write',
    'canvas.group': 'canvas.write',
    'canvas.link': 'canvas.write',
    'canvas.unlink': 'canvas.write',
    'canvas.createText': 'canvas.write',
    'canvas.updateText': 'canvas.write',
    'canvas.duplicate': 'canvas.write',
    'canvas.moveToView': 'canvas.write',
    'views.list': 'context.read',
    'views.create': 'views.write',
    'views.rename': 'views.write',
    'views.duplicate': 'views.write',
    'views.setIcon': 'views.write',
    'drawings.read': 'context.read',
    'drawings.edit': 'canvas.write',
    'diagrams.read': 'context.read',
    'diagrams.write': 'canvas.write',
    'chats.list': 'chats.read',
    'chats.read': 'chats.read',
    'chats.send': 'chats.send',
    'chats.inspect': 'chats.read',
    'chats.search': 'chats.read',
    'chats.turnDiff': 'chats.read',
    'chats.stop': 'chats.control',
    'chats.unqueue': 'chats.control',
    'chats.configure': 'chats.control',
    'chats.compact': 'chats.control',
    'chats.fork': 'chats.control',
    'chats.summarize': 'chats.control',
    'plans.list': 'chats.read',
    'plans.read': 'chats.read',
    'agents.list': 'agents.status',
    'agents.run': 'agents.run',
    'agents.start': 'agents.start',
    'launches.list': 'launches.read',
    'launches.read': 'launches.read',
    'launches.start': 'launches.run',
    'launches.restart': 'launches.run',
    'launches.stop': 'launches.run',
    'launches.create': 'launches.write',
    'launches.edit': 'launches.write',
    'routines.list': 'routines.read',
    'routines.run': 'routines.run',
    'routines.pause': 'routines.run',
    'routines.resume': 'routines.run',
    'routines.create': 'routines.write',
    'routines.edit': 'routines.write',
    'artifacts.list': 'artifacts.read',
    'artifacts.read': 'artifacts.read',
    'artifacts.publish': 'artifacts.write',
    'terminals.read': 'terminals.read',
    'terminals.open': 'terminals.control',
    'terminals.write': 'terminals.control',
    'terminals.stop': 'terminals.control',
    'terminals.close': 'terminals.control',
    'processes.list': 'processes.read',
    'processes.alerts': 'processes.read',
    'usage.summary': 'usage.read',
    'usage.limits': 'usage.read',
    // The names of the CLIs and their models, as `useProviders` gives a client.
    'providers.list': null,
    'browser.inspect': 'browser.read',
    'browser.navigate': 'browser.control',
    'browser.back': 'browser.control',
    'browser.forward': 'browser.control',
    'browser.reload': 'browser.control',
    'browser.stop': 'browser.control',
    'browser.screenshot': 'browser.read',
    'devices.list': 'devices.read',
    'devices.inspect': 'devices.read',
    'devices.screenshot': 'devices.read',
    'devices.record': 'devices.read',
    'devices.start': 'devices.control',
    'devices.tap': 'devices.control',
    'devices.swipe': 'devices.control',
    'devices.button': 'devices.control',
    'devices.type': 'devices.control',
    'devices.set': 'devices.control',
    'devices.open': 'devices.control',
    'devices.permission': 'devices.control',
    'devices.push': 'devices.control',
    'devices.biometric': 'devices.control',
    'devices.setClipboard': 'devices.control',
    'devices.install': 'devices.control',
    'devices.media': 'devices.control',
    'devices.launch': 'devices.control',
    'devices.terminate': 'devices.control',
    'database.connections': 'database.read',
    'database.tables': 'database.read',
    'database.describe': 'database.read',
    'database.query': 'database.read',
    'language.diagnostics': 'language.read',
    'language.problems': 'language.read',
    'language.hover': 'language.read',
    'language.definition': 'language.read',
    'language.references': 'language.read',
    'language.symbols': 'language.read',
    'context.read': 'context.read'
};

export const EXTENSION_PROJECT_CALL_NAMES = Object.keys(EXTENSION_PROJECT_CALLS) as ExtensionProjectCall[];

/* What only `inProject()` of `server/` has beside `ProjectApi` and the machine answers. */
export const EXTENSION_SERVER_PROJECT_CALLS = {
    // A client has it too, through a request of its own.
    'agents.stream': 'agents.run',
    'notifications.send': 'notifications.send',
    'problems.report': 'problemSources.provide',
    'problems.clear': 'problemSources.provide'
} as const;

export type ExtensionServerProjectCall = ExtensionProjectCall | keyof typeof EXTENSION_SERVER_PROJECT_CALLS;

export function isExtensionProjectCall(name: string): name is ExtensionProjectCall {
    return Object.hasOwn(EXTENSION_PROJECT_CALLS, name);
}

export function isExtensionServerProjectCall(name: string): name is ExtensionServerProjectCall {
    return isExtensionProjectCall(name) || Object.hasOwn(EXTENSION_SERVER_PROJECT_CALLS, name);
}

/* The calls by area: `{ files: ['readText', ...] }`, for a host that makes a function of each. */
export function extensionProjectAreas(names: readonly string[] = EXTENSION_PROJECT_CALL_NAMES): Map<string, string[]> {
    const areas = new Map<string, string[]>();

    for (const name of names) {
        const [area, call] = name.split('.') as [string, string];

        areas.set(area, [...(areas.get(area) ?? []), call]);
    }

    return areas;
}

/* What each event of `ProjectEvents` takes. In `client/` a null says what is on screen; `server/` always names a permission. */
export const EXTENSION_PROJECT_EVENTS: Readonly<Record<keyof ProjectEvents, { client: string | null; server: string }>> = {
    'node.added': { client: null, server: 'context.read' },
    'node.changed': { client: null, server: 'context.read' },
    'node.removed': { client: null, server: 'context.read' },
    'view.added': { client: null, server: 'context.read' },
    'view.changed': { client: null, server: 'context.read' },
    'view.removed': { client: null, server: 'context.read' },
    'agent.status': { client: 'agents.status', server: 'agents.status' },
    'terminal.exited': { client: 'terminals.control', server: 'terminals.control' },
    'chat.turnFinished': { client: 'chats.read', server: 'chats.read' },
    'chat.event': { client: 'chats.read', server: 'chats.read' },
    'launch.status': { client: 'launches.read', server: 'launches.read' },
    'routine.finished': { client: 'routines.read', server: 'routines.read' },
    'artifact.published': { client: 'artifacts.read', server: 'artifacts.read' },
    'git.changed': { client: 'git.read', server: 'git.read' },
    'project.opened': { client: null, server: 'projects.read' },
    'project.closed': { client: null, server: 'projects.read' }
};

export type ExtensionProjectEvent = keyof ProjectEvents;

export function isExtensionProjectEvent(name: string): name is ExtensionProjectEvent {
    return Object.hasOwn(EXTENSION_PROJECT_EVENTS, name);
}

/* The events only the machine knows the moment of, which a client follows over `extension.watch`. */
export const EXTENSION_MACHINE_EVENTS = [
    'agent.status',
    'terminal.exited',
    'chat.turnFinished',
    'chat.event',
    'launch.status',
    'routine.finished',
    'artifact.published',
    'git.changed'
] as const satisfies readonly ExtensionProjectEvent[];

interface Ref {
    id: string;
}

interface CallAction {
    action: ExtensionActionName;
    input(...args: never[]): object;
    // The key of the output that is the answer, or the keys it keeps. Without one the whole output is the answer.
    answer?: string | readonly string[];
}

// What a call named comes back in the output of its action; the call itself answers nothing.
const NOTHING: readonly string[] = [];

const onLaunch = (launch: Ref) => ({ launch });
const onRoutine = (routine: Ref) => ({ routine });
const onNode = (node: Ref) => ({ node });

/* The bytes of a file go to its action as base64, since they cross in the JSON of the call. Any other value goes on as it is, to be refused there. */
function published(files: unknown): unknown {
    if (!Array.isArray(files)) {
        return files;
    }

    return files.map((file: unknown) => {
        if (!plainObject(file) || !isBytes(file.bytes)) {
            return file;
        }

        const { bytes, ...rest } = file;

        return { ...rest, base64: base64Of(bytes) };
    });
}

const inFile = (path: string) => ({ path });
const atPlace = (path: string, at: object) => ({ path, at });

/* The calls that are one of the machine's actions, and how its arguments become the input of that action. */
const CALL_ACTIONS = {
    'worktrees.list': { action: 'worktree.list', input: () => ({}) },
    'worktrees.diff': { action: 'worktree.diff', input: (worktree: object) => worktree },
    'chats.inspect': { action: 'chat.inspect', input: (chat: Ref) => ({ chat }) },
    'launches.list': { action: 'launch.list', input: () => ({}), answer: 'launches' },
    'launches.read': { action: 'launch.read', input: (launch: Ref, options?: object) => ({ ...options, launch }), answer: 'text' },
    'launches.start': { action: 'launch.start', input: onLaunch, answer: NOTHING },
    'launches.restart': { action: 'launch.restart', input: onLaunch, answer: NOTHING },
    'launches.stop': { action: 'launch.stop', input: onLaunch, answer: NOTHING },
    'launches.create': { action: 'launch.create', input: (launch: object) => launch, answer: ['id'] },
    'launches.edit': { action: 'launch.edit', input: (launch: Ref, change: object) => ({ ...change, launch }), answer: NOTHING },
    'routines.list': { action: 'routine.list', input: () => ({}), answer: 'routines' },
    'routines.run': { action: 'routine.run', input: onRoutine, answer: ['runId'] },
    'routines.pause': { action: 'routine.pause', input: onRoutine, answer: NOTHING },
    'routines.resume': { action: 'routine.resume', input: onRoutine, answer: NOTHING },
    'routines.create': { action: 'routine.create', input: (routine: object) => routine, answer: ['id'] },
    'routines.edit': { action: 'routine.edit', input: (routine: Ref, change: object) => ({ ...change, routine }), answer: NOTHING },
    'artifacts.list': { action: 'artifact.list', input: () => ({}), answer: 'artifacts' },
    'artifacts.read': { action: 'artifact.read', input: (artifact: Ref, options?: object) => ({ ...options, artifact }) },
    'artifacts.publish': { action: 'artifact.publish', input: (files: unknown, options?: object) => ({ ...options, files: published(files) }) },
    'browser.inspect': { action: 'browser.inspect', input: onNode },
    'browser.navigate': { action: 'browser.navigate', input: (node: Ref, url: string) => ({ node, url }), answer: NOTHING },
    'browser.back': { action: 'browser.back', input: onNode, answer: NOTHING },
    'browser.forward': { action: 'browser.forward', input: onNode, answer: NOTHING },
    'browser.reload': { action: 'browser.reload', input: (node: Ref, options?: object) => ({ ...options, node }), answer: NOTHING },
    'browser.stop': { action: 'browser.stop', input: onNode, answer: NOTHING },
    'browser.screenshot': { action: 'browser.screenshot', input: onNode, answer: 'png' },
    'devices.list': { action: 'device.list', input: () => ({}), answer: 'devices' },
    'devices.inspect': { action: 'device.inspect', input: onNode },
    'devices.screenshot': { action: 'device.screenshot', input: onNode, answer: ['png', 'width', 'height'] },
    'devices.tap': { action: 'device.tap', input: (node: Ref, at?: { x: number; y: number }) => ({ node, x: at?.x, y: at?.y }), answer: NOTHING },
    'devices.record': { action: 'device.record', input: (node: Ref, seconds: number) => ({ node, seconds }), answer: 'mp4' },
    'devices.start': { action: 'device.start', input: onNode, answer: ['state', 'ready'] },
    'devices.swipe': {
        action: 'device.swipe',
        input: (node: Ref, from: object, to: object, options?: object) => ({ ...options, node, from, to }),
        answer: NOTHING
    },
    'devices.button': { action: 'device.button', input: (node: Ref, button: string) => ({ node, button }), answer: NOTHING },
    'devices.type': { action: 'device.type', input: (node: Ref, text: string) => ({ node, text }), answer: NOTHING },
    'devices.set': { action: 'device.set', input: (node: Ref, settings: object) => ({ node, settings }), answer: NOTHING },
    'devices.open': { action: 'device.open', input: (node: Ref, url: string) => ({ node, url }), answer: NOTHING },
    'devices.permission': {
        action: 'device.permission',
        input: (node: Ref, app: string, decision: string, permission?: string) => ({ node, app, decision, permission }),
        answer: NOTHING
    },
    'devices.push': { action: 'device.push', input: (node: Ref, app: string, text: string) => ({ node, app, text }), answer: NOTHING },
    'devices.biometric': { action: 'device.biometric', input: (node: Ref, event: string, options?: object) => ({ ...options, node, event }), answer: NOTHING },
    'devices.setClipboard': { action: 'device.clipboard', input: (node: Ref, text: string) => ({ node, text }), answer: NOTHING },
    'devices.install': { action: 'device.install', input: (node: Ref, path: string) => ({ node, path }), answer: NOTHING },
    'devices.media': { action: 'device.media', input: (node: Ref, paths: string[]) => ({ node, paths }), answer: NOTHING },
    'devices.launch': { action: 'device.launch', input: (node: Ref, app: string) => ({ node, app }), answer: NOTHING },
    'devices.terminate': { action: 'device.terminate', input: (node: Ref, app: string) => ({ node, app }), answer: NOTHING },
    'database.tables': { action: 'database.tables', input: (connection: Ref, options?: object) => ({ ...options, connection }) },
    'database.describe': { action: 'database.describe', input: (connection: Ref, table: string, options?: object) => ({ ...options, connection, table }) },
    'language.diagnostics': { action: 'language.diagnostics', input: inFile },
    'language.problems': { action: 'language.problems', input: () => ({}) },
    'language.hover': { action: 'language.hover', input: atPlace },
    'language.definition': { action: 'language.definition', input: atPlace },
    'language.references': { action: 'language.references', input: atPlace },
    'language.symbols': { action: 'language.symbols', input: inFile }
} as const satisfies Partial<Record<ExtensionProjectCall, CallAction>>;

export type ExtensionActionCall = keyof typeof CALL_ACTIONS;

export const EXTENSION_ACTION_CALLS = Object.keys(CALL_ACTIONS) as ExtensionActionCall[];

export function isExtensionActionCall(call: string): call is ExtensionActionCall {
    return Object.hasOwn(CALL_ACTIONS, call);
}

function callAction(call: string): CallAction | undefined {
    return isExtensionActionCall(call) ? CALL_ACTIONS[call] : undefined;
}

/* The action a call is and the input its arguments make, or null for a call that is none. */
export function extensionCallAction(call: string, args: readonly unknown[]): { action: ExtensionActionName; input: object } | null {
    const mapped = callAction(call);

    return mapped === undefined ? null : { action: mapped.action, input: (mapped.input as (...values: unknown[]) => object)(...args) };
}

/* What a call answers of the output its action gave. */
export function extensionCallAnswer(call: string, output: unknown): unknown {
    const kept = callAction(call)?.answer;

    if (kept === undefined) {
        return output;
    }

    const held = output as Record<string, unknown>;

    if (typeof kept === 'string') {
        return held[kept];
    }

    return kept.length === 0 ? undefined : Object.fromEntries(kept.map((key) => [key, held[key]]));
}

/* The output an action gives for the answer of a call, the way back, for an answer a test gives. */
export function extensionCallOutput(call: string, answer: unknown): unknown {
    const kept = callAction(call)?.answer;

    if (typeof kept === 'string') {
        return { [kept]: answer };
    }

    return kept === undefined ? answer : (answer ?? {});
}

const BYTES_KEY = '$bytes';
// An object an extension made with this one key, which would read as bytes: it crosses with one `$` more.
const LIKE_BYTES_KEY = /^\$+bytes$/;

function isBytes(value: unknown): value is Uint8Array {
    return Object.prototype.toString.call(value) === '[object Uint8Array]';
}

function plainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/* An argument or an answer as JSON carries it: bytes as `{ $bytes: base64 }`, wherever they stand in it. */
export function extensionValueToJson(value: unknown): unknown {
    if (isBytes(value)) {
        return { [BYTES_KEY]: base64Of(value) };
    }

    if (Array.isArray(value)) {
        return value.map(extensionValueToJson);
    }

    // A value with a `toJSON`, such as a Date, says itself how it crosses.
    if (!plainObject(value) || typeof value.toJSON === 'function') {
        return value;
    }

    const entries = Object.entries(value).map(([key, each]) => [key, extensionValueToJson(each)] as const);
    const [only] = entries;

    return only !== undefined && entries.length === 1 && LIKE_BYTES_KEY.test(only[0]) ? { [`$${only[0]}`]: only[1] } : Object.fromEntries(entries);
}

export function extensionValueFromJson(value: unknown): unknown {
    if (Array.isArray(value)) {
        return value.map(extensionValueFromJson);
    }

    if (!plainObject(value)) {
        return value;
    }

    const keys = Object.keys(value);
    const only = keys.length === 1 ? keys[0]! : '';
    const bytes = value[BYTES_KEY];

    if (only === BYTES_KEY && typeof bytes === 'string') {
        return bytesOfBase64(bytes);
    }

    if (only !== BYTES_KEY && LIKE_BYTES_KEY.test(only)) {
        return { [only.slice(1)]: extensionValueFromJson(value[only]) };
    }

    return Object.fromEntries(keys.map((key) => [key, extensionValueFromJson(value[key])]));
}

/* The arguments of a call on their way to the machine, without the undefined ones at the end, which JSON would make null. */
export function extensionArgsToJson(args: readonly unknown[]): unknown[] {
    const end = args.findLastIndex((value) => value !== undefined) + 1;

    return args.slice(0, end).map(extensionValueToJson);
}

function isAbortSignal(value: unknown): value is AbortSignal {
    return typeof value === 'object' && value !== null && typeof (value as AbortSignal).addEventListener === 'function' && 'aborted' in value;
}

/* The `signal` a call took in its options, and its arguments without it: it stops the ask, and never crosses to the machine. */
export function extensionCallSignal(args: readonly unknown[]): { args: unknown[]; signal: AbortSignal | undefined } {
    const at = args.findIndex((value) => plainObject(value) && isAbortSignal(value.signal));

    if (at < 0) {
        return { args: [...args], signal: undefined };
    }

    const { signal, ...rest } = args[at] as { signal: AbortSignal };

    return { args: args.map((value, index) => (index === at ? rest : value)), signal };
}

/* An object of the areas of `ProjectApi`, each call of which goes through `run` by its path. */
export function extensionProjectCalls(
    run: (call: string, args: unknown[]) => unknown,
    names: readonly string[] = EXTENSION_PROJECT_CALL_NAMES
): Record<string, Record<string, (...args: unknown[]) => unknown>> {
    return Object.fromEntries(
        [...extensionProjectAreas(names)].map(([area, calls]) => [
            area,
            Object.fromEntries(calls.map((call) => [call, (...args: unknown[]) => run(`${area}.${call}`, args)]))
        ])
    );
}
