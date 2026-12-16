import { EXTENSION_ACTIONS } from './extension-permissions.ts';
import { EXTENSION_SLOT_NAMES, EXTENSION_UI_NAMES } from './extension-vocabularies.generated.ts';

/*
 * What the client host of an extension decides without drawing anything: the places of its slots and the permission
 * of each call. The host refuses with it, and `ruimte extension test` holds an author's code to the same answers. Pure,
 * with no import that needs zod.
 */

// The most bytes one read or write of an extension's `files` carries, in one frame as base64.
export const EXTENSION_FILE_MAX_BYTES = 8 * 1024 * 1024;

// The most JSON `canvas.update` of `server/` puts in one node's `data`, which lands in the project file a team commits.
export const EXTENSION_NODE_DATA_MAX_BYTES = 256 * 1024;

/* Why `data` is more than one node of an extension holds, or null. */
export function nodeDataProblem(data: unknown): string | null {
    const json = JSON.stringify(data) ?? '';

    return new TextEncoder().encode(json).byteLength > EXTENSION_NODE_DATA_MAX_BYTES
        ? `The data of one node is at most ${EXTENSION_NODE_DATA_MAX_BYTES} bytes as JSON`
        : null;
}

// Paths `files.find` answers when an extension names no limit, and the most it ever answers.
export const EXTENSION_FIND_DEFAULT_LIMIT = 1000;
export const EXTENSION_FIND_MAX_LIMIT = 5000;

/* Every place an extension may put an action, a menu or a widget: the `SlotName` of `@ruimte/extension/client`, read from its `.d.ts`. */
export { EXTENSION_SLOT_NAMES };
export type ExtensionSlotName = (typeof EXTENSION_SLOT_NAMES)[number];

/* What `@ruimte/extension/ui` hands an extension, read from its `.d.ts`: the components API 1 promises and no others. */
export { EXTENSION_UI_NAMES };

export function isExtensionSlotName(name: string): name is ExtensionSlotName {
    return (EXTENSION_SLOT_NAMES as readonly string[]).includes(name);
}

// The area of the client API that calls the actions of the machine of each prefix: `launches.start` is `launch.start`.
const MACHINE_AREAS: Readonly<Record<string, string>> = {
    launch: 'launches',
    routine: 'routines',
    artifact: 'artifacts',
    browser: 'browser',
    device: 'devices',
    chat: 'chats'
};

/* The client API's call of a machine action, by its path. */
export function extensionActionCall(action: string): string {
    const dot = action.indexOf('.');

    return `${MACHINE_AREAS[action.slice(0, dot)] ?? action.slice(0, dot)}${action.slice(dot)}`;
}

// What `host.pickFile` takes unless the extension says otherwise: as much as a machine reads whole, so a file a person
// picks by mistake does not fill the page.
export const EXTENSION_PICK_MAX_BYTES = 32 * 1024 * 1024;

/*
 * Why a list of file extensions is none the API takes, or null. Every `extensions` of the API names them one way, what
 * follows the dot without it, such as `ts`, or `d.ts` where a name may end in more than one.
 */
export function fileExtensionsProblem(call: string, extensions: unknown): string | null {
    const named = (each: unknown): boolean => typeof each === 'string' && each !== '' && !each.startsWith('.') && !/[\\/]/.test(each);

    return Array.isArray(extensions) && extensions.every(named) ? null : `${call} takes extensions without the dot, such as ts or md`;
}

/* Whether `host.copy` was handed an object with at least one of text, html or png, each of its own type. */
export function isCopyContent(content: unknown): boolean {
    if (typeof content !== 'object' || content === null) {
        return false;
    }

    const { text, html, png } = content as { text?: unknown; html?: unknown; png?: unknown };

    if ((text !== undefined && typeof text !== 'string') || (html !== undefined && typeof html !== 'string')) {
        return false;
    }

    if (png !== undefined && !(png instanceof Uint8Array)) {
        return false;
    }

    return text !== undefined || html !== undefined || png !== undefined;
}

// The prefixes of the actions whose launch, routine or artifact a machine of 0.32.0-beta.13 takes as a bare id, in the field of that name.
const ID_ON_THE_WIRE: readonly string[] = ['launch', 'routine', 'artifact'];

/* The fields of an action's input that such a machine takes as a bare id: the one named after the action, and the version `artifact.read` reads. */
function idFieldsOf(action: string): string[] {
    const field = action.slice(0, action.indexOf('.'));

    if (!ID_ON_THE_WIRE.includes(field)) {
        return [];
    }

    return action === 'artifact.read' ? [field, 'version'] : [field];
}

/*
 * An action's input as a client sends it: a ref where a machine of 0.32.0-beta.13 took a bare id goes as that id, which
 * every later machine takes too, so a client never has to tell the two apart.
 */
