import { AgentKindSchema, RuntimeModeSchema } from '@adecore/agent-contracts';
import { z } from 'zod';
import { ARTIFACT_LIMITS, ArtifactKeySchema, ArtifactRequestIdSchema, KnownArtifactKindSchema } from './artifact.ts';
import { DeviceAppearanceSchema, DevicePermissionDecisionSchema, DevicePermissionSchema, DeviceStatusBarSchema, DeviceTextSizeSchema } from './device.ts';
import { ROUTINE_LIMITS, RoutinePerRunSchema, RoutineScheduleSchema } from './routine.ts';

/*
 * What an extension gives each action of the machine it may call, and what it reads back: the `MachineActions` of
 * `@ruimte/extension`. Smaller than the actions themselves, so a change to one moves the API only when it should.
 */
// A node, chat, launch, routine or artifact, named by its id as everywhere in the API.
const RefSchema = z.object({ id: z.string().min(1) });
// Where a ref replaced a bare id: a client of 0.32.0-beta.13 still sends the id, and every client sends it to a machine (`extensionActionInputToWire`).
const IdOrRefSchema = z.union([
    z
        .string()
        .trim()
        .min(1)
        .transform((id) => ({ id })),
    RefSchema
]);
const nodeInput = z.strictObject({ node: RefSchema });
const launchInput = z.strictObject({ launch: IdOrRefSchema });
const launchFieldName = z.string().trim().min(1).max(200);
// What an extension gives a launch it adds or changes. Which file it lives in stays a person's, and so does a variable that holds a secret.
const launchRunInput = {
    command: z.string().trim().min(1).optional(),
    cwd: z.string().trim().min(1).optional(),
    url: z.string().trim().min(1).optional(),
    env: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/), z.string().nullable()).optional(),
    members: z.array(IdOrRefSchema).min(1).optional()
};
const routineInput = z.strictObject({ routine: IdOrRefSchema });
const routineTitle = z.string().trim().min(1).max(ROUTINE_LIMITS.title);
// What an extension gives a routine it adds or changes. Which file it lives in stays a person's.
const routineRunInput = {
    prompt: z.string().trim().min(1).max(ROUTINE_LIMITS.prompt).optional(),
    provider: AgentKindSchema.optional(),
    model: z.string().trim().min(1).optional(),
    mode: RuntimeModeSchema.optional(),
    perRun: RoutinePerRunSchema.optional(),
    command: z.string().trim().min(1).max(ROUTINE_LIMITS.prompt).optional(),
    cwd: z.string().trim().min(1).optional(),
    launch: IdOrRefSchema.optional(),
    key: ArtifactKeySchema.optional()
};
const deviceApp = z.string().trim().min(1).max(256);
const devicePoint = z.object({ x: z.number().min(0), y: z.number().min(0) });
const projectPath = z.string().min(1).max(4096);
const databaseInput = z.strictObject({ connection: RefSchema, schema: z.string().min(1).optional() });
const languageInput = z.strictObject({ path: projectPath });
const languagePlace = { at: z.object({ line: z.number().int().min(1), column: z.number().int().min(1) }) };
const publishedName = z.string().min(1).max(ARTIFACT_LIMITS.fileNameLength);
// A file an extension publishes goes in the call itself: it has no upload route of its own.
const PublishedTextSchema = z.strictObject({ name: publishedName, text: z.string() });
const PublishedBytesSchema = z.strictObject({ name: publishedName, base64: z.base64() });

// Strict, so a misspelled option is told rather than dropped. A ref, a worktree and a place in a file or on a screen are not: an answer that holds
// more goes in as it is, and every key of theirs is one they need.
// What one publish of an extension holds, every file together: as much as one frame carries.
export const EXTENSION_PUBLISH_MAX_BYTES = 2 * 1024 * 1024;

