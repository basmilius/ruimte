import { z } from 'zod';

/*
 * The socket protocol of the computer use helper (`apps/computer-use`, `Wire.swift`). It never leaves
 * this machine and no client sees it, so it lives beside the daemon's side of it and not in contracts.
 * The reply schemas keep only what the daemon reads; a field the helper adds later passes unseen.
 */

/* The commands that read or operate one app, which is what a person has to let an agent into. */
export type AppCommand = 'state' | 'click' | 'scroll' | 'type' | 'key' | 'set-value' | 'open' | 'menu' | 'drag' | 'read' | 'wait';
type HelperCommand =
    | 'doctor'
    | 'apps'
    | 'quit'
    | 'presence'
    | 'pause'
    | 'resume'
    | 'stop'
    | 'take-over'
    | 'clear-stop'
    | 'view'
    | 'film'
    | 'film-key'
    | 'to-agent-screen'
    | 'close-agent-screen'
    | 'icon'
    | 'sequence-step'
    | 'sequence-state'
    | AppCommand;

/* How the tree and the picture of a `state` are cut, for `state` itself and every action with `withState`. */
interface StateOptions {
    maxDepth?: number;
    maxElements?: number;
    maxText?: number;
    screenshot?: boolean;
}

/* What the daemon shows at the cursor between actions, which the helper cannot see for itself; `end` ends the session at once. */
export type PresenceState = 'think' | 'waiting' | 'permission' | 'error' | 'done' | 'end';

export interface HelperRequest extends StateOptions {
    command: HelperCommand;
    // The content of `$RUIMTE_HOME/local.key`; the transport puts it on, so nothing above it holds the secret.
    secret?: string;
    // The node whose agent this is about, opaque to the helper and the same for every turn; without it a press is about all of them.
    agent?: string;
    // The name of its chat and the color of its project, which tell it apart from others at work.
    name?: string;
    color?: string;
    // Opaque to the helper. A new holder or turn starts with no usable window from the old one.
    sessionID?: string;
    // Opaque to the daemon. A lock, console change or helper restart retires it.
    desktopToken?: string;
    // Only on sequence-step and sequence-state, which older helpers cannot mistake for an unguarded write.
    sequenceToken?: string;
    // Both ends run on this Mac. Include time the helper spends in the socket and its queue.
    deadlineMs?: number;
    // A pid for an app that runs, a bundle id for one `open` launches: never a name, so the helper acts on the app a person let in.
    app?: string;
    element?: number;
    x?: number;
    y?: number;
    count?: number;
    text?: string;
    value?: string;
    combos?: string[];
    prompt?: boolean;
    button?: string;
    direction?: string;
    pages?: number;
    path?: string;
    withState?: boolean;
    // Brings the app to the front and uses the real pointer and keyboard; without it the helper works behind the person's work.
    front?: boolean;
    // For `state`: only the elements that hold this text and what they sit in, or only the subtree of one element.
    find?: string;
    within?: number;
    // For `drag`: where it ends; `element` or `x` and `y` is where it starts.
    toElement?: number;
    toX?: number;
    toY?: number;
    // For `wait`: the text that has to leave the tree (`text` is the one that has to appear), and how long to wait in seconds.
    gone?: string;
    timeout?: number;
    state?: PresenceState;
    // The step line in the menu for a `presence` state, instead of the helper's own for it.
    step?: string;
    // For a `presence` state: show it for a moment, then end the session, the way `done` does.
    ends?: boolean;
    // For `doctor` with `prompt`: only this grant is asked for, and the pane is left to the caller.
    grant?: 'accessibility' | 'screenRecording';
    // For `view` and `film`: how many pixels wide. For `view`: the stamp of the picture the caller has.
    width?: number;
    since?: string;
    // For `film` and `film-key`: the daemon's own name for the film.
    film?: string;
    // For `open`: an app this call starts goes to the screen for agents.
    agentScreen?: boolean;
}

export const HelperReplySchema = z.union([
    z.object({ ok: z.literal(true), result: z.record(z.string(), z.unknown()) }),
    // `code` names the refusals a caller branches on (paused, taken-over, stopped, needs-front); the text is for people.
    z.object({ ok: z.literal(false), error: z.string(), code: z.string().optional() })
]);

const SessionModeSchema = z.enum(['running', 'paused', 'takenOver']);

const HelperSessionSchema = z.object({ active: z.boolean(), mode: SessionModeSchema, stopped: z.boolean() });
export type HelperSession = z.infer<typeof HelperSessionSchema>;

const HelperSessionsSchema = z.object({
    // Absent from a helper that knew one session for the whole Mac.
    sessions: z.array(HelperSessionSchema.extend({ agent: z.string() })).optional(),
    // How often the person stopped every agent at once since this run of the helper started.
    stops: z.number().int().optional(),
    instance: z.string().optional()
});
export type HelperSessions = z.infer<typeof HelperSessionsSchema>;

/* What `pause`, `resume`, `stop` and `clear-stop` answer: the sessions after the press, which may have changed nothing. */
export const PressResultSchema = HelperSessionsSchema;

export const PresenceResultSchema = z.union([
    z.object({ session: z.literal(true), shown: z.string(), mode: SessionModeSchema }),
    z.object({ session: z.literal(false), shown: z.null() })
]);

