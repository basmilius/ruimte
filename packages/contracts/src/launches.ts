import { EmptySchema } from '@adecore/agent-contracts/protocol';
import { z } from 'zod';
import { ProjectIdSchema, ProjectSaveResultSchema } from './project.ts';
import { TranslationsSchema } from './translations.ts';

/*
 * A launch is a command a project keeps ready to run: a service that stays up (a web server, a dev
 * server), a task that runs to its end (tests, a build) or a group that starts several at once. The
 * names say `LaunchConfig` because `AgentLaunch` already means how an agent CLI starts.
 */
export const LaunchConfigKindSchema = z.enum(['service', 'task', 'group']);
export type LaunchConfigKind = z.infer<typeof LaunchConfigKindSchema>;

export const LaunchConfigEnvSchema = z.record(z.string(), z.string());
export type LaunchConfigEnv = z.infer<typeof LaunchConfigEnvSchema>;

export const LAUNCHES_VERSION = 1;

/* Loose, so a field a newer release writes survives a save by this one. */
export const LaunchConfigSchema = z.looseObject({
    id: z.string().min(1),
    name: z.string().trim().min(1),
    kind: LaunchConfigKindSchema,
    // Relative to the project folder, POSIX; absent is the project folder itself. A group has none.
    cwd: z.string().optional(),
    command: z.string().optional(),
    // A service with an address counts as running only once its port takes a connection. A task has none.
    url: z.string().optional(),
    env: LaunchConfigEnvSchema.optional(),
    // The launch ids a group starts, in order. Only a group has them.
    launches: z.array(z.string().min(1)).optional(),
    // Starts with the project, and only on a machine where a person approved it.
    autostart: z.boolean().optional(),
    // Where an import read it from. Not part of what an approval covers, so a hand edit of the source never touches the launch.
    origin: z.object({ source: z.string(), path: z.string(), name: z.string() }).optional()
});
export type LaunchConfig = z.infer<typeof LaunchConfigSchema>;

/* What a shared launch holds on this machine only: an absolute path, or a variable such as a token. */
export const LaunchConfigOverlaySchema = z.looseObject({
    cwd: z.string().optional(),
    // Laid over the shared env, a key here winning.
    env: LaunchConfigEnvSchema.optional()
});
export type LaunchConfigOverlay = z.infer<typeof LaunchConfigOverlaySchema>;

/*
 * `.ruimte/launches.json`. Its entries are read one by one, so an entry of a kind this release does
 * not know is kept as it stands and written back where it was.
 */
export const LaunchesSharedFileSchema = z.looseObject({
    version: z.number().int().positive(),
    launches: z.array(z.unknown())
});
export type LaunchesSharedFile = z.infer<typeof LaunchesSharedFileSchema>;

/* `.ruimte/private/launches.json`: this person's launches, the order of the menu over both files, and the overlays. */
export const LaunchesPrivateFileSchema = z.looseObject({
    version: z.number().int().positive(),
    // Goes up by one on every write; a save that names an older rev is a conflict.
    rev: z.number().int().nonnegative(),
    // Launch ids over both files. An id missing from it goes after the ones it names.
    order: z.array(z.string()).optional(),
    launches: z.array(z.unknown()).optional(),
    // By the id of a shared launch.
    overlays: z.record(z.string(), LaunchConfigOverlaySchema).optional()
});
export type LaunchesPrivateFile = z.infer<typeof LaunchesPrivateFileSchema>;

/* One launch as a client edits it: which file it lives in, and for a shared one what stays on this machine. */
export const LaunchConfigEntrySchema = LaunchConfigSchema.extend({
    shared: z.boolean(),
    overlay: LaunchConfigOverlaySchema.optional()
});
export type LaunchConfigEntry = z.infer<typeof LaunchConfigEntrySchema>;

/*
 * The task a person on this machine chose to run in a worktree chat's worktree once its turn settles.
 * Choosing it approves its command and environment for the project's worktrees; a change to either
 * since makes `approved` false until a person chooses it again.
 */
export const LaunchAfterSettleSchema = z.object({
    launchId: z.string().min(1),
    approved: z.boolean()
});

/*
 * The task a person on this machine chose to run in a new worktree before the first chat in it starts,
 * approved the way `LaunchAfterSettleSchema` is.
 */