export const EXTENSION_ACTION_INPUTS = {
    'launch.list': z.strictObject({}),
    'launch.read': launchInput.extend({ tail: z.number().int().min(1).optional() }),
    'launch.start': launchInput,
    'launch.restart': launchInput,
    'launch.stop': launchInput,
    'launch.create': z.strictObject({ name: launchFieldName, kind: z.enum(['service', 'task', 'group']), ...launchRunInput }),
    'launch.edit': launchInput.extend({ name: launchFieldName.optional(), ...launchRunInput }),
    'routine.list': z.strictObject({}),
    'routine.run': routineInput,
    'routine.pause': routineInput,
    'routine.resume': routineInput,
    'routine.create': z.strictObject({
        title: routineTitle,
        schedule: RoutineScheduleSchema,
        kind: z.enum(['agent', 'command', 'launch']),
        ...routineRunInput
    }),
    'routine.edit': routineInput.extend({ title: routineTitle.optional(), schedule: RoutineScheduleSchema.optional(), ...routineRunInput }),
    'artifact.list': z.strictObject({}),
    'artifact.read': z.strictObject({ artifact: IdOrRefSchema, version: IdOrRefSchema.optional(), file: z.number().int().nonnegative().optional() }),
    'artifact.publish': z.strictObject({
        files: z
            .array(z.union([PublishedTextSchema, PublishedBytesSchema]))
            .min(1)
            .max(ARTIFACT_LIMITS.filesPerVersion),
        title: z.string().trim().min(1).max(ARTIFACT_LIMITS.titleLength).optional(),
        kind: KnownArtifactKindSchema.optional(),
        key: ArtifactKeySchema.optional(),
        requestId: ArtifactRequestIdSchema.optional()
    }),
    'browser.inspect': nodeInput,
    'browser.navigate': nodeInput.extend({ url: z.string().min(1) }),
    'browser.back': nodeInput,
    'browser.forward': nodeInput,
    'browser.reload': nodeInput.extend({ hard: z.boolean().optional() }),
    'browser.stop': nodeInput,
    'browser.screenshot': nodeInput,
    'device.list': z.strictObject({}),
    'device.inspect': nodeInput,
    'device.screenshot': nodeInput,
    'device.tap': nodeInput.extend({ x: z.number().min(0), y: z.number().min(0) }),
    'device.launch': nodeInput.extend({ app: deviceApp }),
    'device.swipe': nodeInput.extend({ from: devicePoint, to: devicePoint, ms: z.number().int().min(50).max(5000).optional() }),
    'device.button': nodeInput.extend({ button: z.string().min(1) }),
    'device.type': nodeInput.extend({ text: z.string().min(1).max(2000) }),
    'device.set': nodeInput.extend({
        settings: z
            .strictObject({
                appearance: DeviceAppearanceSchema.optional(),
                textSize: DeviceTextSizeSchema.optional(),
                statusBar: DeviceStatusBarSchema.optional(),
                battery: z.strictObject({ level: z.number().int().min(0).max(100), charging: z.boolean().optional() }).optional(),
                location: z
                    .strictObject({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180) })
                    .nullable()
                    .optional()
            })
            .refine((settings) => Object.values(settings).some((value) => value !== undefined), 'it needs at least one setting to change')
    }),
    'device.open': nodeInput.extend({ url: z.string().trim().min(1).max(2048) }),
    'device.permission': nodeInput.extend({
        app: deviceApp,
        decision: DevicePermissionDecisionSchema,
        permission: DevicePermissionSchema.optional()
    }),
    'device.push': nodeInput.extend({ app: deviceApp, text: z.string().min(1).max(16_384) }),
    'device.biometric': nodeInput.extend({
        event: z.enum(['enroll', 'unenroll', 'match', 'nomatch']),
        sensor: z.enum(['face', 'finger']).optional()
    }),
    // Text is not optional as it is for an agent: a read would hand over what a person copied.
    'device.clipboard': nodeInput.extend({ text: z.string().max(1_048_576) }),
    'device.record': nodeInput.extend({ seconds: z.number().int().min(1).max(60) }),
    'device.install': nodeInput.extend({ path: projectPath }),
    'device.media': nodeInput.extend({ paths: z.array(projectPath).min(1).max(20) }),
    'device.terminate': nodeInput.extend({ app: deviceApp }),
    'device.start': nodeInput,
    'database.tables': databaseInput,
    'database.describe': databaseInput.extend({ table: z.string().min(1) }),
    'language.diagnostics': languageInput,
    'language.hover': languageInput.extend(languagePlace),
    'language.definition': languageInput.extend(languagePlace),
    'language.references': languageInput.extend(languagePlace),
    'language.symbols': languageInput,
    'language.problems': z.strictObject({}),
    'chat.inspect': z.strictObject({ chat: IdOrRefSchema }),
    'worktree.list': z.strictObject({}),
    'worktree.diff': z.object({ branch: z.string().trim().min(1), repository: z.string().min(1).nullish() })
} as const;

