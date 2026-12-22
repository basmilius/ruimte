import { z } from 'zod';
import { ARTIFACT_LIMITS, ArtifactKeySchema, ArtifactRequestIdSchema, KnownArtifactKindSchema } from './artifact.ts';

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
const nodeInput = z.object({ node: RefSchema });
const launchInput = z.object({ launch: IdOrRefSchema });
const launchFieldName = z.string().trim().min(1).max(200);
// What an extension gives a launch it adds or changes. Which file it lives in stays a person's, and so does a variable that holds a secret.
const launchRunInput = {
    command: z.string().trim().min(1).optional(),
    cwd: z.string().trim().min(1).optional(),
    url: z.string().trim().min(1).optional(),
    env: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/), z.string().nullable()).optional(),
    members: z.array(IdOrRefSchema).min(1).optional()
};
const routineInput = z.object({ routine: IdOrRefSchema });
const publishedName = z.string().min(1).max(ARTIFACT_LIMITS.fileNameLength);
// A file an extension publishes goes in the call itself: it has no upload route of its own.
const PublishedTextSchema = z.object({ name: publishedName, text: z.string() });
const PublishedBytesSchema = z.object({ name: publishedName, base64: z.base64() });

// What one publish of an extension holds, every file together: as much as one frame carries.
export const EXTENSION_PUBLISH_MAX_BYTES = 2 * 1024 * 1024;

export const EXTENSION_ACTION_INPUTS = {
    'launch.list': z.object({}),
    'launch.read': launchInput.extend({ tail: z.number().int().min(1).optional() }),
    'launch.start': launchInput,
    'launch.restart': launchInput,
    'launch.stop': launchInput,
    'launch.create': z.object({ name: launchFieldName, kind: z.enum(['service', 'task', 'group']), ...launchRunInput }),
    'launch.edit': launchInput.extend({ name: launchFieldName.optional(), ...launchRunInput }),
    'routine.list': z.object({}),
    'routine.run': routineInput,
    'routine.pause': routineInput,
    'routine.resume': routineInput,
    'artifact.list': z.object({}),
    'artifact.read': z.object({ artifact: IdOrRefSchema, version: IdOrRefSchema.optional(), file: z.number().int().nonnegative().optional() }),
    'artifact.publish': z.object({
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
    'browser.screenshot': nodeInput,
    'device.list': z.object({}),
    'device.inspect': nodeInput,
    'device.screenshot': nodeInput,
    'device.tap': nodeInput.extend({ x: z.number().min(0), y: z.number().min(0) }),
    'device.launch': nodeInput.extend({ app: z.string().trim().min(1).max(256) }),
    'chat.inspect': z.object({ chat: IdOrRefSchema }),
    'worktree.list': z.object({}),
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

export interface ExtensionLaunchSummary {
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

export interface ExtensionRoutineSummary {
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
    repository: string | null;
    path: string | null;
    nodes: NodeRef[];
    from: string | null;
    changed: number;
    untracked: number;
    ahead: number;
}

export interface ExtensionActionOutputs {
    'worktree.list': { worktrees: ExtensionWorktreeInfo[] };
    'worktree.diff': { branch: string; from: string | null; files: { path: string; diff: string; added: number; deleted: number; binary: boolean }[] };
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
    // The picture crosses as base64, which `extensionActionOutputOf` makes bytes again for the extension.
    'browser.screenshot': ExtensionBrowserState & { png: string | null };
    'device.list': { devices: (ExtensionDeviceInfo & { id: string; state: 'booted' | 'shutdown' | 'transitioning' })[] };
    'device.inspect': ExtensionDeviceState;
    'device.screenshot': { node: NodeRef; png: string; width: number; height: number };
    'device.tap': { node: NodeRef };
    'device.launch': { node: NodeRef };
    'chat.inspect': ExtensionChatState;
}

export type ExtensionActionOutput<Name extends ExtensionActionName> = ExtensionActionOutputs[Name];