export function extensionActionInputToWire(action: string, input: unknown): unknown {
    if (typeof input !== 'object' || input === null) {
        return input;
    }

    const wire: Record<string, unknown> = { ...input };

    for (const field of idFieldsOf(action)) {
        const ref = wire[field];

        if (typeof ref === 'object' && ref !== null && 'id' in ref && typeof ref.id === 'string') {
            wire[field] = ref.id;
        }
    }

    return wire;
}

const PICTURE_ACTIONS: readonly string[] = ['browser.screenshot', 'device.screenshot'];

/* Why an action's output lacks what this API promises: a machine of 0.32.0-beta.13 answers a screenshot with a path on it, not the picture. */
export function extensionActionOutputGap(action: string, output: unknown): string | null {
    if (!PICTURE_ACTIONS.includes(action) || typeof output !== 'object' || output === null || 'png' in output) {
        return null;
    }

    return `This machine answers ${action} without the picture; update Ruimte on it`;
}

/* The output of `launch.list` with `change` applied to each launch. */
function withEachLaunch(output: object, change: (launch: Record<string, unknown>) => object): object {
    if (!('launches' in output) || !Array.isArray(output.launches)) {
        return output;
    }

    return {
        ...output,
        launches: output.launches.map((launch: unknown) => (typeof launch === 'object' && launch !== null ? change(launch as Record<string, unknown>) : launch))
    };
}

/* A launch with `member` applied to each of its members. */
function withMembers(launch: Record<string, unknown>, member: (each: unknown) => unknown): Record<string, unknown> {
    return Array.isArray(launch.members) ? { ...launch, members: launch.members.map(member) } : launch;
}

/*
 * An action's output as an extension reads it: a picture that crossed JSON as base64 becomes its bytes again, the `path`
 * a machine keeps beside it for a client of 0.32.0-beta.13 goes, the members of a launch, ids on the wire, become refs,
 * and a launch of such a machine names no source.
 */
export function extensionActionOutputOf(action: string, output: unknown): unknown {
    if (typeof output !== 'object' || output === null) {
        return output;
    }

    if (action === 'launch.list') {
        return withEachLaunch(output, (launch) => ({ source: null, ...withMembers(launch, (each) => (typeof each === 'string' ? { id: each } : each)) }));
    }

    if (!PICTURE_ACTIONS.includes(action)) {
        return output;
    }

    const { path: _path, ...picture } = output as { path?: unknown; png?: unknown };

    if (typeof picture.png !== 'string') {
        return picture;
    }

    return { ...picture, png: Uint8Array.from(atob(picture.png), (char) => char.charCodeAt(0)) };
}

/* The other way, for a test host whose author answers as an extension reads it, so it crosses JSON as a machine sends it. */
export function extensionActionOutputToWire(action: string, output: unknown): unknown {
    if (typeof output !== 'object' || output === null) {
        return output;
    }

    if (action === 'launch.list') {
        return withEachLaunch(output, (launch) => withMembers(launch, (each) => (typeof each === 'object' && each !== null && 'id' in each ? each.id : each)));
    }

    if (!('png' in output) || !(output.png instanceof Uint8Array)) {
        return output;
    }

    let binary = '';

    for (const byte of output.png) {
        binary += String.fromCharCode(byte);
    }

    return { ...output, png: btoa(binary) };
}

/*
 * The permission each call of `@ruimte/extension/client` needs, by its path, checked before anything else. A hook has no
 * Result, so one without its permission fails the surface that draws it. A call that is not here needs none.
 */
export const EXTENSION_CLIENT_PERMISSIONS: Readonly<Record<string, string>> = {
    'files.readText': 'files.read',
    'files.readBytes': 'files.read',
    'render.file': 'files.read',
    'files.write': 'files.write',
    'files.writeBytes': 'files.write',
    'files.list': 'files.read',
    'files.find': 'files.read',
    'files.watch': 'files.read',
    'git.status': 'git.read',
    'git.diff': 'git.read',
    'git.log': 'git.read',
    'terminals.read': 'terminals.read',
    'terminals.open': 'terminals.control',
    'terminals.write': 'terminals.control',
    'database.connections': 'database.read',
    'database.query': 'database.read',
    'chats.list': 'chats.read',
    'chats.read': 'chats.read',
    'chats.send': 'chats.send',
    'views.createCanvas': 'views.write',
    'views.rename': 'views.write',
    'context.read': 'context.read',
    'agents.run': 'agents.run',
    'agents.stream': 'agents.run',
    'agents.start': 'agents.start',
    'canvas.createNote': 'canvas.write',
    'canvas.createFile': 'canvas.write',
    'canvas.createBrowser': 'canvas.write',
    'canvas.createNode': 'canvas.write',
    'canvas.update': 'canvas.write',
    'canvas.writeNote': 'canvas.write',
    'canvas.arrange': 'canvas.write',
    'canvas.remove': 'canvas.write',
    'canvas.group': 'canvas.write',
    'canvas.link': 'canvas.write',
    'canvas.unlink': 'canvas.write',
    useAgents: 'agents.status',
    useAgent: 'agents.status',
    useSubagents: 'agents.status',
    // The summary `chats.list` answers, of one chat.
    useChat: 'chats.read',
    useUsageLimits: 'usage.read',
    // It opens the chat when it is not running, so it starts an agent as `agents.start` does.
    Chat: 'agents.start',
    ...Object.fromEntries(Object.entries(EXTENSION_ACTIONS).map(([action, permission]) => [extensionActionCall(action), permission]))
};