export const LaunchBeforeStartSchema = z.object({
    launchId: z.string().min(1),
    approved: z.boolean()
});

/* Which source of which extension lists a launch, and what a person calls that source. */
export const LaunchSourceRefSchema = z.object({
    extension: z.string().min(1),
    id: z.string().min(1),
    title: z.string().min(1),
    titles: TranslationsSchema.optional()
});
export type LaunchSourceRef = z.infer<typeof LaunchSourceRefSchema>;

/* A client shows one it does not know as a task (`src/tolerance.ts`), so a later kind costs no other launch its place. */
export const SourcedLaunchKindSchema = z.enum(['service', 'task']);
export type SourcedLaunchKind = z.infer<typeof SourcedLaunchKindSchema>;

/*
 * A launch a source of an extension lists. It lives in no file: it is there while its source lists it, so a save never
 * holds one and a client keeps it apart from the launches it edits.
 */
export const SourcedLaunchSchema = z.object({
    id: z.string().min(1),
    name: z.string().trim().min(1),
    kind: SourcedLaunchKindSchema,
    command: z.string(),
    // Relative to the project folder, POSIX; absent is the project folder itself.
    cwd: z.string().optional(),
    env: LaunchConfigEnvSchema.optional(),
    url: z.string().optional(),
    source: LaunchSourceRefSchema
});
export type SourcedLaunch = z.infer<typeof SourcedLaunchSchema>;

/*
 * A launch source that listed less than it has, for a person to read among the launches: which extension, and why. A client words
 * `reason` itself, so it is text rather than an enum: one a client does not know reads as `failed`.
 */
export const LaunchSourceFailureSchema = z.object({
    extension: z.string().min(1),
    // The name of the extension.
    name: z.string().min(1),
    // The source by its id; absent when the extension did not come up, so none of its sources was asked.
    source: z.string().min(1).optional(),
    // `stopped`, `timeout`, `failed` or `unreadable` (it listed something that is no launch, which is left out).
    reason: z.string().min(1),
    // What the source itself said went wrong, in its own words.
    said: z.object({ title: z.string().min(1), titles: TranslationsSchema.optional() }).optional()
});
export type LaunchSourceFailure = z.infer<typeof LaunchSourceFailureSchema>;

export const LaunchesDocumentSchema = z.object({
    rev: z.number().int().nonnegative(),
    // In the order of the menu.
    launches: z.array(LaunchConfigEntrySchema),
    // The launches a person on this machine approved as they stand now; a group is approved when all it starts is.
    approved: z.array(z.string()),
    // Absent while nothing is chosen, and from a daemon before it.
    afterSettle: LaunchAfterSettleSchema.optional(),
    // The same.
    beforeStart: LaunchBeforeStartSchema.optional(),
    // The launches a person approved for the project's worktrees as they stand now, where an agent may start them. Absent while there is none.
    worktrees: z.array(z.string()).optional(),
    // What the launch sources of extensions list now, after the launches of the files; absent while none lists any.
    sourced: z.array(SourcedLaunchSchema).optional(),
    // The launch sources that failed the last time they were asked; absent while none did, and from a daemon before it.
    sourceFailures: z.array(LaunchSourceFailureSchema).optional()
});
export type LaunchesDocument = z.infer<typeof LaunchesDocumentSchema>;

export const LaunchesTargetPayloadSchema = z.object({
    projectId: ProjectIdSchema
});

/* `sources` opts in to the suggestion sources newer than the client that asks; without it the answer holds only the first three. */
export const LaunchesDetectPayloadSchema = LaunchesTargetPayloadSchema.extend({
    sources: z.array(z.string().min(1)).max(16).optional()
});

export const LaunchesSavePayloadSchema = z.object({
    projectId: ProjectIdSchema,
    baseRev: z.number().int().nonnegative(),
    launches: z.array(LaunchConfigEntrySchema),
    // The ids an import added in this save. An import approves nothing: the first run asks. An older daemon ignores this and approves as it always did.
    imported: z.array(z.string().min(1)).optional()
});

export const LaunchesSaveResultSchema = ProjectSaveResultSchema;

// `vscode-launch` and `pubspec-yaml` are only ever sent to a request that names them (`LaunchesDetectPayloadSchema`), since a client validates every reply whole.
export const LaunchSuggestionSourceSchema = z.enum(['run-xml', 'package-json', 'composer-json', 'vscode-launch', 'pubspec-yaml']);