/* Everything about the picture of a window except the picture. */
const LiveViewSchema = z.object({
    state: z.literal('live'),
    width: z.number(),
    height: z.number(),
    scale: z.number(),
    still: z.boolean(),
    agentScreen: z.boolean().optional(),
    title: z.string().optional(),
    cursor: z.object({ x: z.number(), y: z.number(), state: z.string() }).optional()
});
const NoViewSchema = z.object({ state: z.enum(['none', 'locked']) });

/* How the window of one agent looks now. Without an `image` it is still the one of `since`. */
export const ViewResultSchema = z.union([LiveViewSchema.extend({ stamp: z.string(), image: z.string().optional() }), NoViewSchema]);
export type ViewResult = z.infer<typeof ViewResultSchema>;

/* The same for a film, whose pixels come in messages of their own. */
export const FilmViewSchema = z.union([LiveViewSchema, NoViewSchema]);
export type FilmView = z.infer<typeof FilmViewSchema>;

export const FilmKeyResultSchema = z.object({});

/* What `close-agent-screen` answers once every window is back. */
export const ClosedScreenSchema = z.object({});

export const IconResultSchema = z.object({ image: z.string().nullable() });

export const DoctorResultSchema = HelperSessionsSchema.extend({
    accessibility: z.object({ granted: z.boolean() }),
    screenRecording: z.object({ granted: z.boolean() }),
    ready: z.boolean(),
    sequence: z.boolean().optional(),
    desktop: z.object({ token: z.string().min(1), unavailable: z.boolean() }).optional(),
    // Absent from a helper that knows no screen for agents.
    agentScreen: z.object({ available: z.boolean(), problem: z.string().optional() }).optional(),
    // The grants macOS showed its own dialog for on this request.
    asked: z.array(z.string()).optional()
});
export type DoctorResult = z.infer<typeof DoctorResultSchema>;

const RunningAppSchema = z.object({
    name: z.string(),
    pid: z.number().int(),
    bundleId: z.string().optional(),
    // The file name of the bundle without `.app`, which stays English where `name` is localized.
    bundleName: z.string().optional(),
    frontmost: z.boolean().optional(),
    hidden: z.boolean().optional()
});
export type RunningApp = z.infer<typeof RunningAppSchema>;

export const AppsResultSchema = z.object({ apps: z.array(RunningAppSchema) });

const AppDescriptorSchema = z.object({ name: z.string(), pid: z.number().int(), bundleId: z.string().optional() });
const FrameSchema = z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() });

export const StateResultSchema = z.object({
    app: AppDescriptorSchema,
    window: z.object({
        title: z.string(),
        frame: FrameSchema,
        sheet: z.string().optional()
    }),
    screenshot: z.object({
        path: z.string().optional(),
        width: z.number().optional(),
        height: z.number().optional(),
        scale: z.number().optional(),
        origin: z.object({ x: z.number(), y: z.number() }).optional(),
        error: z.string().optional()
    }),
    elements: z.number().int(),
    tree: z.array(z.string()),
    truncated: z.string().optional(),
    hidden: z.boolean().optional(),
    note: z.string().optional(),
    // This run of the helper, which numbers elements from 0 again after a restart; absent from a helper older than the diff.
    instance: z.string().optional(),
    windowID: z.string().optional(),
    sequenceToken: z.string().optional(),
    sequenceElements: z.array(z.number().int().nonnegative()).optional(),
    // With `find`: how many elements hold the text.
    matches: z.number().int().optional()
});
export type StateResult = z.infer<typeof StateResultSchema>;

export const SequenceStepResultSchema = z.object({
    attempted: z.boolean(),
    confirmed: z.boolean(),
    note: z.string().optional(),
    sequenceToken: z.string().min(1).optional()
});

export type SequenceStepResult = z.infer<typeof SequenceStepResultSchema>;

const TargetSchema = z.object({
    role: z.string().optional(),
    label: z.string().optional(),
    identifier: z.string().optional(),
    window: z.string().optional(),
    sheet: z.string().optional()
});

/*
 * What an action answers. Besides these, each command reports a few scalars of its own (`method`,
 * `typed`, `pressed`, `menu`, `launched`, ...), kept as they came in `details`.
 */
export const ActionResultSchema = z
    .object({
        app: AppDescriptorSchema.optional(),
        target: TargetSchema.optional(),
        point: z.object({ x: z.number(), y: z.number() }).optional(),
        settled: z.boolean().optional(),
        state: z.union([StateResultSchema, z.object({ error: z.string() })]).optional(),
        // A menu listing; a string only when an item was run, which is the path it ran.
        menu: z.union([z.array(z.string()), z.string()]).optional(),
        truncated: z.string().optional(),
        note: z.string().optional()
    })
    .catchall(z.unknown());
export type ActionResult = z.infer<typeof ActionResultSchema>;

export const ReadResultSchema = z.object({
    app: AppDescriptorSchema,
    element: z.number().int(),
    role: z.string(),
    title: z.string().optional(),
    value: z.string().optional(),
    description: z.string().optional(),
    placeholder: z.string().optional(),
    identifier: z.string().optional(),
    frame: FrameSchema.optional()
});
export type ReadResult = z.infer<typeof ReadResultSchema>;

export const WaitResultSchema = z.object({
    app: AppDescriptorSchema,
    met: z.boolean(),
    condition: z.string(),
    waited: z.number(),
    state: z.union([StateResultSchema, z.object({ error: z.string() })])
});
export type WaitResult = z.infer<typeof WaitResultSchema>;