/*
 * The client events that take a permission, as a `ServerEvents` of `server/` takes the read permission of its area. Every
 * other event tells what is on screen, and a node in one carries its agent only with `agents.status`, as `useNodes` does.
 */
export const EXTENSION_CLIENT_EVENT_PERMISSIONS: Readonly<Record<string, string>> = {
    'agent.status': 'agents.status',
    'chat.turnFinished': 'chats.read'
};

/* The permission a client event takes, or null for one that tells only what is on screen. */
export function extensionClientEventPermission(event: string): string | null {
    return Object.hasOwn(EXTENSION_CLIENT_EVENT_PERMISSIONS, event) ? (EXTENSION_CLIENT_EVENT_PERMISSIONS[event] ?? null) : null;
}

/*
 * The calls of `@ruimte/extension/client` and `/server` that need no permission, named so that a call in neither list is a
 * failing test (`extension-client.test.ts`) rather than an unguarded one. `machine.run` checks the permission of the action it runs.
 */
export const EXTENSION_CALLS_WITHOUT_PERMISSION: readonly string[] = [
    'host.busy',
    'host.notify',
    'host.pickFolder',
    'host.openSettings',
    'host.confirm',
    'host.prompt',
    'host.pick',
    'host.openUrl',
    'host.copy',
    // The person picks the place or the file, and the clipboard is theirs to paste from.
    'host.saveFile',
    'host.pickFile',
    // What it draws is its own, and the PDF goes nowhere until the extension hands it on.
    'render.component',
    'files.open',
    'views.open',
    'views.focus',
    'canvas.select',
    'canvas.reveal',
    // Only the extension's own nodes, whose data it wrote, as `useNodeData` reads it.
    'canvas.nodes',
    // It only hears of chats the extension started hidden, which took `agents.start`.
    'agents.onShow',
    'storage.computer.get',
    'storage.computer.set',
    'storage.computer.delete',
    'storage.computer.watch',
    'storage.machine.get',
    'storage.machine.set',
    'storage.machine.delete',
    'storage.machine.watch',
    'storage.project.get',
    'storage.project.set',
    'storage.project.delete',
    'storage.project.watch',
    'secrets.get',
    'secrets.set',
    'secrets.delete',
    'projectSettings.get',
    'machine.run',
    'log.info',
    'log.error'
];

/*
 * The permission of each call only `@ruimte/extension/server` has, by its path. A call both sides have, such as
 * `files.readText`, takes the permission the client's table names.
 */
export const EXTENSION_SERVER_PERMISSIONS: Readonly<Record<string, string>> = {
    'problems.report': 'problemSources.provide',
    'problems.clear': 'problemSources.provide',
    'machine.linuxRuntime': 'machineSources.provide',
    'languageServers.add': 'languageServers.provide'
};

export function extensionCallPermission(call: string): string | null {
    for (const table of [EXTENSION_CLIENT_PERMISSIONS, EXTENSION_SERVER_PERMISSIONS]) {
        if (Object.hasOwn(table, call)) {
            return table[call] ?? null;
        }
    }

    return null;
}

/* The `unwrap` of `@ruimte/extension/client` and `/server`: the value of a Result, or its error thrown with the code on it. */
export function unwrapExtensionResult<Value, Code extends string>(
    result: { ok: true; value: Value } | { ok: false; error: { code: Code; message: string } }
): Value {
    if (result.ok) {
        return result.value;
    }

    throw Object.assign(new Error(result.error.message), { code: result.error.code });
}

/* What an extension reads when its manifest does not ask for a permission, on the client and on the machine alike. */
export function missingPermissionMessage(extension: string, permission: string): string {
    return `${extension} did not ask for the permission ${permission} in its manifest`;
}