/* A launch the daemon found in the project's own files, ready to import. */
export const LaunchSuggestionSchema = z.object({
    launch: LaunchConfigSchema,
    source: LaunchSuggestionSourceSchema,
    // The file it came from, relative to the project folder.
    path: z.string(),
    // The type of run configuration or the script name, as the file says it.
    detail: z.string(),
    // A path in it points outside the project, so it goes in the private file unless a person says otherwise.
    private: z.boolean(),
    // The type of run configuration the import cannot read; the suggestion is shown but cannot be imported.
    unsupported: z.string().optional()
});
export type LaunchSuggestion = z.infer<typeof LaunchSuggestionSchema>;

export const LaunchesDetectResultSchema = z.object({
    suggestions: z.array(LaunchSuggestionSchema)
});

/* A person's choice of the task to run after a worktree chat settles; null runs nothing. */
export const LaunchesAfterSettlePayloadSchema = z.object({
    projectId: ProjectIdSchema,
    launchId: z.string().min(1).nullable()
});

export const LaunchesSourceWaitingPayloadSchema = z.object({
    projectId: ProjectIdSchema,
    extension: z.string().min(1),
    source: z.string().min(1)
});

/* A person's yes to launches of one source, each as it was shown. */
export const LaunchesApproveSourcePayloadSchema = z.object({
    projectId: ProjectIdSchema,
    extension: z.string().min(1),
    source: z.string().min(1),
    // The digest is the one `launches.sourceWaiting` gave with what it listed; a client never makes one.
    launches: z.array(z.object({ launchId: z.string().min(1), digest: z.string().min(1) })).min(1)
});

export const LaunchesApproveSourceResultSchema = z.object({
    // The ids left out, since they changed or went after they were listed. They still wait.
    changed: z.array(z.string())
});

/* A person's choice of the task to run in a new worktree before a chat starts there; null runs nothing. */
export const LaunchBeforeStartPayloadSchema = z.object({
    projectId: ProjectIdSchema,
    launchId: z.string().min(1).nullable()
});

/* A person's yes to a launch, or to every launch of a group, in the project's worktrees as it stands now. */
export const LaunchApproveWorktreesPayloadSchema = z.object({
    projectId: ProjectIdSchema,
    launchId: z.string().min(1)
});

export const LaunchStartPayloadSchema = z.object({
    projectId: ProjectIdSchema,
    launchId: z.string().min(1),
    // A person said yes to what the launch runs, as it stands now.
    approve: z.boolean().optional(),
    // Stop the launch that holds the port first.
    replace: z.boolean().optional()
});

/* What waits on a person's approval before it may run here. */
export const LaunchHeldSchema = z.object({
    launchId: z.string(),
    command: z.string(),
    // Absolute, where it would run.
    cwd: z.string(),
    // The variables it would run with, which the approval covers as well; absent when it sets none.
    env: LaunchConfigEnvSchema.optional(),
    // The source that lists it, for a launch of an extension; the approval then covers what that source read as well.
    source: LaunchSourceRefSchema.optional(),
    // The launch's name; absent from a daemon before the approval cards.
    name: z.string().optional(),
    // The port the worktree gives the run, over `env` where that sets the same variable. Only shown: the approval does not cover it.
    worktreePort: z.object({ port: z.number().int(), variable: z.string() }).optional()
});
export type LaunchHeld = z.infer<typeof LaunchHeldSchema>;

/* A launch that waits, with the machine's digest of all an approval of it covers. */
export const LaunchWaitingSchema = LaunchHeldSchema.extend({ digest: z.string() });
export type LaunchWaiting = z.infer<typeof LaunchWaitingSchema>;

export const LaunchesSourceWaitingResultSchema = z.object({ launches: z.array(LaunchWaitingSchema) });

/* The one source of an extension every launch that waits comes from, or null when one is the project's own or they come from two. */
export function oneSourceOf(held: readonly Pick<LaunchHeld, 'source'>[]): LaunchSourceRef | null {
    const first = held[0]?.source;
    const same = first !== undefined && held.every((each) => each.source?.extension === first.extension && each.source.id === first.id);

    return same ? first : null;
}

