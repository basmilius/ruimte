import { base64Of, bytesOfBase64 } from './base64.ts';
import { EXTENSION_PROJECT_CALLS, EXTENSION_PROJECT_EVENTS, EXTENSION_SERVER_PROJECT_CALLS } from './extension-project-calls.ts';
import { EXTENSION_SLOT_NAMES, EXTENSION_UI_NAMES } from './extension-vocabularies.generated.ts';

/*
 * What the client host of an extension decides without drawing anything: the places of its slots and the permission
 * of each call. The host refuses with it, and `ruimte extension test` holds an author's code to the same answers. Pure,
 * with no import that needs zod.
 */

// The most JSON `canvas.update` of `server/` puts in one node's `data`, which lands in the project file a team commits.
export const EXTENSION_NODE_DATA_MAX_BYTES = 256 * 1024;

/* Why `data` is more than one node of an extension holds, or null. */
export function nodeDataProblem(data: unknown): string | null {
    const json = JSON.stringify(data) ?? '';

    return new TextEncoder().encode(json).byteLength > EXTENSION_NODE_DATA_MAX_BYTES
        ? `The data of one node is at most ${EXTENSION_NODE_DATA_MAX_BYTES} bytes as JSON`
        : null;
}

// The most text one note or canvas text takes from an extension, for the same reason.
export const EXTENSION_CANVAS_TEXT_MAX_BYTES = 256 * 1024;

/* Why `text` is more than a note or a canvas text takes, or null. */
export function canvasTextProblem(text: string): string | null {
    return new TextEncoder().encode(text).byteLength > EXTENSION_CANVAS_TEXT_MAX_BYTES
        ? `The text on a canvas is at most ${EXTENSION_CANVAS_TEXT_MAX_BYTES} bytes`
        : null;
}

/*
 * Why a chat would not read `text` as a message, or null. A first word of `/` and a name runs a command of the CLI, such as
 * `/clear`, which is the person's. One with another slash in it is a path.
 */
export function chatCommandProblem(text: string): string | null {
    const command = /^\s*(\/[^\s/]+)(?:\s|$)/.exec(text)?.[1];

    return command === undefined ? null : `${command} is a command of the chat, which only the person runs. Use chats.compact, or start with plain text`;
}

// What one folder lists, for the files panel (`fs.list`) and `files.list` alike. A longer one nobody scrolls; the rest is a "more" row in the tree.
export const FS_LIST_MAX_ENTRIES = 2000;
// Paths `files.find` answers when an extension names no limit, and the most it ever answers.
export const EXTENSION_FIND_DEFAULT_LIMIT = 1000;
export const EXTENSION_FIND_MAX_LIMIT = 5000;
// Matches `files.search` answers, by default and at most: as many as a person's own search shows (`FS_GREP_MAX_RESULTS`).
export const EXTENSION_SEARCH_MAX_LIMIT = 200;

// As much as a pasted script, and far below what a frame of the wire holds.
export const EXTENSION_TERMINAL_TEXT_MAX = 65_536;

/* Every place an extension may put an action, a menu or a widget: the `SlotName` of `@ruimte/extension/client`, read from its `.d.ts`. */
export { EXTENSION_SLOT_NAMES };
export type ExtensionSlotName = (typeof EXTENSION_SLOT_NAMES)[number];

/* What `@ruimte/extension/ui` hands an extension, read from its `.d.ts`: the components API 1 promises and no others. */
export { EXTENSION_UI_NAMES };

export function isExtensionSlotName(name: string): name is ExtensionSlotName {
    return (EXTENSION_SLOT_NAMES as readonly string[]).includes(name);
}

/*
 * Why a list of file extensions is none the API takes, or null. Every `extensions` of the API names them one way, what
 * follows the dot without it, such as `ts`, or `d.ts` where a name may end in more than one.
 */
export function fileExtensionsProblem(call: string, extensions: unknown): string | null {
    const named = (each: unknown): boolean => typeof each === 'string' && each !== '' && !each.startsWith('.') && !/[\\/]/.test(each);

    return Array.isArray(extensions) && extensions.every(named) ? null : `${call} takes extensions without the dot, such as ts or md`;
}

/* Before the id of an extension where the machine writes down who acted, such as the maker of a routine. */
export const EXTENSION_ACTOR_PREFIX = 'extension:';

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

/* The field of an action's output that holds a picture or a video, which crosses JSON as base64. */
const BYTES_FIELDS: Readonly<Record<string, string>> = { 'browser.screenshot': 'png', 'device.screenshot': 'png', 'device.record': 'mp4' };

export function extensionActionBytesField(action: string): string | null {
    return Object.hasOwn(BYTES_FIELDS, action) ? (BYTES_FIELDS[action] ?? null) : null;
}