/* Why a surface is no lazy import, such as `() => import('./Panel')`, or null when it is one or a frame. */
export function lazyComponentProblem(surface: { component?: unknown; frame?: unknown }, what: string): string | null {
    const { component } = surface;

    if (surface.frame !== undefined || (typeof component === 'function' && component.length === 0 && !/^(class|function [A-Z])/.test(String(component)))) {
        return null;
    }

    return `${what}: component must be a lazy import, such as () => import('./Panel')`;
}

/* Why a shortcut breaks the rule of every shortcut, a key on its own, or null when it has mod or alt. */
export function shortcutProblem(shortcut: string): string | null {
    const parts = shortcut.toLowerCase().split('+');

    return parts.some((part) => part === 'mod' || part === 'alt') ? null : `${shortcut} has no modifier: a shortcut needs mod or alt`;
}

const WINDOWS_ABSOLUTE = /^([A-Za-z]:[\\/]|[\\/]{2})/;

interface SplitPath {
    // `/`, `C:\`, `\\` of a UNC path or `\` of a drive's own root, so a folder at the root keeps it: `/` and `C:\` stay whole.
    root: string;
    parts: string[];
}

function splitPath(path: string, separator: string): SplitPath {
    const drive = /^([A-Za-z]:)[\\/]/.exec(path)?.[1];
    const root = drive !== undefined ? `${drive}${separator}` : /^[\\/]{2}/.test(path) ? `${separator}${separator}` : /^[\\/]/.test(path) ? separator : '';

    return {
        root,
        parts: path
            .slice(drive === undefined ? 0 : 2)
            .split(/[\\/]/)
            .filter((part) => part !== '' && part !== '.')
    };
}

function joinedPath({ root, parts }: SplitPath, separator: string): string {
    return `${root}${parts.join(separator)}`;
}

/*
 * A path an extension names, inside the project folder: relative to it, or absolute, also with a drive letter or as a
 * UNC path. Written with the separator of the folder. Null for one that leaves it, through either slash, since a
 * Windows machine reads `sub\..\..\x` as two steps up, and compared without case there, as Windows names files.
 */
export function extensionProjectPath(folder: string, path: string): string | null {
    const windows = WINDOWS_ABSOLUTE.test(folder);
    const separator = windows ? '\\' : '/';
    const absolute = path.startsWith('/') || path.startsWith('\\') || WINDOWS_ABSOLUTE.test(path);
    const inFolder = splitPath(folder, separator);
    const named = absolute ? splitPath(path, separator) : { root: inFolder.root, parts: [...inFolder.parts, ...splitPath(path, separator).parts] };
    const root = joinedPath(inFolder, separator);
    const joined = joinedPath(named, separator);
    const same = (text: string): string => (windows ? text.toLowerCase() : text);
    const within = same(root.endsWith(separator) ? root : `${root}${separator}`);

    if (named.parts.includes('..') || (same(joined) !== same(root) && !same(joined).startsWith(within))) {
        return null;
    }

    return joined;
}

/* What an extension's `locales/<language>.json` holds: words, by key, nested as deep as it likes. */
export interface ExtensionWords {
    readonly [key: string]: string | ExtensionWords;
}

/* A language's words over English, key by key down every nested object, so a word a language lacks stays English. */
export function wordsOver(english: ExtensionWords, own: ExtensionWords): ExtensionWords {
    const merged: Record<string, string | ExtensionWords> = { ...english };

    for (const [key, value] of Object.entries(own)) {
        const under = merged[key];

        merged[key] = typeof value === 'object' && typeof under === 'object' ? wordsOver(under, value) : value;
    }

    return merged;
}

function wordAt(words: ExtensionWords, key: string): string | undefined {
    const flat = words[key];

    if (typeof flat === 'string') {
        return flat;
    }

    let found: string | ExtensionWords | undefined = words;

    for (const part of key.split('.')) {
        found = typeof found === 'object' ? found[part] : undefined;
    }

    return typeof found === 'string' ? found : undefined;
}

/*
 * The words of `t` in `useLocale`, on the client and in a test alike: a key with dots reads into nested objects, and with a
 * number `count` the form of the language for it (`<key>_one`, `<key>_other`) comes first. An unknown key reads as itself.
 */
export function extensionWord(words: ExtensionWords, language: string, key: string, values: Readonly<Record<string, string | number>> = {}): string {
    const count = values.count;
    const plural = typeof count === 'number' ? [`${key}_${new Intl.PluralRules(language).select(count)}`, `${key}_other`] : [];
    const text = [...plural, key].map((each) => wordAt(words, each)).find((each) => each !== undefined) ?? key;

    return Object.entries(values).reduce((written, [name, value]) => written.replaceAll(`{{${name}}}`, String(value)), text);
}
