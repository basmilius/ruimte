import { ChatItemSchema, EmptySchema, RuntimeModeSchema } from '@adecore/agent-contracts';
import { z } from 'zod';
import { EXTENSION_API_PATTERN, extensionApiOf } from './extension-api.ts';
import { EXTENSION_FIND_MAX_LIMIT, EXTENSION_TERMINAL_TEXT_MAX } from './extension-client.ts';
import { EXTENSION_MACHINE_EVENTS } from './extension-project-calls.ts';
import { TranslationsSchema } from './translations.ts';

export const ExtensionIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]*\.[a-z0-9][a-z0-9-]*$/);

/* Where a pack keeps its mark, the same for every extension, so a list needs no word from its code. */
export const EXTENSION_ICON_PATH = 'assets/icon.svg';

/* What a manifest names one thing it supplies by, such as a terminal profile. */
export const ExtensionProvidedIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);

export const ExtensionManifestSchema = z.object({
    id: ExtensionIdSchema,
    name: z.string().min(1).max(80),
    version: z.string().regex(/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/),
    // `"<major>.<minor>"` of the API it needs (`supportsExtensionApi`). A bare major parses, since `extension.list` sends one,
    // and is refused at install, link and load (`earlierApiPreviewRefusal`).
    api: z.union([z.number().int().positive(), z.string().regex(EXTENSION_API_PATTERN)]),
    description: z.string().max(280).optional(),
    publisher: z.string().max(80).optional(),
    category: z.string().max(40).optional(),
    // The ground of its mark, as #rrggbb.
    color: z
        .string()
        .regex(/^#[0-9a-fA-F]{6}$/)
        .optional(),
    // Starts `server/` with the machine, for an extension that follows events with no client open.
    autostart: z.boolean().optional(),
    // What it asks for, each with the reason a person reads before installing.
    permissions: z.record(z.string().min(1), z.string().min(1).max(200)).optional(),
    themes: z.array(z.string().min(1)).optional(),
    // When client/ loads, such as node:stamp or file:csv. Without it, with the app.
    activation: z.array(z.string().min(1)).optional(),
    // What it supplies, by kind and id, so Ruimte lists a provider before `server/` runs. Any kind is kept: `extensionProvidesProblems` says which this Ruimte takes.
    provides: z.record(z.string().min(1).max(40), z.array(ExtensionProvidedIdSchema).max(32)).optional(),
    // The proposed parts it uses, by name (`EXTENSION_PROPOSED_PARTS`).
    proposed: z.array(z.string().min(1).max(40)).max(32).optional()
});
export type ExtensionManifest = z.infer<typeof ExtensionManifestSchema>;

/* The picture of a theme, a file in its pack. */
const EXTENSION_THEME_THUMBNAIL = /^[^/.][^:]*\.(png|jpe?g|webp|svg)$/i;
export const MAX_THEME_THUMBNAIL_BYTES = 256 * 1024;

// A URL parser drops control characters ahead of an address, and tabs and line breaks anywhere in it.
function asParsed(target: string): string {
    // oxlint-disable-next-line no-control-regex -- a control character is what this drops.
    return target.replaceAll(/[\t\n\r]/g, '').replace(/^[\0-\x20]+/, '');
}

// A URL parser reads `https:host` as `https://host`.
function remote(target: string): boolean {
    return /^\s*(\/\/|[a-z][a-z0-9+.-]*:\/\/|(https?|wss?|ftp):)/i.test(asParsed(target));
}

function outsideThePack(target: string): boolean {
    const url = asParsed(target);

    return /^\s*([a-z][a-z0-9+.-]*:|\/|\.\.)/i.test(url) || url.includes('/../');
}

/*
 * The comments, strings and addresses of a stylesheet, in the order a browser reads them, so a `/*` in a string
 * opens no comment and a quote in a comment opens no string. In order: how a comment ends, then for a string the
 * `url(` ahead of it, its text and its closing quote, once for each kind of quote, then a bare address and its `)`.
 */
const CSS_TOKEN = /\/\*[\s\S]*?(\*\/|$)|(url\([ \t\n\r\f]*)?(?:"([^"\n\r\f]*)("?)|'([^'\n\r\f]*)('?))|url\(([^)]*)(\)?)/gi;

/*
 * A theme's stylesheet and token values read only from its own pack, so a theme never phones home. A
 * quoted string may name no other host, since `image-set()` and `src()` load one, and an escape is
 * refused whole, since `\75rl(` is `url(` to the browser. A comment, string or `url(` left open is refused
 * as well: a browser closes it at the end of the file and loads what it names.
 */
export function extensionThemeCssProblem(css: string): string | null {
    if (css.includes('\\')) {
        return 'escapes are not allowed';
    }

    if (/@import/i.test(css.replaceAll(CSS_TOKEN, (token) => (token.startsWith('/*') ? ' ' : token)))) {
        return '@import is not allowed';
    }

    for (const [token, commentEnd, urlOpening, double, doubleEnd, single, singleEnd, bare, bareEnd] of css.matchAll(CSS_TOKEN)) {
        if ((commentEnd ?? doubleEnd ?? singleEnd ?? bareEnd) === '') {
            return `${token.slice(0, 80)} is not closed`;
        }

        // A browser drops such an address, and may read what follows it otherwise than this does.
        if (bare !== undefined && /["'(]|\/\*/.test(bare)) {
            return `${token.slice(0, 80)} is not an address`;
        }

        const target = bare ?? double ?? single;

        if (target === undefined) {
            continue;
        }

        if ((bare !== undefined || urlOpening !== undefined) && outsideThePack(target)) {
            return `url(${target}) points outside the pack`;
        }

        if (remote(target)) {
            return `${target} points to another host`;
        }
    }

    return null;
}

/* A theme is data, read before any extension code runs. Tokens override the base of one side. */
export const ExtensionThemeSchema = z.object({
    name: z.string().min(1).max(80),
    side: z.enum(['light', 'dark']),
    // What the picker shows beside System, Light and Dark: a picture in the pack, 16:10.
    thumbnail: z.string().regex(EXTENSION_THEME_THUMBNAIL),
    tokens: z.record(
        z.string().regex(/^--[a-z0-9-]+$/),
        z
            .string()
            .regex(/^[^;{}]+$/)
            .superRefine((value, context) => {
                const problem = extensionThemeCssProblem(value);

                if (problem !== null) {
                    context.addIssue({ code: 'custom', message: problem });
                }
            })
    ),
    css: z.string().min(1).optional()
});
export type ExtensionTheme = z.infer<typeof ExtensionThemeSchema>;

/* A `.rex` is this object as gzipped JSON, with every file's bytes in base64. */
export const ExtensionPackSchema = z.object({
    files: z.record(z.string().min(1), z.string())
});
export type ExtensionPack = z.infer<typeof ExtensionPackSchema>;

// A pack is unpacked in memory whole, so one that inflates past this is refused before it can exhaust the process.
export const EXTENSION_PACK_MAX_UNPACKED_BYTES = 128 * 1024 * 1024;

/* A file in a pack stays inside its own folder, wherever it is unpacked. */
export function isSafePackPath(path: string): boolean {
    return !path.startsWith('/') && !path.includes('\\') && !path.split('/').some((part) => part === '' || part === '.' || part === '..');
}

/*
 * A path of a pack that names the same file as an earlier one on a file system that ignores case or
 * Unicode form, as macOS and Windows do by default, so unpacking it would write over what was checked;
 * null when every path is its own.
 */
export function clashingPackPath(paths: readonly string[]): string | null {
    const seen = new Set<string>();

    for (const path of paths) {
        const folded = path.normalize('NFC').toLowerCase();

        if (seen.has(folded)) {
            return path;
        }

        seen.add(folded);
    }

    return null;
}

export const ExtensionStatusSchema = z.enum(['idle', 'running', 'crashed', 'disabled']);
export type ExtensionStatus = z.infer<typeof ExtensionStatusSchema>;

/*
 * Where an extension came from, as the machine or the client that holds it knows, never as its manifest says: a pack a
 * person installed, a folder `ruimte extension dev` linked, a development extension of Ruimte's own repository, or one
 * that ships inside the client.
 */
export const EXTENSION_PROVENANCES = ['installed', 'dev-link', 'development', 'built-in'] as const;
export type ExtensionProvenance = (typeof EXTENSION_PROVENANCES)[number];

/* What a machine said of an extension, or undefined for nothing and for a value this Ruimte does not know. */
export function extensionProvenanceOf(value: string | undefined): ExtensionProvenance | undefined {
    return EXTENSION_PROVENANCES.find((provenance) => provenance === value);
}

export const ExtensionInfoSchema = z.object({
    // `api` crosses as its major alone, the whole number a client of before minors reads; `apiVersion` carries the rest.
    manifest: ExtensionManifestSchema,
    // The manifest's `api` with its minor, such as `1.3`. Absent from a machine of before minors, whose `api` is the version.
    apiVersion: z.string().regex(EXTENSION_API_PATTERN).optional(),
    hash: z.string().min(1),
    enabled: z.boolean(),
    hasServer: z.boolean(),
    hasClient: z.boolean().optional(),
    status: ExtensionStatusSchema,
    // Linked from a folder by `ruimte extension dev`, which is where a client on this machine reads it from.
    devFolder: z.string().optional(),
    revision: z.number().int().nonnegative().optional(),
    // One of `EXTENSION_PROVENANCES`, absent from a machine of before it. Open on the wire, so a value a later machine adds never fails the list.
    provenance: z.string().max(40).optional(),
    // Why its files could not be read. It does not run, and its manifest only names it by its id, so a person can remove it.
    error: z.string().optional(),
    // Why this machine does not run it though its files are fine, such as a proposed part in one a person installed.
    refused: z.string().optional()
});
export type ExtensionInfo = z.infer<typeof ExtensionInfoSchema>;

/* The manifest and `apiVersion` of an `ExtensionInfo` as a machine sends them, so a client of before minors still reads the list. */
export function wireManifest(manifest: ExtensionManifest): Pick<ExtensionInfo, 'manifest' | 'apiVersion'> {
    const version = extensionApiOf(manifest.api);

    return version === null ? { manifest } : { manifest: { ...manifest, api: version.major }, apiVersion: `${version.major}.${version.minor}` };
}

/* The manifest of an `ExtensionInfo` as its file says it, with the minor `wireManifest` carried apart. */
export function manifestOfInfo(info: Pick<ExtensionInfo, 'manifest' | 'apiVersion'>): ExtensionManifest {
    return info.apiVersion === undefined ? info.manifest : { ...info.manifest, api: info.apiVersion };
}

export const ExtensionListResultSchema = z.object({ extensions: z.array(ExtensionInfoSchema) });

export const ExtensionInstallPayloadSchema = z.object({ pack: z.string().min(1) });

export const ExtensionIdPayloadSchema = z.object({ id: ExtensionIdSchema });

export const ExtensionSetEnabledPayloadSchema = z.object({ id: ExtensionIdSchema, enabled: z.boolean() });

export const ExtensionCallPayloadSchema = z.object({
    id: ExtensionIdSchema,
    method: z.string().min(1).max(120),
    args: z.array(z.unknown()).max(16),
    // The project in front of the client. The machine tells `server/` of it only when that client has it open there.
    projectId: z.string().min(1).max(256).optional(),
    // The language a failure is worded in; English for a client that names none.
    language: z.string().min(2).max(35).optional()
});

export const ExtensionCallResultSchema = z.object({ result: z.unknown() });

/* What a client keeps of an extension on the machine, where its `server/` reads the same keys. */
// Longer than the 256 characters an extension names, since the machine puts the scope of a project in front of them.
const StorageKeySchema = z.string().min(1).max(512);
export const ExtensionStorageGetPayloadSchema = z.object({ id: ExtensionIdSchema, key: StorageKeySchema });
// A key never written or deleted has no value, which JSON sends as no field at all.
export const ExtensionStorageGetResultSchema = z.object({ value: z.unknown().optional() });
export const ExtensionStorageSetPayloadSchema = z.object({ id: ExtensionIdSchema, key: StorageKeySchema, value: z.unknown().optional() });
/* Every key it keeps on the machine, whatever its scope; a client reads those of one with `extensionKeysIn`. */
export const ExtensionStorageKeysResultSchema = z.object({ keys: z.array(z.string()) });

/* A key a client, another window or the extension's `server/` wrote, to every client, so a surface that reads it never keeps an older value. */
export const ExtensionStorageChangedEventSchema = z.object({ id: ExtensionIdSchema, key: StorageKeySchema, value: z.unknown().optional() });

/*
 * What an extension's `server/` tells the person, to every client of the machine. `name` is the extension's own from its
 * manifest, which a client shows beside the title, so a notification never passes for one of Ruimte.
 */
export const ExtensionNotificationEventSchema = z.object({
    id: ExtensionIdSchema,
    name: z.string(),
    projectId: z.string().min(1),
    // Without a view it opens a panel of the extension, or with neither only the project.
    viewId: z.string().min(1).optional(),
    // Absent for one that opens the view itself.
    nodeId: z.string().min(1).optional(),
    // The id the extension gave `definePanel`.
    panel: z.string().min(1).max(200).optional(),
    title: z.string(),
    body: z.string(),
    titles: TranslationsSchema.optional(),
    bodies: TranslationsSchema.optional()
});
export type ExtensionNotificationEvent = z.infer<typeof ExtensionNotificationEventSchema>;

// The extension a client asks for, whose permission the machine checks as the client does. A client of 0.32.0-beta.13 names none.
const AskingExtensionSchema = ExtensionIdSchema.optional();

/* A prompt whose answer comes in pieces, as `extension.agentChunk` for this client's own run id. It answers once the run is over. */
export const ExtensionAgentStreamPayloadSchema = z.object({
    id: AskingExtensionSchema,
    runId: z.string().min(1).max(64),
    prompt: z.string().min(1),
    provider: z.string().optional(),
    projectId: z.string().min(1)
});
export const ExtensionAgentStopPayloadSchema = z.object({ runId: z.string().min(1).max(64) });
export const ExtensionAgentChunkEventSchema = z.object({ runId: z.string(), text: z.string() });

/* A chat a person sees: on the canvas it names, or a view of its own in the sidebar without one. */
export const ExtensionAgentStartPayloadSchema = z.object({
    id: ExtensionIdSchema,
    projectId: z.string().min(1),
    viewId: z.string().min(1).optional(),
    beside: z.string().min(1).optional(),
    provider: z.string().optional(),
    title: z.string().max(200).optional(),
    prompt: z.string().optional(),
    // The mode the chat starts in; without one the mode the person picked for new chats. A person changes it from there.
    mode: RuntimeModeSchema.optional(),
    // The folder of another project on the machine to start the chat in, instead of `projectId`.
    folder: z.string().min(1).optional(),
    // A chat the extension draws itself: kept in the project as a chat view the sidebar leaves out (`drawnBy`).
    hidden: z.boolean().optional(),
    // As the CLI of the chat names them; one it does not know is refused.
    model: z.string().min(1).optional(),
    effort: z.string().min(1).optional(),
    // The worktree the chat works in, on a new branch without one named. It asks for `worktrees.write` as well.
    worktree: z.object({ branch: z.string().min(1).optional(), base: z.string().min(1).optional(), repository: z.string().min(1).optional() }).optional()
});
export const ExtensionAgentStartResultSchema = z.object({
    nodeId: z.string(),
    // Absent for a start without one. `repository` is left out for a worktree of every repository of the project.
    worktree: z.object({ branch: z.string(), repository: z.string().optional(), absolutePath: z.string(), created: z.boolean() }).nullable().optional()
});

/* An action of the machine, by name, within what `EXTENSION_ACTIONS` lets an extension ask for. */
export const ExtensionActionPayloadSchema = z.object({ id: ExtensionIdSchema, projectId: z.string().min(1), action: z.string().min(1), input: z.unknown() });
export const ExtensionActionResultSchema = z.object({ output: z.unknown() });

/* What a client without a shell of its own loads, from the machine. */
export const ExtensionClientFilesResultSchema = z.object({ hash: z.string(), files: z.record(z.string(), z.string()) });

/* One read-only statement, as an agent may run it. */
export const ExtensionDatabaseQueryPayloadSchema = z.object({
    id: AskingExtensionSchema,
    projectId: z.string().min(1),
    connection: z.string().min(1),
    sql: z.string().min(1)
});
/*
 * A cell as the database gave it; a large number, a decimal or a date is the text the server writes for it, and a long
 * text arrives cut off. The wire leaves a cell open, so a kind of cell a newer machine sends never fails the whole reply.
 */
export type ExtensionDatabaseValue =
    | string
    | number
    | boolean
    | null
    // `length` only for bytes whose hex is cut off.
    | { kind: 'binary'; hex: string; length?: number }
    | { kind: 'longText'; preview: string; length: number };
export const ExtensionDatabaseQueryResultSchema = z.object({ columns: z.array(z.string()), rows: z.array(z.array(z.unknown())), hasMore: z.boolean() });

/* One line for the terminal of `ruimte extension dev`. */
export const ExtensionLogPayloadSchema = z.object({ id: ExtensionIdSchema, text: z.string().max(16_000) });

export const ExtensionMessageEventSchema = z.object({
    id: ExtensionIdSchema,
    name: z.string().min(1).max(120),
    // `emit(name)` without a payload sends none over JSON.
    payload: z.unknown().optional()
});

export const ExtensionContextReadPayloadSchema = z.object({
    id: AskingExtensionSchema,
    projectId: z.string().min(1),
    nodeIds: z.array(z.string().min(1)).max(100).optional(),
    viewId: z.string().min(1).optional(),
    // Only nodes of this kind, checked before anything is read: `terminals.read` must never read a chat.
    kind: z.string().min(1).optional()
});

export const ExtensionContextReadResultSchema = z.object({
    sources: z.array(z.object({ id: z.string(), kind: z.string(), title: z.string(), text: z.string() }))
});

/* A chat as `chats.read` in `server/` reads it, also one in a view of its own. */
export const ExtensionChatReadPayloadSchema = z.object({
    id: AskingExtensionSchema,
    chatId: z.string().min(1),
    // Only what changed after this seq of the chat, when the machine still knows what that is.
    since: z.number().int().nonnegative().optional()
});

export const ExtensionChatReadResultSchema = z.object({
    text: z.string(),
    // The newest seq of the chat the answer holds, and whether it is the whole thread; a machine from before reads it whole.
    seq: z.number().int().nonnegative().optional(),
    whole: z.boolean().optional()
});

/* The most items of a thread a tail of `extension.chatDocument` asks, more than any chat node on a canvas shows. */
export const EXTENSION_CHAT_DOCUMENT_MAX_TAIL = 2000;

/*
 * A chat for an export, which the client draws as the thread draws it: its plans as markdown task lists, and the items
 * of its own thread, a subagent's work left out, with only what a row of the thread shows of each (no tool output).
 * `tail` asks the last items alone and no plans, what a chat node on a canvas shows.
 */
export const ExtensionChatDocumentPayloadSchema = z.object({
    chatId: z.string().min(1),
    tail: z.number().int().min(1).max(EXTENSION_CHAT_DOCUMENT_MAX_TAIL).optional()
});

export const ExtensionChatDocumentResultSchema = z.object({ plans: z.array(z.string()), items: z.array(ChatItemSchema) });

export const ExtensionAgentRunPayloadSchema = z.object({
    id: AskingExtensionSchema,
    prompt: z.string().min(1),
    projectId: z.string().min(1),
    provider: z.string().min(1).optional(),
    // Set when the extension may let go of the answer, so `extension.agentStop` with it stops the CLI.
    runId: z.string().min(1).max(64).optional()
});

export const ExtensionAgentRunResultSchema = z.object({ text: z.string() });

/* A terminal profile an extension of this machine supplies, as the menu of a new terminal lists it. */
export const ExtensionTerminalProfileSchema = z.object({
    extension: ExtensionIdSchema,
    id: ExtensionProvidedIdSchema,
    // What its `server/` called it, or the extension's name while that has not run yet.
    title: z.string().min(1).max(80),
    titles: TranslationsSchema.optional(),
    // A Lucide name.
    icon: z.string().max(60).optional()
});
export type ExtensionTerminalProfile = z.infer<typeof ExtensionTerminalProfileSchema>;

export const ExtensionTerminalProfilesPayloadSchema = z.object({ projectId: z.string().min(1) });
export const ExtensionTerminalProfilesResultSchema = z.object({ profiles: z.array(ExtensionTerminalProfileSchema) });

/* A way an extension of this machine tells a person outside Ruimte, as Settings lists it. Off until a person turns it on. */
export const ExtensionNotificationChannelSchema = z.object({
    extension: ExtensionIdSchema,
    id: ExtensionProvidedIdSchema,
    // What its `server/` called it, or the extension's name while that has not run yet.
    title: z.string().min(1).max(80),
    titles: TranslationsSchema.optional(),
    on: z.boolean()
});
export type ExtensionNotificationChannel = z.infer<typeof ExtensionNotificationChannelSchema>;

/* A thing an extension's `server/` offers after `#` in a chat, under the reference that lists it. */
export const ExtensionComposerReferenceSchema = z.object({
    extension: ExtensionIdSchema,
    reference: ExtensionProvidedIdSchema,
    // What the reference is called, such as the name of the service its things come from.
    title: z.string().min(1).max(80),
    titles: TranslationsSchema.optional(),
    id: z.string().min(1).max(200),
    name: z.string().min(1).max(200)
});
export type ExtensionComposerReference = z.infer<typeof ExtensionComposerReferenceSchema>;

/* A command an extension's `server/` offers after `/` in a chat. */
export const ExtensionComposerCommandSchema = z.object({
    extension: ExtensionIdSchema,
    name: ExtensionProvidedIdSchema,
    description: z.string().max(200),
    descriptions: TranslationsSchema.optional()
});
export type ExtensionComposerCommand = z.infer<typeof ExtensionComposerCommandSchema>;

export const ExtensionComposerItemsPayloadSchema = z.object({ projectId: z.string().min(1) });
export const ExtensionComposerItemsResultSchema = z.object({
    references: z.array(ExtensionComposerReferenceSchema),
    commands: z.array(ExtensionComposerCommandSchema)
});
export const ExtensionReferenceReadPayloadSchema = z.object({
    projectId: z.string().min(1),
    extension: ExtensionIdSchema,
    reference: ExtensionProvidedIdSchema,
    id: z.string().min(1).max(200),
    name: z.string().min(1).max(200)
});
export const ExtensionCommandExpandPayloadSchema = z.object({
    projectId: z.string().min(1),
    extension: ExtensionIdSchema,
    name: ExtensionProvidedIdSchema,
    args: z.string().max(10_000)
});
// The text that goes in the prompt, which the person still sends.
export const ExtensionComposerTextResultSchema = z.object({ text: z.string() });

export const ExtensionNotificationChannelsResultSchema = z.object({ channels: z.array(ExtensionNotificationChannelSchema) });
export const ExtensionNotificationChannelSetPayloadSchema = z.object({
    extension: ExtensionIdSchema,
    channel: ExtensionProvidedIdSchema,
    on: z.boolean()
});

/*
 * A terminal the machine makes and starts: beside `beside` or at `at` on the canvas `viewId`, or a view of its own
 * without one. With `picked` a person chose the profile from a menu, so no extension opened the terminal.
 */
export const ExtensionTerminalOpenPayloadSchema = z.object({
    id: ExtensionIdSchema,
    projectId: z.string().min(1),
    profile: ExtensionProvidedIdSchema.optional(),
    picked: z.boolean().optional(),
    title: z.string().min(1).max(200).optional(),
    cwd: z.string().min(1).optional(),
    // What its shell runs, after which the terminal ends; never written in the project.
    command: z.string().min(1).max(EXTENSION_TERMINAL_TEXT_MAX).optional(),
    viewId: z.string().min(1).optional(),
    beside: z.string().min(1).optional(),
    at: z.object({ x: z.number(), y: z.number() }).optional()
});
export const ExtensionTerminalOpenResultSchema = z.object({ nodeId: z.string() });

/*
 * A text file of the project an extension reads, with the version a write may name. The machine holds it to the
 * extension's permission and to the project folder, past every symlink. Bytes go over `fs.readBytes`, in pieces.
 */
export const ExtensionFileReadPayloadSchema = z.object({
    id: ExtensionIdSchema,
    projectId: z.string().min(1),
    path: z.string().min(1)
});
export const ExtensionFileReadResultSchema = z.object({ text: z.string(), version: z.string().min(1) });
export type ExtensionFileReadResult = z.infer<typeof ExtensionFileReadResultSchema>;

/*
 * A text file of the project an extension writes, made with its folders when it is not there. With `version`, refused as
 * `conflict` once the file is no longer the one that read answered. `.git`, `.ruimte` and the machine's own state stay
 * closed. Bytes go over `fs.writeBytesStart`.
 */
export const ExtensionFileWritePayloadSchema = z.object({
    id: ExtensionIdSchema,
    projectId: z.string().min(1),
    path: z.string().min(1),
    text: z.string(),
    version: z.string().min(1).optional()
});
export const ExtensionFileWriteResultSchema = z.object({ version: z.string().min(1) });

/* The files under a folder of the project whose path matches a glob or ends in an extension, relative to the project folder. */
export const ExtensionFileFindPayloadSchema = z.object({
    id: ExtensionIdSchema,
    projectId: z.string().min(1),
    folder: z.string().min(1).optional(),
    globs: z.array(z.string().min(1).max(512)).max(50).optional(),
    extensions: z.array(z.string().min(1).max(64)).max(50).optional(),
    limit: z.number().int().positive().max(EXTENSION_FIND_MAX_LIMIT).optional()
});
export type ExtensionFileFindOptions = Omit<z.infer<typeof ExtensionFileFindPayloadSchema>, 'id' | 'projectId'>;
export const ExtensionFileFindResultSchema = z.object({ paths: z.array(z.string()), truncated: z.boolean() });
export type ExtensionFileFindResult = z.infer<typeof ExtensionFileFindResultSchema>;

/*
 * A path of the project a client is about to open, follow or place on the canvas: the machine judges where it really
 * leads as it judges a read, inside the project folder and outside `.git` and `.ruimte`, and answers what is there.
 */
export const ExtensionFilePathPayloadSchema = z.object({
    id: ExtensionIdSchema,
    projectId: z.string().min(1),
    path: z.string().min(1)
});
export const ExtensionFileCheckResultSchema = z.object({ kind: z.enum(['file', 'directory', 'missing']) });

/*
 * A file whose diff a client is about to open, which the machine judges as `git.diff` without reading it. Answers the root of its
 * checkout as the project folder spells it, and the file from there.
 */
export const ExtensionDiffCheckPayloadSchema = ExtensionFilePathPayloadSchema.extend({
    repository: z.string().min(1).optional(),
    staged: z.boolean().optional()
});
export const ExtensionDiffCheckResultSchema = z.object({ root: z.string().min(1), path: z.string().min(1), conflicted: z.boolean() });

/* The text a file viewer of an extension shows, read as `extension.fileRead` reads text, with no permission: a person opened the file. */
export const ExtensionFileViewResultSchema = z.object({ text: z.string(), version: z.string().min(1) });

/*
 * A call of `ProjectApi` by its path, such as `canvas.nodes`, that the window does not answer itself: the machine holds it to the
 * extension's permission and runs the same handler `server/` reaches. Bytes in the arguments and the answer cross as `{ $bytes }`.
 * With `runId`, `extension.agentStop` stops it.
 */
export const ExtensionProjectCallPayloadSchema = z.object({
    id: ExtensionIdSchema,
    projectId: z.string().min(1),
    call: z.string().min(1).max(120),
    args: z.array(z.unknown()).max(16),
    runId: z.string().min(1).max(64).optional()
});
export const ExtensionProjectCallResultSchema = z.object({ value: z.unknown().optional() });

/*
 * Follows an event of `ProjectEvents` in one project for one extension of this client, until `extension.unwatch` or the socket
 * goes. Only the events a client cannot see itself.
 */
export const ExtensionWatchPayloadSchema = z.object({ id: ExtensionIdSchema, projectId: z.string().min(1), event: z.enum(EXTENSION_MACHINE_EVENTS) });
export type ExtensionWatchPayload = z.infer<typeof ExtensionWatchPayloadSchema>;

export const ExtensionProjectEventEventSchema = z.object({
    id: ExtensionIdSchema,
    projectId: z.string().min(1),
    name: z.string().min(1).max(120),
    payload: z.record(z.string(), z.unknown())
});

export const EXTENSION_REQUEST_SCHEMAS = {
    'extension.contextRead': { payload: ExtensionContextReadPayloadSchema, result: ExtensionContextReadResultSchema },
    'extension.chatRead': { payload: ExtensionChatReadPayloadSchema, result: ExtensionChatReadResultSchema },
    'extension.chatDocument': { payload: ExtensionChatDocumentPayloadSchema, result: ExtensionChatDocumentResultSchema },
    'extension.agentRun': { payload: ExtensionAgentRunPayloadSchema, result: ExtensionAgentRunResultSchema },
    'extension.list': { payload: EmptySchema, result: ExtensionListResultSchema },
    'extension.install': { payload: ExtensionInstallPayloadSchema, result: ExtensionInfoSchema },
    'extension.remove': { payload: ExtensionIdPayloadSchema, result: EmptySchema },
    'extension.setEnabled': { payload: ExtensionSetEnabledPayloadSchema, result: EmptySchema },
    'extension.storageGet': { payload: ExtensionStorageGetPayloadSchema, result: ExtensionStorageGetResultSchema },
    'extension.storageSet': { payload: ExtensionStorageSetPayloadSchema, result: EmptySchema },
    'extension.storageKeys': { payload: ExtensionIdPayloadSchema, result: ExtensionStorageKeysResultSchema },
    'extension.agentStream': { payload: ExtensionAgentStreamPayloadSchema, result: EmptySchema },
    'extension.agentStart': { payload: ExtensionAgentStartPayloadSchema, result: ExtensionAgentStartResultSchema },
    'extension.agentStop': { payload: ExtensionAgentStopPayloadSchema, result: EmptySchema },
    'extension.databaseQuery': { payload: ExtensionDatabaseQueryPayloadSchema, result: ExtensionDatabaseQueryResultSchema },
    'extension.action': { payload: ExtensionActionPayloadSchema, result: ExtensionActionResultSchema },
    'extension.clientFiles': { payload: ExtensionIdPayloadSchema, result: ExtensionClientFilesResultSchema },
    'extension.log': { payload: ExtensionLogPayloadSchema, result: EmptySchema },
    'extension.call': { payload: ExtensionCallPayloadSchema, result: ExtensionCallResultSchema },
    'extension.terminalProfiles': { payload: ExtensionTerminalProfilesPayloadSchema, result: ExtensionTerminalProfilesResultSchema },
    'extension.terminalOpen': { payload: ExtensionTerminalOpenPayloadSchema, result: ExtensionTerminalOpenResultSchema },
    'extension.notificationChannels': { payload: EmptySchema, result: ExtensionNotificationChannelsResultSchema },
    'extension.notificationChannelSet': { payload: ExtensionNotificationChannelSetPayloadSchema, result: EmptySchema },
    'extension.composerItems': { payload: ExtensionComposerItemsPayloadSchema, result: ExtensionComposerItemsResultSchema },
    'extension.referenceRead': { payload: ExtensionReferenceReadPayloadSchema, result: ExtensionComposerTextResultSchema },
    'extension.commandExpand': { payload: ExtensionCommandExpandPayloadSchema, result: ExtensionComposerTextResultSchema },
    'extension.fileRead': { payload: ExtensionFileReadPayloadSchema, result: ExtensionFileReadResultSchema },
    'extension.fileWrite': { payload: ExtensionFileWritePayloadSchema, result: ExtensionFileWriteResultSchema },
    'extension.fileFind': { payload: ExtensionFileFindPayloadSchema, result: ExtensionFileFindResultSchema },
    'extension.fileCheck': { payload: ExtensionFilePathPayloadSchema, result: ExtensionFileCheckResultSchema },
    'extension.diffCheck': { payload: ExtensionDiffCheckPayloadSchema, result: ExtensionDiffCheckResultSchema },
    'extension.fileView': { payload: ExtensionFilePathPayloadSchema, result: ExtensionFileViewResultSchema },
    'extension.projectCall': { payload: ExtensionProjectCallPayloadSchema, result: ExtensionProjectCallResultSchema },
    'extension.watch': { payload: ExtensionWatchPayloadSchema, result: EmptySchema },
    'extension.unwatch': { payload: ExtensionWatchPayloadSchema, result: EmptySchema }
} as const;

export const EXTENSION_EVENT_SCHEMAS = {
    'extension.changed': EmptySchema,
    'extension.message': ExtensionMessageEventSchema,
    'extension.agentChunk': ExtensionAgentChunkEventSchema,
    'extension.notification': ExtensionNotificationEventSchema,
    'extension.storageChanged': ExtensionStorageChangedEventSchema,
    'extension.projectEvent': ExtensionProjectEventEventSchema
} as const;