export const LaunchBusySchema = z.object({
    projectId: ProjectIdSchema,
    launchId: z.string(),
    port: z.number().int()
});
export type LaunchBusy = z.infer<typeof LaunchBusySchema>;

export const LaunchStartResultSchema = z.object({
    // `held`: nothing started, `held` says what needs approval. `busy`: nothing started, another launch has the port.
    outcome: z.enum(['started', 'held', 'busy']),
    held: z.array(LaunchHeldSchema).optional(),
    busy: LaunchBusySchema.optional(),
    // With `held`: the card that asks a person to approve it (`launch.approvals`). Absent from a daemon before the cards, and when no card could be raised.
    requestId: z.string().optional()
});
export type LaunchStartResult = z.infer<typeof LaunchStartResultSchema>;

/*
 * A start held for a person's approval, as the card in the canvas prompt stack shows it. A chat's card stands under that
 * chat and its answer wakes it; every other card (a person's start, the project opening, an agent with no chat of its
 * own) belongs to the project and shows on its canvases. One card per launch of a project: another held start of it joins this one.
 */
export const LaunchApprovalSchema = z.object({
    requestId: z.string().min(1).max(64),
    projectId: ProjectIdSchema,
    // The launch that was started; a group's own id for a group.
    launchId: z.string(),
    name: z.string(),
    // The AI chat that asked, by the id of its node or view; absent for a card of the project.
    chatId: z.string().min(1).optional(),
    // Every launch the approval covers, a group's unapproved members each.
    held: z.array(LaunchHeldSchema),
    // How many launches of the source of `held` wait on approval, those of `held` included; absent unless they all come from one source.
    sourceWaiting: z.number().int().optional(),
    // A yes starts it again where it runs, as the start that was held asked.
    restart: z.boolean(),
    // What it runs changed since the card was raised, so a yes approves nothing; the card can only be declined.
    changed: z.boolean(),
    // The worktree it would run in; a yes then approves it for every worktree of the project and not for the project folder.
    worktree: z.string().optional(),
    createdAt: z.number(),
    // When the card goes if nobody answers.
    expiresAt: z.number()
});
export type LaunchApproval = z.infer<typeof LaunchApprovalSchema>;

// Every card of the machine, also of a project this client does not have open, the whole list each time, so a client that missed one catches up.
export const LaunchApprovalsSchema = z.object({ approvals: z.array(LaunchApprovalSchema).max(100) });

export const LaunchApprovalAnswerPayloadSchema = z.object({ requestId: LaunchApprovalSchema.shape.requestId });

export const LaunchApproveResultSchema = z.object({
    // False when the card was gone already: another client was first, the chat stopped or it expired.
    accepted: z.boolean(),
    // What the start after the yes came to, as a person's own start answers it.
    start: LaunchStartResultSchema.optional(),
    // Why that start failed; the approval stands.
    failed: z.string().optional()
});

export const LaunchDeclineResultSchema = z.object({ accepted: z.boolean() });

export const LaunchStopPayloadSchema = z.object({
    projectId: ProjectIdSchema,
    launchId: z.string().min(1),
    // SIGKILL at once, which only a person's Force stop asks for.
    force: z.boolean().optional(),
    // Stops only what runs in this worktree. Without it, what runs in the project folder, or in the worktrees when nothing runs there.
    worktree: z.string().optional()
});

export const LaunchStateSchema = z.enum(['starting', 'running', 'stopping', 'exited']);
export type LaunchState = z.infer<typeof LaunchStateSchema>;

/* A launch that ran on this machine since the daemon started; one that never ran has none. */
export const LaunchStatusSchema = z.object({
    projectId: ProjectIdSchema,
    launchId: z.string(),
    // The terminal its output is in, which a client attaches to like any session.
    sessionId: z.string(),
    kind: LaunchConfigKindSchema,
    state: LaunchStateSchema,
    // Once exited: the command's own exit code.
    exitCode: z.number().int().nullable(),
    // Milliseconds since the epoch.
    startedAt: z.number(),
    endedAt: z.number().nullable(),
    // The port it waits on, or listens on once running.
    port: z.number().int().nullable(),
    url: z.string().nullable(),
    // Stopped by a person or an agent rather than on its own.
    stopped: z.boolean(),
    // Absolute: the worktree it runs in, when an agent there started it or the daemon did, before a chat in it started or after one settled.
    worktree: z.string().optional()
});
export type LaunchStatus = z.infer<typeof LaunchStatusSchema>;