export type ExtensionActionName = keyof typeof EXTENSION_ACTION_INPUTS;
export type ExtensionActionInput<Name extends ExtensionActionName> = z.infer<(typeof EXTENSION_ACTION_INPUTS)[Name]>;

export function isExtensionActionName(name: string): name is ExtensionActionName {
    return Object.hasOwn(EXTENSION_ACTION_INPUTS, name);
}

/* The input of an action as the machine takes it, or why it takes another: the extension's mistake, which it hears as a throw. */
export function parseExtensionActionInput<Name extends ExtensionActionName>(
    name: Name,
    input: unknown
): { ok: true; input: ExtensionActionInput<Name> } | { ok: false; message: string } {
    const parsed = EXTENSION_ACTION_INPUTS[name].safeParse(input ?? {});

    if (!parsed.success) {
        return { ok: false, message: `${name} takes another input: ${parsed.error.issues[0]?.message ?? 'invalid'}` };
    }

    return { ok: true, input: parsed.data as ExtensionActionInput<Name> };
}

interface NodeRef {
    id: string;
}

interface ExtensionLaunchSummary {
    id: string;
    name: string;
    kind: 'service' | 'task' | 'group';
    state: 'starting' | 'running' | 'stopping' | 'exited' | null;
    exitCode: number | null;
    approved: boolean;
    port: number | null;
    url: string | null;
    members: string[];
    source: string | null;
}

interface ExtensionRoutineSummary {
    id: string;
    title: string;
    kind: 'agent' | 'command' | 'launch';
    approved: boolean;
    paused: boolean;
    next: number | null;
    lastRun: { state: 'skipped' | 'starting' | 'running' | 'needsYou' | 'limit' | 'done' | 'failed'; at: number } | null;
}

export interface ExtensionArtifactFile {
    name: string;
    mime: string;
    size: number;
}

export interface ExtensionArtifactInfo {
    id: string;
    title: string;
    kind: string;
    key: string | null;
    createdAt: number;
}

export interface ExtensionArtifactSummary extends ExtensionArtifactInfo {
    latest: { id: string; number: number; createdAt: number; files: ExtensionArtifactFile[] };
    versions: number;
}

export interface ExtensionBrowserState {
    node: NodeRef;
    open: boolean;
    page: { url: string; title: string; loading: boolean; canGoBack: boolean; canGoForward: boolean } | null;
    error: string | null;
}

export interface ExtensionDeviceInfo {
    name: string;
    platform: 'ios' | 'android';
    kind: 'simulator' | 'physical';
    runtime: string;
}

export interface ExtensionDeviceState {
    node: NodeRef;
    device: ExtensionDeviceInfo;
    present: boolean;
    state: 'booted' | 'shutdown' | 'transitioning' | null;
    screen: { width: number; height: number } | null;
    buttons: string[];
    can: { shot: boolean; input: boolean; type: boolean; launch: boolean };
}

/* What a chat runs on and whether something waits in it, without a word of what waits: answering stays the person's. */
export interface ExtensionChatState {
    id: string;
    title: string;
    provider: string;
    model: string;
    mode: string;
    working: boolean;
    queued: number;
    waitsOn: 'approval' | 'question' | null;
    subagents: number;
    background: number;
}

export interface ExtensionWorktreeInfo {
    branch: string;
    repository: string;
    absolutePath: string | null;
    nodes: NodeRef[];
    from: string | null;
    changed: number;
    untracked: number;
    ahead: number;
}

export interface ExtensionDatabaseTables {
    schemas: string[];
    tables: { schema: string; name: string; kind: string; rowEstimate: number | null }[];
}

export interface ExtensionDatabaseTable {
    schema: string;
    name: string;
    kind: string;
    columns: { name: string; type: string; nullable: boolean; defaultValue: string | null; autoIncrement: boolean; generated: boolean }[];
    primaryKey: string[];
    indexes: { name: string; columns: string[]; unique: boolean; primary: boolean }[];
    foreignKeys: {
        name: string | null;
        columns: string[];
        references: { schema: string; table: string; columns: string[] };
        onUpdate: string | null;
        onDelete: string | null;
    }[];
}

export interface ExtensionLanguageServer {
    kind: string;
    state: string;
    message: string | null;
}

interface LanguageRange {
    line: number;
    column: number;
    endLine: number;
    endColumn: number;
}