/* Why an action's output lacks what this API promises: a machine of 0.32.0-beta.13 answers a screenshot with a path on it, not the picture. */
export function extensionActionOutputGap(action: string, output: unknown): string | null {
    const field = extensionActionBytesField(action);

    if (field === null || typeof output !== 'object' || output === null || field in output) {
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

    const field = extensionActionBytesField(action);

    if (field === null) {
        return output;
    }

    const { path: _path, ...rest } = output as Record<string, unknown>;
    const base64 = rest[field];

    return typeof base64 === 'string' ? { ...rest, [field]: bytesOfBase64(base64) } : rest;
}

/* The other way, for a test host whose author answers as an extension reads it, so it crosses JSON as a machine sends it. */
export function extensionActionOutputToWire(action: string, output: unknown): unknown {
    if (typeof output !== 'object' || output === null) {
        return output;
    }

    if (action === 'launch.list') {
        return withEachLaunch(output, (launch) => withMembers(launch, (each) => (typeof each === 'object' && each !== null && 'id' in each ? each.id : each)));
    }

    const field = extensionActionBytesField(action);
    const bytes = field === null ? undefined : (output as Record<string, unknown>)[field];

    if (field === null || !(bytes instanceof Uint8Array)) {
        return output;
    }

    return { ...output, [field]: base64Of(bytes) };
}

/*
 * The permission each call of `@ruimte/extension/client` needs, by its path, checked before anything else. A hook has no
 * Result, so one without its permission fails the surface that draws it. A call that is not here needs none.
 */
export const EXTENSION_CLIENT_PERMISSIONS: Readonly<Record<string, string>> = {
    ...Object.fromEntries(Object.entries(EXTENSION_PROJECT_CALLS).flatMap(([call, permission]) => (permission === null ? [] : [[call, permission]]))),
    // What only `client/` adds to an area of the project API.
    'agents.stream': 'agents.run',
    'canvas.remove': 'canvas.write',
    'views.remove': 'views.write',
    useAgents: 'agents.status',
    useAgent: 'agents.status',
    useSubagents: 'agents.status',
    // The summary `chats.list` answers, of one chat.
    useChat: 'chats.read',
    useUsageLimits: 'usage.read',
    // What a slot around an editor tells of the selection takes it too.
    useEditorSelection: 'editor.read',
    // It opens the chat when it is not running, so it starts an agent as `agents.start` does.
    Chat: 'agents.start',
    FileDocument: 'files.read'
};

/*
 * The client events that take a permission, as a `ServerEvents` of `server/` takes the read permission of its area. Every
 * other event tells what is on screen, and a node in one carries its agent only with `agents.status`, as `useNodes` does.
 */
export const EXTENSION_CLIENT_EVENT_PERMISSIONS: Readonly<Record<string, string>> = Object.fromEntries(
    Object.entries(EXTENSION_PROJECT_EVENTS).flatMap(([event, { client }]) => (client === null ? [] : [[event, client]]))
);

/* What a list of refs lost, gained and changed. */
export interface RefDifferences<Item> {
    added: Item[];
    changed: Item[];
    removed: Item[];
}

/*
 * What `node.*` and `view.*` tell of on either side, from what an extension reads of each thing before and after, over every canvas
 * at once, so a node that moves between two is one that changed. What its agent does is told by `agent.status` alone.
 */
export function refDifferences<Item extends { id: string; agent?: unknown }>(before: readonly Item[], after: readonly Item[]): RefDifferences<Item> {
    const old = new Map(before.map((item) => [item.id, item]));
    const kept = new Set(after.map(({ id }) => id));
    const textOf = (item: Item): string => JSON.stringify({ ...item, agent: undefined });

    return {
        added: after.filter(({ id }) => !old.has(id)),
        changed: after.filter((item) => {
            const known = old.get(item.id);

            return known !== undefined && known !== item && textOf(known) !== textOf(item);
        }),
        removed: before.filter(({ id }) => !kept.has(id))
    };
}

/* The permission a client event takes, or null for one that tells only what is on screen. */
export function extensionClientEventPermission(event: string): string | null {
    return Object.hasOwn(EXTENSION_CLIENT_EVENT_PERMISSIONS, event) ? (EXTENSION_CLIENT_EVENT_PERMISSIONS[event] ?? null) : null;
}

/*
 * The calls of `@ruimte/extension/client` and `/server` that need no permission, named so that a call in neither list is a
 * failing test (`extension-client.test.ts`) rather than an unguarded one.
 */
export const EXTENSION_CALLS_WITHOUT_PERMISSION: readonly string[] = [
    'host.busy',
    'host.notify',
    'host.pickFolder',
    // The dialog is the person's consent, and it reaches only the file they chose.
    'host.saveFile',
    'host.pickFile',
    // What it asks depends on the target and, for a node or a view, on its kind, so the call asks it itself (`renderPermissions`).
    'host.render',
    // As `host.render`, and the print dialog is the person's consent to what leaves for the printer.
    'host.print',
    'host.openSettings',
    'host.confirm',
    'host.prompt',
    'host.pick',
    'host.openUrl',
    'host.copy',
    // They show the person something of the project and tell the extension nothing of what is in it.
    'files.open',
    'artifacts.open',
    'views.open',
    'views.focus',
    'canvas.select',
    'canvas.reveal',
    ...Object.entries(EXTENSION_PROJECT_CALLS).flatMap(([call, permission]) => (permission === null ? [call] : [])),
    // It only names the project the calls after it go to, each held to its own permission.
    'inProject',
    // What `useProject` tells, and what the machine tells `server/` of whoever called it.
    'currentProject',
    'callerProject',
    // It only hears of chats the extension started hidden, which took `agents.start`.
    'agents.onShow',
    ...['computer', 'machine', 'project'].flatMap((scope) => ['get', 'set', 'delete', 'keys', 'watch'].map((call) => `storage.${scope}.${call}`)),
    'secrets.get',
    'secrets.set',
    'secrets.delete',
    'settings.get',
    'settings.watch',
    'projectSettings.get',
    'projectSettings.watch',
    'log.info',
    'log.error'
];

/*
 * The permission of each call only `@ruimte/extension/server` has, by its path. A call both sides have, such as
 * `files.readText`, takes the permission the client's table names.
 */
export const EXTENSION_SERVER_PERMISSIONS: Readonly<Record<string, string>> = {
    ...EXTENSION_SERVER_PROJECT_CALLS,
    'projects.list': 'projects.read',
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

/* The `ExtensionError` of `@ruimte/extension/client` and `/server`, one class on both sides so each host knows what was thrown. */
export class ExtensionError<Code extends string = string> extends Error {
    override readonly name = 'ExtensionError';
    readonly code: Code;
    readonly text: ExtensionText;

    constructor(code: Code, text: ExtensionText) {
        super(typeof text === 'string' ? text : text.t);
        this.code = code;
        this.text = text;
    }
}

/* The `unwrap` of `@ruimte/extension/client` and `/server`: the value of a Result, or its error thrown with the code on it. */
export function unwrapExtensionResult<Value, Code extends string>(
    result: { ok: true; value: Value } | { ok: false; error: { code: Code; message: string } }
): Value {
    if (result.ok) {
        return result.value;
    }

    throw new ExtensionError(result.error.code, result.error.message);
}

/* A `Uint8Array` of another realm, such as a frame's, counts too, where `instanceof` would say no. */
export function isUint8Array(value: unknown): value is Uint8Array {
    return Object.prototype.toString.call(value) === '[object Uint8Array]';
}

/* Why `files.writeBytes` was handed something other than bytes and its options, or null. */
export function writeBytesProblem(bytes: unknown, options: unknown): string | null {
    if (!isUint8Array(bytes)) {
        return 'files.writeBytes: bytes must be a Uint8Array';
    }

    if (options === undefined) {
        return null;
    }

    if (typeof options !== 'object' || options === null) {
        return 'files.writeBytes: options must be an object';
    }

    const { replace, version } = options as { replace?: unknown; version?: unknown };

    if (replace !== undefined && typeof replace !== 'boolean') {
        return 'files.writeBytes: replace must be a boolean';
    }

    return version === undefined || (typeof version === 'string' && version !== '') ? null : 'files.writeBytes: version is one a read answered';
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

/* Without its `..`, so `docs/../assets/logo.png`, as a document in a subfolder names a picture, is the path it means. */
function withoutParents({ root, parts }: SplitPath): SplitPath {
    const kept: string[] = [];

    for (const part of parts) {
        if (part === '..') {
            kept.pop();
        } else {
            kept.push(part);
        }
    }

    return { root, parts: kept };
}

function joinedPath({ root, parts }: SplitPath, separator: string): string {
    return `${root}${parts.join(separator)}`;
}

/*
 * A path an extension names, inside the project folder: relative to it, or absolute, also with a drive letter or as a
 * UNC path. Written with the separator of the folder and without `..`. Null for one that leaves it, through either slash,
 * since a Windows machine reads `sub\..\..\x` as two steps up, and compared without case there, as Windows names files.
 */
export function extensionProjectPath(folder: string, path: string): string | null {
    const windows = WINDOWS_ABSOLUTE.test(folder);
    const separator = windows ? '\\' : '/';
    const absolute = path.startsWith('/') || path.startsWith('\\') || WINDOWS_ABSOLUTE.test(path);
    const inFolder = splitPath(folder, separator);
    const named = withoutParents(
        absolute ? splitPath(path, separator) : { root: inFolder.root, parts: [...inFolder.parts, ...splitPath(path, separator).parts] }
    );
    const root = joinedPath(inFolder, separator);
    const joined = joinedPath(named, separator);
    const same = (text: string): string => (windows ? text.toLowerCase() : text);
    const within = same(root.endsWith(separator) ? root : `${root}${separator}`);

    if (same(joined) !== same(root) && !same(joined).startsWith(within)) {
        return null;
    }

    return joined;
}

/* The most `host.saveFile` and `files.writeBytes` write and `host.pickFile` and `files.readBytes` read, the bound of one read or write of a machine's file. */
export const EXTENSION_FILE_MAX_BYTES = 32 * 1024 * 1024;

/* The most text `files.readText` and `files.write` carry, in UTF-8: what the machine reads of one file as text. */
export const EXTENSION_TEXT_MAX_BYTES = 2 * 1024 * 1024;

/*
 * The longest name `host.saveFile` suggests, in UTF-8 bytes, within the 255 a file system takes per name: APFS and ext4
 * count bytes, NTFS counts UTF-16 units, of which a name never has more than it has UTF-8 bytes.
 */
export const SAVE_FILE_NAME_MAX_BYTES = 200;

/* Why a file is past `EXTENSION_FILE_MAX_BYTES`, as `host.saveFile` and `host.pickFile` answer it with `limit`. */
export function fileTooLargeMessage(name: string): string {
    return `${name} is larger than ${EXTENSION_FILE_MAX_BYTES / 1024 / 1024} MiB`;
}

/*
 * Runs one listener of an extension by itself: what it throws, or the promise it refuses, goes to `failed`, so the listeners after
 * it still hear and the process of `server/` lives on.
 */
export function runListener(listener: () => unknown, failed: (e: unknown) => void): void {
    try {
        const answer = listener();

        if (answer instanceof Promise) {
            answer.catch(failed);
        }
    } catch (e) {
        failed(e);
    }
}

/* An argument of the wrong shape, the one thing a call of the client API throws for, in the client host and the test host alike. */
export function assertShape(problem: string | null): void {
    if (problem !== null) {
        throw new TypeError(problem);
    }
}

const FILE_NAME_BYTES = new TextEncoder();
const PICK_EXTENSIONS_MAX = 16;
const PICK_EXTENSION = /^[a-z0-9]{1,10}$/i;
const MIME = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i;

/*
 * Why the file `host.saveFile` is handed is of the wrong shape, or null when it is right: a name a save dialog can suggest,
 * never a path and at most `SAVE_FILE_NAME_MAX_BYTES` in UTF-8, a MIME type and bytes. Its size is no question of shape:
 * past the bound the call answers `limit`.
 */
export function saveFileProblem(file: unknown, isOwnToast: (toast: unknown) => boolean = () => false): string | null {
    const { name, bytes, mime, announce } = (typeof file === 'object' && file !== null ? file : {}) as {
        name?: unknown;
        bytes?: unknown;
        mime?: unknown;
        announce?: unknown;
    };

    if (typeof name !== 'string' || name.trim() === '' || name === '.' || name === '..' || /[/\\\0]/.test(name)) {
        return 'saveFile: name is a file name, not a path';
    }

    if (FILE_NAME_BYTES.encode(name).length > SAVE_FILE_NAME_MAX_BYTES) {
        return `saveFile: name is at most ${SAVE_FILE_NAME_MAX_BYTES} bytes in UTF-8`;
    }

    if (!(bytes instanceof Uint8Array)) {
        return 'saveFile: bytes is a Uint8Array';
    }

    if (typeof mime !== 'string' || !MIME.test(mime)) {
        return 'saveFile: mime is a MIME type, such as application/pdf';
    }

    if (announce !== undefined && !isOwnToast(announce)) {
        return 'saveFile: announce is the toast host.busy gave this extension';
    }

    return null;
}

/* Why the place `files.open` goes to is of the wrong shape, or null when it is right: a line, and a column when it names one, from 1. */
export function openAtProblem(at: unknown): string | null {
    if (at === undefined) {
        return null;
    }

    const { line, column = 1 } = (typeof at === 'object' && at !== null ? at : {}) as { line?: unknown; column?: unknown };

    return [line, column].every((value) => Number.isInteger(value) && (value as number) >= 1)
        ? null
        : 'files.open: at takes a line and a column as whole numbers from 1, such as { line: 12 }';
}

/* Why what `host.pickFile` is handed is of the wrong shape, or null when it is right: at most 16 extensions, each without a dot. */
export function pickFileProblem(options: unknown): string | null {
    if (options === undefined) {
        return null;
    }

    const extensions = typeof options === 'object' && options !== null ? (options as { extensions?: unknown }).extensions : null;

    if (extensions === undefined) {
        return null;
    }

    const problem = fileExtensionsProblem('host.pickFile', extensions);

    if (problem !== null) {
        return problem;
    }

    // What the dialog of the desktop app takes as a filter.
    return (extensions as string[]).length <= PICK_EXTENSIONS_MAX && (extensions as string[]).every((extension) => PICK_EXTENSION.test(extension))
        ? null
        : `host.pickFile takes at most ${PICK_EXTENSIONS_MAX} extensions of a few letters or digits, such as md`;
}

/* The formats `host.copy` puts on the clipboard in one entry. */
export const EXTENSION_COPY_FORMATS = ['text', 'html', 'png'] as const;
export type ExtensionCopyFormat = (typeof EXTENSION_COPY_FORMATS)[number];

/* The most pixels of a picture `host.copy` decodes onto the clipboard or the render window captures: the one bound for both. */
export const EXTENSION_IMAGE_MAX_PIXELS = 32 * 1000 * 1000;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/*
 * The width and height a PNG says it has, read from its header without decoding a pixel, or null for bytes that are no
 * PNG: the signature, then `IHDR` as the first chunk, of 13 bytes, with a width and height above zero.
 */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
    if (bytes.length < 33 || PNG_SIGNATURE.some((byte, index) => bytes[index] !== byte)) {
        return null;
    }

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const type = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);

    if (view.getUint32(8) !== 13 || type !== 'IHDR') {
        return null;
    }

    const width = view.getUint32(16);
    const height = view.getUint32(20);

    return width > 0 && height > 0 ? { width, height } : null;
}

/*
 * Why what the rich `host.copy` is handed is of the wrong shape, or null when it is right: an object with at least one of
 * `text` and `html` as a string or `png` as the bytes of a PNG. A format this Ruimte does not know is no question of shape
 * but `unavailable` (`copyContentRefusal`), so an extension can copy what a later Ruimte adds and hear it is missing here.
 */
export function copyContentProblem(content: unknown): string | null {
    if (typeof content !== 'object' || content === null || Array.isArray(content)) {
        return 'copy: content is a string or an object with text, html or png';
    }

    const { text, html, png } = content as { text?: unknown; html?: unknown; png?: unknown };

    if (Object.values(content).every((value) => value === undefined)) {
        return 'copy: content has text, html or png';
    }

    if (text !== undefined && typeof text !== 'string') {
        return 'copy: text must be a string';
    }

    if (html !== undefined && typeof html !== 'string') {
        return 'copy: html must be a string';
    }

    if (png !== undefined && (!isUint8Array(png) || pngSize(png) === null)) {
        return 'copy: png must be the bytes of a PNG image as a Uint8Array';
    }

    return null;
}

/*
 * Why the rich `host.copy` answers no before it reaches the clipboard, for content of the right shape: a format this
 * Ruimte does not know is `unavailable`, and a format past 32 MiB or a picture past `EXTENSION_IMAGE_MAX_PIXELS` is `limit`,
 * found before a pixel is decoded. Null when it may go on.
 */
export function copyContentRefusal(content: object): { code: 'unavailable' | 'limit'; message: string } | null {
    const unknown = Object.keys(content).filter(
        (key) => !(EXTENSION_COPY_FORMATS as readonly string[]).includes(key) && (content as Record<string, unknown>)[key] !== undefined
    );

    if (unknown.length > 0) {
        return { code: 'unavailable', message: `This Ruimte cannot copy ${unknown.join(', ')}` };
    }

    const { text, html, png } = content as { text?: string; html?: string; png?: Uint8Array };
    const encoder = new TextEncoder();

    for (const [format, value] of [
        ['text', text],
        ['html', html]
    ] as const) {
        // A UTF-16 unit is at most three bytes of UTF-8, so only a long text is measured.
        if (value !== undefined && value.length * 3 > EXTENSION_FILE_MAX_BYTES && encoder.encode(value).byteLength > EXTENSION_FILE_MAX_BYTES) {
            return { code: 'limit', message: `The ${format} to copy is larger than ${EXTENSION_FILE_MAX_BYTES / 1024 / 1024} MiB` };
        }
    }

    if (png !== undefined) {
        if (png.length > EXTENSION_FILE_MAX_BYTES) {
            return { code: 'limit', message: `The png to copy is larger than ${EXTENSION_FILE_MAX_BYTES / 1024 / 1024} MiB` };
        }

        const size = pngSize(png);

        if (size !== null && size.width * size.height > EXTENSION_IMAGE_MAX_PIXELS) {
            return { code: 'limit', message: `The png to copy is ${size.width} by ${size.height}, more than ${EXTENSION_IMAGE_MAX_PIXELS} pixels` };
        }
    }

    return null;
}

/* The paper, orientation and margins of a page `host.render` and `host.print` lay out on: A4 portrait with margins unless it says otherwise. */
export const RENDER_PAPER_SIZES = ['A4', 'A3', 'Letter', 'Legal'] as const;
export const RENDER_ORIENTATIONS = ['portrait', 'landscape'] as const;
export const RENDER_MARGINS = ['default', 'none'] as const;
export const RENDER_FORMATS = ['pdf', 'png', 'svg', 'html'] as const;
export type ExtensionRenderFormat = (typeof RENDER_FORMATS)[number];
const RENDER_THEMES = ['light', 'dark'];
const RENDER_TARGET_KEYS = ['file', 'component', 'html', 'node', 'nodes', 'view'];
/* The most nodes one render of a selection names. */
export const RENDER_MAX_NODES = 500;
/*
 * The bounds of a PNG, for the client and the shell alike: its layout width in CSS pixels, its scale, and its longest
 * side in pixels of the result, beside `EXTENSION_IMAGE_MAX_PIXELS` for its area. Past the side or the area it is `limit`.
 */
export const RENDER_PNG_MAX_WIDTH = 8192;
export const RENDER_PNG_MIN_SCALE = 0.5;
export const RENDER_PNG_MAX_SCALE = 4;
export const RENDER_PNG_MAX_EDGE = 16384;

/*
 * What a node or a view of each kind renders to, and the permissions it asks beside `context.read`. Every other kind
 * answers `unavailable`. A file, a component or HTML handed in directly renders to `pdf`, `png` and `html`. A canvas,
 * and a selection of nodes on one, also asks what each of its nodes reads (`renderMemberPermissions`); it renders to
 * `svg` only while each of them is a vector (`RENDER_VECTOR_KINDS`). `host.print` prints what renders to `pdf`.
 */
export const RENDER_KINDS: Readonly<Record<string, { formats: readonly ExtensionRenderFormat[]; permissions: readonly string[] }>> = {
    file: { formats: ['pdf', 'png', 'html'], permissions: ['files.read'] },
    note: { formats: ['pdf', 'png', 'html'], permissions: ['files.read'] },
    // A drawing, a diagram and a canvas are pictures: as a document a person keeps, their `svg` is what they are.
    drawing: { formats: ['png', 'svg'], permissions: [] },
    diagram: { formats: ['png', 'svg'], permissions: [] },
    // A thread is drawn as markdown, so a picture of the project it names is read as a note's is.
    chat: { formats: ['pdf', 'png', 'html'], permissions: ['chats.read', 'files.read'] },
    canvas: { formats: ['png', 'svg'], permissions: [] }
};

/* The nodes on a canvas an SVG of it can hold: what is drawn as vectors, and a group, which is only its frame. */
export const RENDER_VECTOR_KINDS: readonly string[] = ['drawing', 'diagram', 'group'];
const DIRECT_RENDER_FORMATS: readonly ExtensionRenderFormat[] = ['pdf', 'png', 'html'];

// `Object.hasOwn`, so a kind such as `constructor` reads nothing from the prototype.
function renderKindOf(kind: string): (typeof RENDER_KINDS)[string] | null {
    return Object.hasOwn(RENDER_KINDS, kind) ? (RENDER_KINDS[kind] ?? null) : null;
}

function isRenderFormat(format: string): format is ExtensionRenderFormat {
    return (RENDER_FORMATS as readonly string[]).includes(format);
}

export type RenderPaperSize = (typeof RENDER_PAPER_SIZES)[number];
export type RenderOrientation = (typeof RENDER_ORIENTATIONS)[number];
export type RenderMargins = (typeof RENDER_MARGINS)[number];

/*
 * How many renders wait behind the one a window runs, on the render stage and in the shell's print alike; one more
 * answers `limit` before it draws or reads anything.
 */
export const RENDER_WAITING_MAX = 2;

export interface ExtensionRenderPage {
    size?: RenderPaperSize;
    orientation?: RenderOrientation;
    margins?: RenderMargins;
}

function oneOf(value: unknown, allowed: readonly string[]): boolean {
    return value === undefined || allowed.includes(value as string);
}

/*
 * Why what `host.render` is handed is of the wrong shape, or null when it is right: one target (`renderTargetProblem`)
 * and options that name a format. Whether the file is inside the project is no question of shape: outside it the call
 * answers `outside-project`. Nor is a format this Ruimte does not know, which answers `unavailable`
 * (`renderUnavailable`), so an extension can ask for what a later Ruimte adds and hear it is missing.
 */
export function renderProblem(target: unknown, options: unknown): string | null {
    const wrong = renderTargetProblem(target, 'render');

    if (wrong !== null) {
        return wrong;
    }

    if (typeof options !== 'object' || options === null) {
        return `render: options name a format, one of ${RENDER_FORMATS.join(', ')}`;
    }

    const { format, page, width, scale, signal } = options as Record<string, unknown>;

    if (typeof format !== 'string' || format === '') {
        return `render: format is one of ${RENDER_FORMATS.join(', ')}`;
    }

    if (signal !== undefined && !(signal instanceof AbortSignal)) {
        return 'render: signal is an AbortSignal';
    }

    const known = isRenderFormat(format);

    // An HTML document keeps its page for when a person prints it.
    if (known && page !== undefined && format !== 'pdf' && format !== 'html') {
        return 'render: page is for a pdf or html';
    }

    if (known && (width !== undefined || scale !== undefined) && format !== 'png') {
        return 'render: width and scale are for a png';
    }

    if (width !== undefined && (typeof width !== 'number' || !Number.isInteger(width) || width < 1 || width > RENDER_PNG_MAX_WIDTH)) {
        return `render: width is a whole number of pixels from 1 to ${RENDER_PNG_MAX_WIDTH}`;
    }

    if (scale !== undefined && (typeof scale !== 'number' || !(scale >= RENDER_PNG_MIN_SCALE && scale <= RENDER_PNG_MAX_SCALE))) {
        return `render: scale is a number from ${RENDER_PNG_MIN_SCALE} to ${RENDER_PNG_MAX_SCALE}`;
    }

    return renderLayoutProblem(options, 'render');
}

/* Why what `host.print` is handed is of the wrong shape, or null when it is right: a target as for `render`, and options without a format. */
export function printProblem(target: unknown, options: unknown): string | null {
    const wrong = renderTargetProblem(target, 'print');

    if (wrong !== null) {
        return wrong;
    }

    if (options === undefined) {
        return null;
    }

    if (typeof options !== 'object' || options === null) {
        return 'print: options must be an object';
    }

    return renderLayoutProblem(options, 'print');
}

/* One target: a file by its path, a lazy component with its props, HTML, a node, some nodes of one canvas, or a view. */
function renderTargetProblem(target: unknown, call: string): string | null {
    const named = typeof target === 'object' && target !== null ? RENDER_TARGET_KEYS.filter((key) => key in target) : [];

    if (named.length !== 1) {
        return `${call}: target is one of { file }, { component }, { html }, { node }, { nodes } or { view }`;
    }

    const { file, component, props, html, node, view } = target as Record<string, unknown>;

    if (named[0] === 'file' && (typeof file !== 'string' || file === '')) {
        return `${call}: file is the path of a file of the project`;
    }

    if (named[0] === 'component') {
        const lazy = lazyComponentProblem({ component }, call);

        if (lazy !== null) {
            return lazy;
        }

        if (props !== undefined && (typeof props !== 'object' || props === null)) {
            return `${call}: props must be an object`;
        }
    }

    if (named[0] === 'html' && typeof html !== 'string') {
        return `${call}: html must be a string`;
    }

    if (named[0] === 'nodes') {
        const refs = (target as { nodes?: unknown }).nodes;

        if (
            !Array.isArray(refs) ||
            refs.length === 0 ||
            refs.length > RENDER_MAX_NODES ||
            refs.some((ref) => typeof ref !== 'object' || ref === null || typeof (ref as { id?: unknown }).id !== 'string' || (ref as { id: string }).id === '')
        ) {
            return `${call}: nodes is a list of 1 to ${RENDER_MAX_NODES} NodeRefs, { id }`;
        }

        if (new Set(refs.map((ref: { id: string }) => ref.id)).size !== refs.length) {
            return `${call}: nodes names each node once`;
        }
    }

    for (const [key, ref] of [
        ['node', node],
        ['view', view]
    ] as const) {
        if (
            named[0] === key &&
            (typeof ref !== 'object' || ref === null || typeof (ref as { id?: unknown }).id !== 'string' || (ref as { id: string }).id === '')
        ) {
            return `${call}: ${key} is a ${key === 'node' ? 'NodeRef' : 'ViewRef'}, { id }`;
        }
    }

    return null;
}

/* The theme, page, css and title a render and a print share. */
function renderLayoutProblem(options: object, call: string): string | null {
    const { theme, page, css, title } = options as Record<string, unknown>;

    if (!oneOf(theme, RENDER_THEMES)) {
        return `${call}: theme is light or dark`;
    }

    if (page !== undefined) {
        if (typeof page !== 'object' || page === null) {
            return `${call}: page must be an object`;
        }

        const { size, orientation, margins } = page as Record<string, unknown>;

        if (!oneOf(size, RENDER_PAPER_SIZES)) {
            return `${call}: page.size is one of ${RENDER_PAPER_SIZES.join(', ')}`;
        }

        if (!oneOf(orientation, RENDER_ORIENTATIONS)) {
            return `${call}: page.orientation is one of ${RENDER_ORIENTATIONS.join(', ')}`;
        }

        if (!oneOf(margins, RENDER_MARGINS)) {
            return `${call}: page.margins is one of ${RENDER_MARGINS.join(', ')}`;
        }
    }

    if (css !== undefined && typeof css !== 'string') {
        return `${call}: css must be a string`;
    }

    if (title !== undefined && typeof title !== 'string') {
        return `${call}: title must be a string`;
    }

    return null;
}

/*
 * The permissions a render or a print of this target needs before it is looked at: a file is read, as `files.readBytes`
 * reads it; a node or a view needs `context.read`, and then what its kind asks (`renderKindPermissions`); a component or
 * HTML none.
 */
export function renderPermissions(target: object): readonly string[] {
    if ('file' in target) {
        return ['files.read'];
    }

    return 'node' in target || 'nodes' in target || 'view' in target ? ['context.read'] : [];
}

/*
 * What a canvas or a selection asks for the nodes on it, beside `context.read`: what each kind that renders reads, once.
 * A node of a kind that does not render is drawn as its frame and title alone, so it reads nothing and asks nothing.
 */
export function renderMemberPermissions(kinds: readonly string[]): readonly string[] {
    return [...new Set(kinds.flatMap((kind) => (kind === 'canvas' ? [] : (renderKindOf(kind)?.permissions ?? []))))];
}

/* Why a canvas of nodes of these kinds does not render to SVG, or null when every one is a vector. */
export function renderVectorProblem(kinds: readonly string[]): string | null {
    const other = kinds.find((kind) => !RENDER_VECTOR_KINDS.includes(kind));

    return other === undefined ? null : `A canvas renders to svg only while every node on it is a drawing, a diagram or a group, and this one holds a ${other}`;
}

/* What a node or a view of this kind asks beside `context.read`, or null for a kind that does not render. */
export function renderKindPermissions(kind: string): readonly string[] | null {
    return renderKindOf(kind)?.permissions ?? null;
}

/*
 * Why a render to `format` is unavailable for what it draws, or null when it renders: a format this Ruimte does not
 * know, or a node or a view by its kind, or null for a file, a component or HTML handed in directly. SVG is only for a
 * drawing or a diagram, which are vectors. A print asks for `pdf`, since the shell prints what it would put in one.
 */
export function renderUnavailable(kind: string | null, format: string): string | null {
    if (!isRenderFormat(format)) {
        return `This Ruimte cannot render to ${format}`;
    }

    if (kind === null) {
        return DIRECT_RENDER_FORMATS.includes(format) ? null : `Only a drawing or a diagram renders to ${format}`;
    }

    const renders = renderKindOf(kind);

    if (renders === null) {
        return `A ${kind} cannot be rendered`;
    }

    return renders.formats.includes(format) ? null : `A ${kind} cannot be rendered to ${format}`;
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

/* The words of a `locales/<language>.json`. Throws for text that is no JSON object. */
export function parseExtensionWords(text: string): ExtensionWords {
    const words: unknown = JSON.parse(text);

    if (typeof words !== 'object' || words === null || Array.isArray(words)) {
        throw new TypeError('it holds an object of words by key');
    }

    return words as ExtensionWords;
}

/* A key is a path of objects, and a part of it may have dots of its own, such as the name of a permission. */
function wordAt(words: ExtensionWords, key: string): string | undefined {
    const whole = Object.hasOwn(words, key) ? words[key] : undefined;

    if (typeof whole === 'string') {
        return whole;
    }

    for (let dot = key.indexOf('.'); dot !== -1; dot = key.indexOf('.', dot + 1)) {
        const under = words[key.slice(0, dot)];
        const found = typeof under === 'object' ? wordAt(under, key.slice(dot + 1)) : undefined;

        if (found !== undefined) {
            return found;
        }
    }

    return undefined;
}

/* What a person reads of a manifest before anything of the extension runs. */
interface ManifestText {
    description?: string | undefined;
    permissions?: Readonly<Record<string, string>> | undefined;
}

/* A manifest as a person reads it: the words of `locales/` under `manifest`, and what the manifest says itself without them. */
export function manifestInWords<Manifest extends ManifestText>(manifest: Manifest, words: ExtensionWords): Manifest {
    const { description, permissions } = manifest;

    return {
        ...manifest,
        ...(description === undefined ? {} : { description: wordAt(words, 'manifest.description') ?? description }),
        ...(permissions === undefined
            ? {}
            : {
                  permissions: Object.fromEntries(
                      Object.entries(permissions).map(([permission, reason]) => [permission, wordAt(words, `manifest.permissions.${permission}`) ?? reason])
                  )
              })
    };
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

/* Words of an extension: written out, or a key of its `locales/` with what fills it. */
export type ExtensionText = string | { readonly t: string; readonly values?: Readonly<Record<string, string | number>> };

/* Whether a value is a {@link ExtensionText}, for an argument that crossed untyped. */
export function isExtensionText(value: unknown): value is ExtensionText {
    return typeof value === 'string' || (typeof value === 'object' && value !== null && typeof (value as { t?: unknown }).t === 'string');
}

/* A text in one language. A key no `locales/` has is told to `onMissing`, and reads as itself. */
export function extensionText(words: ExtensionWords, language: string, text: ExtensionText, onMissing?: (key: string) => void): string {
    if (typeof text === 'string') {
        return text;
    }

    const said = extensionWord(words, language, text.t, text.values);

    // A word that is its own key is rare, and then the note costs an author one look.
    if (said === text.t) {
        onMissing?.(text.t);
    }

    return said;
}

/* A text a machine sent with its translations beside it, in this language, or as it is for a language it lacks. */
export function textInLanguage(text: string, translations: Readonly<Record<string, string>> | undefined, language: string): string {
    return translations !== undefined && Object.hasOwn(translations, language) ? (translations[language] ?? text) : text;
}

/* A field of the settings of an extension, as it wrote it and as a person reads it. */
interface FieldText<Text> {
    label: Text;
    description?: Text;
    options?: readonly { value: string; label: Text }[];
}

/* A time of day as a field of a setting keeps one, in 24 hours whatever the clock of the person shows. */
const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/;

export function isTimeOfDay(value: unknown): value is string {
    return typeof value === 'string' && TIME_OF_DAY.test(value);
}

/* Why the fields an extension gives a settings page do not hold together, or null: Ruimte would draw one it cannot keep a value of. */
export function settingFieldsProblem(fields: readonly { key: string; type: string; default: unknown; min?: number; max?: number }[]): string | null {
    for (const field of fields) {
        const { min = Number.NEGATIVE_INFINITY, max = Number.POSITIVE_INFINITY } = field;
        const holds: Readonly<Record<string, boolean>> = {
            boolean: typeof field.default === 'boolean',
            text: typeof field.default === 'string',
            select: typeof field.default === 'string',
            number: typeof field.default === 'number' && field.default >= min && field.default <= max,
            time: isTimeOfDay(field.default)
        };

        if (!Object.hasOwn(holds, field.type)) {
            return `the field ${field.key} is of no type a page draws; it is boolean, text, select, number or time`;
        }

        if (holds[field.type] !== true) {
            return `the default of the field ${field.key} is no ${field.type}${field.type === 'time' ? ' such as 17:30' : ' it takes'}`;
        }
    }

    return null;
}

interface GroupText<Text, Field> {
    title?: Text;
    description?: Text;
    fields: readonly Field[];
}

/* The groups of a settings page with every text as `say` gives it. */
export function settingGroupsSaid<Field extends FieldText<ExtensionText>>(
    groups: readonly GroupText<ExtensionText, Field>[],
    say: (text: ExtensionText) => string
): GroupText<string, Omit<Field, keyof FieldText<string>> & FieldText<string>>[] {
    return groups.map(({ title, description, fields }) => ({
        ...(title === undefined ? {} : { title: say(title) }),
        ...(description === undefined ? {} : { description: say(description) }),
        fields: fields.map((field) => ({
            ...field,
            label: say(field.label),
            ...(field.description === undefined ? {} : { description: say(field.description) }),
            ...(field.options === undefined ? {} : { options: field.options.map((option) => ({ ...option, label: say(option.label) })) })
        })) as (Omit<Field, keyof FieldText<string>> & FieldText<string>)[]
    }));
}