export const LaunchListResultSchema = z.object({
    // One per launch: its run in the project folder, else its latest one in a worktree.
    launches: z.array(LaunchStatusSchema),
    // Every run in a worktree, since a launch runs in several side by side; absent from a daemon before that.
    worktrees: z.array(LaunchStatusSchema).optional()
});

// A file changed: a save by another client, a hand edit, a pull, or an approval on this machine.
export const LaunchesChangedEventSchema = z.object({
    projectId: ProjectIdSchema,
    document: LaunchesDocumentSchema
});

/*
 * The port of an address, or null when it names none a launch can wait on. An address without a
 * port gets the scheme's own, so `http://localhost` waits on 80.
 */
export function launchPortOf(url: string | undefined): number | null {
    if (url === undefined || url.trim() === '') {
        return null;
    }
    let parsed: URL;
    try {
        parsed = new URL(url.trim());
    } catch {
        return null;
    }
    if (parsed.port !== '') {
        return Number(parsed.port);
    }
    if (parsed.protocol === 'http:') {
        return 80;
    }
    if (parsed.protocol === 'https:') {
        return 443;
    }
    return null;
}

/* An entry of a launches file as it stands: a launch this release reads, or one it keeps untouched. */
export type LaunchFileEntry = { launch: LaunchConfig } | { raw: unknown };

export function readLaunchEntries(entries: readonly unknown[]): LaunchFileEntry[] {
    return entries.map((raw) => {
        const parsed = LaunchConfigSchema.safeParse(raw);
        return parsed.success ? { launch: parsed.data } : { raw };
    });
}

export const LAUNCHES_REQUEST_SCHEMAS = {
    'launches.read': { payload: LaunchesTargetPayloadSchema, result: LaunchesDocumentSchema },
    // A person's save; it approves on this machine every launch it adds or changes, except the ids in `imported`.
    'launches.save': { payload: LaunchesSavePayloadSchema, result: LaunchesSaveResultSchema },
    'launches.detect': { payload: LaunchesDetectPayloadSchema, result: LaunchesDetectResultSchema },
    // A person's choice, which approves the task for the project's worktrees as it stands now.
    'launches.afterSettle': { payload: LaunchesAfterSettlePayloadSchema, result: EmptySchema },
    'launch.beforeStart': { payload: LaunchBeforeStartPayloadSchema, result: EmptySchema },
    'launch.approveWorktrees': { payload: LaunchApproveWorktreesPayloadSchema, result: EmptySchema },
    // Every launch of a source that waits on approval, read from the source again, for a person to read before `launches.approveSource`.
    'launches.sourceWaiting': { payload: LaunchesSourceWaitingPayloadSchema, result: LaunchesSourceWaitingResultSchema },
    // A person's yes to the launches of a source they read. Each is approved only while it still is what was listed.
    'launches.approveSource': { payload: LaunchesApproveSourcePayloadSchema, result: LaunchesApproveSourceResultSchema },
    'launch.start': { payload: LaunchStartPayloadSchema, result: LaunchStartResultSchema },
    'launch.restart': { payload: LaunchStartPayloadSchema, result: LaunchStartResultSchema },
    'launch.stop': { payload: LaunchStopPayloadSchema, result: EmptySchema },
    'launch.list': { payload: EmptySchema, result: LaunchListResultSchema },
    'launch.approvals': { payload: EmptySchema, result: LaunchApprovalsSchema },
    // A person's yes on a card: approves what the card shows, unless it changed since, and starts it as the held start asked.
    'launch.approve': { payload: LaunchApprovalAnswerPayloadSchema, result: LaunchApproveResultSchema },
    // A person's Not now: the card goes and nothing starts; the next held start raises a new one.
    'launch.decline': { payload: LaunchApprovalAnswerPayloadSchema, result: LaunchDeclineResultSchema }
} as const;

export const LAUNCHES_EVENT_SCHEMAS = {
    'launch.status': LaunchStatusSchema,
    // Every run in a worktree. `launch.status` has one as well while the launch does not run in the project folder, for a client that knows one run per launch.
    'launch.worktreeStatus': LaunchStatusSchema,
    'launches.changed': LaunchesChangedEventSchema,
    'launch.approvals': LaunchApprovalsSchema
} as const;