export interface ExtensionLanguageLocation extends LanguageRange {
    path: string;
}

/* `outside` counts the places outside the project folder, which are named nowhere. */
export interface ExtensionLanguageLocations {
    servers: ExtensionLanguageServer[];
    locations: ExtensionLanguageLocation[];
    outside: number;
}

export interface ExtensionFoundProblem extends ExtensionLanguageLocation {
    severity: 'error' | 'warning' | 'information' | 'hint';
    server: string;
    source: string | null;
    code: string | null;
    message: string;
}

export interface ExtensionLanguageSymbol extends LanguageRange {
    name: string;
    kind: string;
    detail: string | null;
    depth: number;
}

interface ExtensionActionOutputs {
    'worktree.list': { worktrees: ExtensionWorktreeInfo[]; truncated: boolean };
    'worktree.diff': {
        branch: string;
        from: string | null;
        files: { path: string; diff: string; added: number; deleted: number; binary: boolean }[];
        truncated: boolean;
    };
    'launch.list': { launches: ExtensionLaunchSummary[] };
    'launch.read': { id: string; name: string; text: string | null };
    'launch.start': { id: string; name: string };
    'launch.restart': { id: string; name: string };
    'launch.stop': { id: string; name: string; stopping: number };
    'launch.create': { id: string; name: string };
    'launch.edit': { id: string; name: string };
    'routine.list': { routines: ExtensionRoutineSummary[] };
    'routine.run': { id: string; title: string; runId: string };
    'routine.pause': { id: string; title: string };
    'routine.resume': { id: string; title: string };
    'routine.create': { id: string; title: string };
    'routine.edit': { id: string; title: string };
    'artifact.list': { artifacts: ExtensionArtifactSummary[] };
    'artifact.read': {
        artifact: ExtensionArtifactInfo;
        version: { id: string; number: number };
        file: ExtensionArtifactFile;
        text: string | null;
        truncated: boolean;
    };
    'artifact.publish': { artifact: ExtensionArtifactInfo; version: { id: string; number: number }; existing: boolean };
    'browser.inspect': ExtensionBrowserState;
    'browser.navigate': { node: NodeRef };
    'browser.back': { node: NodeRef };
    'browser.forward': { node: NodeRef };
    'browser.reload': { node: NodeRef };
    'browser.stop': { node: NodeRef };
    // The picture crosses as base64, which `extensionActionOutputOf` makes bytes again for the extension.
    'browser.screenshot': ExtensionBrowserState & { png: string | null };
    'device.list': { devices: (ExtensionDeviceInfo & { id: string; state: 'booted' | 'shutdown' | 'transitioning' })[] };
    'device.inspect': ExtensionDeviceState;
    'device.screenshot': { node: NodeRef; png: string; width: number; height: number };
    'device.tap': { node: NodeRef };
    'device.launch': { node: NodeRef };
    'device.swipe': { node: NodeRef };
    'device.button': { node: NodeRef };
    'device.type': { node: NodeRef };
    'device.set': { node: NodeRef };
    'device.open': { node: NodeRef };
    'device.permission': { node: NodeRef };
    'device.push': { node: NodeRef };
    'device.biometric': { node: NodeRef };
    'device.clipboard': { node: NodeRef };
    // As the picture of a screenshot: base64 on the wire, bytes for the extension.
    'device.record': { node: NodeRef; mp4: string };
    'device.install': { node: NodeRef };
    'device.media': { node: NodeRef };
    'device.terminate': { node: NodeRef };
    'device.start': { node: NodeRef; state: 'booted' | 'shutdown' | 'transitioning'; ready: boolean };
    'database.tables': ExtensionDatabaseTables;
    'database.describe': ExtensionDatabaseTable;
    'language.diagnostics': { servers: ExtensionLanguageServer[]; problems: ExtensionFoundProblem[] };
    'language.hover': { servers: ExtensionLanguageServer[]; text: string | null };
    'language.definition': ExtensionLanguageLocations;
    'language.references': ExtensionLanguageLocations;
    'language.symbols': { servers: ExtensionLanguageServer[]; symbols: ExtensionLanguageSymbol[] };
    'language.problems': { problems: ExtensionFoundProblem[]; truncated: boolean; checked: boolean };
    'chat.inspect': ExtensionChatState;
}

export type ExtensionActionOutput<Name extends ExtensionActionName> = ExtensionActionOutputs[Name];
