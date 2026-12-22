import type { AgentMode, LaunchRef, MachineActionName, MachineInput, MachineOutput } from './client';

export type {
    AgentMode,
    ArtifactRef,
    ArtifactVersionRef,
    LaunchRef,
    MachineActionName,
    MachineActions,
    MachineInput,
    MachineOutput,
    RoutineRef
} from './client';

/**
 * Why a call came back without its answer. `permission-denied`: the manifest does not ask for the permission. `no-project`: no
 * project with a folder is open. `no-canvas`: no canvas is in front. `not-found`: what it names is not there. `outside-project`: a
 * path leaves the project folder. `refused`: the machine or the person said no. `exists`: the name is taken. `conflict`: a file
 * changed while the call ran, or is no longer the version a write named. `limit`: too many calls in a while, or more than one call
 * takes. `timeout`: no answer in time. `unavailable`: this window, the machine or `server/` cannot do it, now or at all, such as a
 * print in a browser. `cancelled`: the call's `signal` stopped it. `failed`: anything else, with its message.
 */
export type ExtensionErrorCode =
    | 'permission-denied'
    | 'no-project'
    | 'no-canvas'
    | 'not-found'
    | 'outside-project'
    | 'exists'
    | 'conflict'
    | 'refused'
    | 'limit'
    | 'timeout'
    | 'unavailable'
    | 'cancelled'
    | 'failed';

/**
 * What a call that can fail answers: its value, or why not. Only a wrong argument or an invalid registration throws, and a
 * person's dismissal answers `null`. A call with nothing to answer, a `Result<void>`, answers `{ ok: true, value: undefined }`
 * with the key `value` there.
 */
export type Result<Value, Code extends string = ExtensionErrorCode> = { ok: true; value: Value } | { ok: false; error: { code: Code; message: string } };

/** What {@link unwrap} throws: the error of a Result, with its `code`. */
export interface ExtensionError<Code extends string = ExtensionErrorCode> extends Error {
    code: Code;
}

/**
 * The value of a Result, or a throw of its error as an {@link ExtensionError}. For code where a failure ends the work, such
 * as a method of `defineServer`, whose throw the client reads as `failed` with its message.
 */
export function unwrap<Value, Code extends string = ExtensionErrorCode>(result: Result<Value, Code>): Value;

/** A value as it crosses to the machine and back. */
export type Json = string | number | boolean | null | Json[] | { [key: string]: Json | undefined };

export interface NodeRef {
    id: string;
}

export interface ViewRef {
    id: string;
}

export interface ProjectRef {
    id: string;
}

/** Where an agent is, the same word everywhere it shows. */
export type AgentStatus = 'idle' | 'running' | 'needsYou' | 'stopped';

/** A chat on the machine, as `chats.list` answers it. Its id is the id of its node. */
export interface ChatSummary {
    id: string;
    provider: string;
    /** What its agent is doing, only for an extension with `agents.status`, as the `agent` of a node. */
    status?: AgentStatus;
    model: string | null;
    cwd: string;
}

/** What the client can call. The default export of `server/index.ts`. A method that throws reaches the client as `failed`, with its message. */
export function defineServer<Api extends Record<string, (...args: never[]) => Promise<unknown>>>(api: Api): Api;

/** The machine's events `server/` can follow, with what each says, each named by a ref as the client's events are. */
export interface ServerEvents {
    /** The agent in a chat changed what it is doing. Needs `agents.status`. */
    'chat.status': { chat: NodeRef; status: AgentStatus };
    /**
     * Something new in a chat's thread: an `item` (a message, a tool call or another part) came or changed, an item's `text`
     * grew, the chat's `info` (its status or model) changed, or a `reset` replaced its thread. `item` is the id of the item,
     * null for `info` and `reset`. `chats.read` with `since` reads only what came after a `seq`. Needs `chats.read`.
     */
    'chat.event': { chat: NodeRef; seq: number; change: 'item' | 'text' | 'info' | 'reset'; item: string | null };
    /** The agent in a terminal changed what it is doing. Needs `agents.status`. */
    'session.status': { node: NodeRef; status: AgentStatus };
    /** A launch started, came up, is being stopped or ended. `exitCode` is null until it ended. Needs `launches.read`. */
    'launch.status': { project: ProjectRef; launch: LaunchRef; state: 'starting' | 'running' | 'stopping' | 'exited'; exitCode: number | null };
    /** The first client opened a project on this machine. A project already open when you start to follow comes first. Needs `projects.read`. */
    'project.opened': { project: ProjectInfo };
    /** The last client closed a project, so nothing of it runs here any more. Needs `projects.read`. */
    'project.closed': { project: ProjectRef };
}

/**
 * Follows a machine event, behind its permission; any other name is refused. With `filter.project` only the events of that
 * project are heard. Set `"autostart": true` to follow them with no client open.
 */
export function onEvent<Name extends keyof ServerEvents>(
    name: Name,
    listener: (event: ServerEvents[Name]) => void,
    filter?: { project?: ProjectRef }
): () => void;

/** The arguments of `emit` for a map of event names to their payloads: a payload that may be undefined may be left out. */
export type ServerEventArgs<Events extends object> = {
    [Name in keyof Events & string]: undefined extends Events[Name] ? [name: Name, payload?: Events[Name]] : [name: Name, payload: Events[Name]];
}[keyof Events & string];

/**
 * Says something to every client of this machine, where `useServerEvent(name)` hears `payload`, or undefined without one.
 * Name what `server/` says in one type, such as `{ 'issues.changed': { open: number } }`, and hand it to `emit` here and to
 * `useServerEvent` and `useServer` in `client/`, so both sides check the name and the payload.
 */
export function emit<Events extends object = Record<string, Json | undefined>>(...event: ServerEventArgs<Events>): void;

/** What `server/` says, typed once by the events it names. */
export interface ServerEventEmitter<Events extends object> {
    /** As {@link emit}, with the name and the payload checked against `Events`. */
    emit(...event: ServerEventArgs<Events>): void;
}

/**
 * The events `server/` says with their types, made once so no `emit` names its type again:
 * `const events = serverEvents<TracklineEvents>()`, then `events.emit('issues.changed', { open })`. The client hears them
 * through its own `serverEvents` of the same type.
 */
export function serverEvents<Events extends object>(): ServerEventEmitter<Events>;

/**
 * Runs once Ruimte stops this process: the extension is turned off, changed or removed, or the machine stops. Ruimte waits
 * for what a listener answers, 5 seconds at most for all of them together, then ends the process. The machine answers
 * nothing it asks by then, so a listener lets go of what it holds itself: a timer, a socket, a process it started. Not on
 * Windows, where a stop ends the process at once.
 */
export function onDispose(listener: () => void | Promise<void>): void;

/** What an agent reads of a node along a line, also with no client open. */
export function defineNodeContext<Data>(nodeType: string, read: (node: { data: Data }) => Promise<{ text: string }[]> | { text: string }[]): void;

/** A node of this extension's own on a canvas, as `canvas.nodes` answers it. */
export interface ExtensionNode<Data = Json> extends NodeRef {
    /** The id it gave `defineNode`. */
    type: string;
    title: string;
    /** As it was stored: a client migrates data of an older `dataVersion` only once it draws the node. */
    data: Data;
    /** The `dataVersion` of `defineNode` the data was written in, 1 for a node from before any version. */
    dataVersion: number;
    /** The canvas it stands on. */
    view: ViewRef;
}

/**
 * The nodes of this extension's own in a project, also with no client open, such as from a `schedule` task. A client that
 * has the project open shows a change at once. A node of Ruimte or of another extension answers `not-found`.
 */
export const canvas: {
    /** Every node of this extension's own on the canvases of the project, of `type` only with one. */
    nodes<Data = Json>(project: ProjectRef, options?: { type?: string }): Promise<Result<ExtensionNode<Data>[]>>;
    /**
     * Needs `canvas.write`. `data` takes the place of what the node held, as the setter of `useNodeData` does. Give the
     * `dataVersion` its shape belongs to, so a client does not migrate it again; without one the node keeps the version it had.
     * `data` of more than 256 KB as JSON answers `limit`, since it lands in the project file a team commits.
     */
    update<Data = Json>(project: ProjectRef, node: NodeRef, patch: { title?: string; data?: Data; dataVersion?: number }): Promise<Result<void>>;
};

/** Who calls a tool of `defineAgentTool`, and where. */
export interface AgentToolContext {
    /** The chat or terminal whose agent called it. */
    caller: NodeRef;
    /** The project the agent works in, or the open project it named for this call. */
    project: ProjectInfo;
}

/**
 * Needs `tools.provide`. Any agent Ruimte starts on this machine can then find it with `tool_list` and call it with `tool_run`.
 * Having it starts `server/` with the machine, since an agent can only find what is running. It answers in text. Type `Input`
 * after `parameters`, a JSON Schema.
 */
export function defineAgentTool<Input extends object = { [key: string]: Json | undefined }>(tool: {
    id: string;
    description: string;
    parameters?: object;
    run(input: Input, context: AgentToolContext): string | Promise<string>;
}): void;

/** Needs the permission `clock`. Runs on this process's own clock: `every` is like 30s, 5m or 1h, of at least 10 seconds and at most 596 hours. */
export function schedule(task: { id: string; every: string; run(): void | Promise<void> }): void;

export const agents: {
    /**
     * Needs `agents.run`. One hidden prompt on a CLI of the person, with the answer whole. Once `signal` aborts, the CLI stops
     * and the call answers `cancelled`.
     */
    run(options: { prompt: string; context?: string[]; provider?: string; signal?: AbortSignal }): Promise<Result<{ text: string }>>;
    /**
     * Needs `agents.start`. A chat a person sees: on the canvas `view`, beside `near`, or a view of its own in the sidebar without one.
     * It starts in `mode`, or without one in the CLI's own default, and the person changes it from there.
     * With `folder` instead of `project` it works in the project this machine knows in that folder, as a view of that project, or answers `not-found`. With `hidden` it stays out of the sidebar, for a chat the client draws with `Chat`, except under "Needs you" while it waits on the person.
     */
    start(
        options: ({ project: ProjectRef; folder?: undefined } | { folder: string; project?: undefined }) & {
            view?: ViewRef;
            near?: NodeRef[];
            prompt?: string;
            provider?: string;
            title?: string;
            mode?: AgentMode;
            hidden?: boolean;
        }
    ): Promise<Result<NodeRef>>;
};

/** A chat's thread as `chats.read` answers it. */
export interface ChatThread {
    /** As an agent reads it. With `since`, only the items that came or changed after it. */
    text: string;
    /** The newest change in the chat the answer holds, to hand over as `since` next time. 0 when the machine heard nothing of the chat since it started. */
    seq: number;
    /** The whole thread: asked without `since`, or with one from before what the machine keeps, such as from before it restarted. */
    whole: boolean;
}

/** `list` and `read` need `chats.read`, `send` needs `chats.send`. */
export const chats: {
    list(): Promise<Result<ChatSummary[]>>;
    /** The thread as text, as an agent reads it. With `since`, the `seq` of an earlier answer or of a `chat.event`, only what changed after it. */
    read(chat: NodeRef, options?: { since?: number }): Promise<Result<ChatThread>>;
    /** Wakes the chat. At most 20 messages per chat per hour, past which it answers `limit`. */
    send(chat: NodeRef, text: string): Promise<Result<void>>;
};

/** A project of this machine, as a provider is asked about it. */
export interface ProjectInfo extends ProjectRef {
    name: string;
    folder: string;
}

/**
 * What a provider has Ruimte start: a program and its arguments. Ruimte runs it, so the session, its scrollback, its
 * status and its stop stay Ruimte's, and the provider never reads what the program writes.
 */
export interface SpawnDescription {
    command: string;
    args?: string[];
    /** Variables on top of the person's own. */
    env?: Record<string, string>;
    /** Where it starts instead of the terminal's own folder: a folder of the project or of one of its worktrees. */
    cwd?: string;
}

/**
 * Needs `terminalProfiles.provide`. Proposed: name `terminalProfiles` under `proposed` in the manifest, and the id under
 * `provides.terminalProfiles`, which is how the menu of a new terminal lists it before `server/` runs. Picking it
 * starts `server/` and asks `spawn`; `available` hides it in a project where it has nothing to open, asked while
 * `server/` runs. Throws for an id the manifest does not list.
 */
export function defineTerminalProfile(profile: {
    id: string;
    title: string;
    /** A Lucide name. */
    icon?: string;
    available?(project: ProjectInfo): boolean | Promise<boolean>;
    spawn(context: { project: ProjectInfo; cwd: string }): SpawnDescription | Promise<SpawnDescription>;
}): void;

/** A launch as a source describes it. Ruimte starts what `spawn` says, in a session of its own, once a person approved it. */
export interface LaunchDescription {
    /** Its own within the source, of lowercase letters, digits and dashes. */
    id: string;
    name: string;
    /** A service stays up, a task runs to its end. */
    kind: 'service' | 'task';
    spawn: SpawnDescription;
    /** A digest of every file that decides what runs. A change to it asks a person again. */
    fingerprint: string;
    /** The port a service listens on, which tells when it is up. */
    port?: number;
}

/**
 * Needs `launchSources.provide`. Proposed: name `launchSources` under `proposed` in the manifest, and the id under
 * `provides.launchSources`, which starts `server/` once a project's launches are read. Its launches show beside a person's
 * own, under `title`, and start only after a person approved them on this machine: the command, the folder, the variables
 * and the fingerprint together. At most 64 launches per source. Throws for an id the manifest does not list.
 */
export function defineLaunchSource(source: {
    id: string;
    title: string;
    list(project: ProjectInfo): LaunchDescription[] | Promise<LaunchDescription[]>;
    /** Call `changed` when the list should be read again, such as after the file it comes from changed. Answers how to stop. */
    watch?(project: ProjectInfo, changed: () => void): (() => void) | Promise<() => void>;
}): void;

/** A place a machine can run in, as a source lists it: a container, a volume, another system on this computer. */
export interface MachineCandidate {
    /** Its own within the source, of lowercase letters, digits and dashes. */
    id: string;
    title: string;
    /** Where it is, in words a person reads, such as the name of a container. */
    place: string;
    /** A machine already runs there, so Ruimte offers no start. */
    running: boolean;
}

/** One program Ruimte runs on this machine, to its end, on the way to a machine in that place. */
export interface MachineStep {
    /** What it does, in words a person reads above its output. */
    title: string;
    spawn: SpawnDescription;
}

/** How a machine gets into a place and starts there. The extension describes it; Ruimte runs it, after a person approved it. */
export interface MachineStart {
    /**
     * In order, at most 16. A step that ends with another code than 0 ends the start. Every program, and `inside`, runs
     * with `RUIMTE_BROKER_URL` in its environment: the broker the machine that starts it dials, or `off` for none, and
     * `RUIMTE_BROKER_ADVERTISE_URL` when clients reach that broker under another address. A daemon reads the same
     * names, so hand them to the new machine as they are (an engine's `--env RUIMTE_BROKER_URL` without a value) and
     * the app that reaches this machine reaches that one.
     */
    steps: MachineStep[];
    /**
     * How Ruimte runs a command where the new machine lives, such as the `exec` of a container engine with the name of
     * the container. After the steps, Ruimte appends a command of its own and its arguments to `args` and runs that:
     * it has the new machine sign itself onto the account of the machine that started it, which the person's approval
     * of the start covers. The extension never sees the command's answer. Leave it out for a machine that is on the
     * account already, or that a person adds with `ruimte login`.
     */
    inside?: SpawnDescription;
    /** The project's folder where the new machine lives, which the app offers to open there once it joined. */
    folder?: string;
    /** A digest of every file that decides what runs. A change to it asks a person again. */
    fingerprint: string;
}

export interface PrepareContext {
    project: ProjectInfo;
    /** A line of progress a person reads. */
    report(line: string): void;
    /** Aborted once the person stopped the start. */
    signal: AbortSignal;
}

/**
 * Needs `machineSources.provide`, and the id under `provides.machineSources`. Its places show in Settings, Machines of the app
 * on this computer, under `title`; an app that runs no machine of its own asks them about a folder a person picked. A start
 * asks `start` what to run, and runs it only after a person approved the programs, their folder, their variables and
 * the fingerprint together. The new machine has an identity of its own and signs itself onto the account of the machine
 * that started it, through `inside`, on that same approval: no call hands an extension a key, a token, a registration
 * or a connection to it, and nothing mounts the login of a CLI on this computer into it. A start with `inside` on a
 * machine that is on no account ends before anything runs. Ruimte stops or removes nothing a start made. At most 16
 * places per source. Throws for an id the manifest does not list.
 */
export function defineMachineSource(source: {
    id: string;
    title: string;
    list(project: ProjectInfo): MachineCandidate[] | Promise<MachineCandidate[]>;
    start(candidate: MachineCandidate, context: PrepareContext): MachineStart | Promise<MachineStart>;
}): void;

/** What Ruimte tells a person about an agent, as a channel is handed it. */
export interface Notification {
    title: string;
    body: string;
    project: ProjectRef;
    /** The chat or terminal it is about. */
    node: NodeRef;
    /** The agent waits for the person, finished its turn, or stopped on a usage limit. */
    reason: 'needsYou' | 'done' | 'limit';
}

/**
 * Needs `notificationChannels.provide`. Proposed: name `notificationChannels` under `proposed` in the manifest, and the id under
 * `provides.notificationChannels`. A channel shows under Settings, Notifications of the app on this computer and is off
 * until a person turns it on. Ruimte decides when: `deliver` runs when a phone would get the push, so it waits while
 * the person is at a desktop and skips what they read or snoozed there. The channel only delivers. One that throws or
 * does not settle in time loses that one notification, with a line in the extension's log. Throws for an id the
 * manifest does not list.
 */
export function defineNotificationChannel(channel: { id: string; title: string; deliver(notification: Notification): void | Promise<void> }): void;

/**
 * Needs `uiSources.provide`. Proposed: name `uiSources` under `proposed` in the manifest, and the id under
 * `provides.uiSources`. Live data for a block an agent writes in a chat: the agent reads it as
 * `@Query("extension", { source: "<extension id>/<id>", args: { ... } })` and the components Ruimte already has draw
 * the answer. `description` (at most 200 characters) and `parameters`, a JSON Schema of `args` (at most 2 KB), are what
 * the agent is told. `read` gets the arguments as the block wrote them, so check them, and the project of the chat that
 * wrote the block. It only reads: a block is read again on its own, by every client that shows it. Its answer is JSON
 * of at most 32 KB; a larger one, a throw and an answer that takes too long show as a failed read in the block. Throws
 * for an id the manifest does not list.
 */
export function defineUiSource(source: {
    id: string;
    description: string;
    parameters?: object;
    read(args: Record<string, Json>, context: { project: ProjectInfo }): Json | Promise<Json>;
}): void;

/**
 * Needs `agentProviders.provide`. Proposed: name `agentProviders` under `proposed` in the manifest, and the id under
 * `provides.agentProviders`. An agent that speaks the Agent Client Protocol on its standard input and output, offered in
 * the model pickers beside the agents Ruimte knows. You describe and Ruimte starts: `spawn` answers the program once, as
 * your server part loads, and Ruimte runs it for each chat in that chat's own folder, so `cwd` of the description is not
 * used. `models` names what the picker offers until the agent reports its own in a chat, at most 64; without it the
 * picker has one entry, Default. Ruimte hands the agent no key and reads none: it signs in the way it does on its own.
 * The extension's id and this id together are at most 29 characters. Throws for an id the manifest does not list.
 */
export function defineAgentProvider(provider: {
    id: string;
    name: string;
    protocol: 'acp';
    spawn(): SpawnDescription;
    models?(): { id: string; name: string }[] | Promise<{ id: string; name: string }[]>;
}): void;

/** A thing a reference lists after `#`: `id` is its own within the reference, `name` is what a person picks it by. */
export interface ReferenceItem {
    id: string;
    name: string;
}

/**
 * Needs `references.provide`, and the id under `provides.references` in the manifest. Things from outside the project
 * for `#` in a chat, from the machine, so every client of it can offer them, also a window that did not load your
 * `client/`. Picking one puts what `read` answers in the prompt, which the person still sends. `list` answers at most
 * 200 things, and `read` at most 100,000 characters. Throws for an id the manifest does not list.
 */
export function defineReference(reference: {
    id: string;
    title: string;
    list(context: { project: ProjectInfo }): ReferenceItem[] | Promise<ReferenceItem[]>;
    read(item: ReferenceItem, context: { project: ProjectInfo }): string | Promise<string>;
}): void;

/**
 * Needs `slashCommands.provide`, and the name under `provides.slashCommands` in the manifest. After `/` in a chat, from
 * the machine. `name` is of lowercase letters, digits and dashes. It expands into the prompt, at most 100,000
 * characters, and the person still sends it: a command starts nothing and sends nothing. Of two extensions with one
 * name, the first keeps it. Throws for a name the manifest does not list.
 */
export function defineSlashCommand(command: {
    name: string;
    description: string;
    run(args: string, context: { project: ProjectInfo }): string | Promise<string>;
}): void;

/** A place in a file, counted from 1 as a person reads it, and what is wrong there. */
export interface Problem {
    line: number;
    /** The start of the line without one. */
    column?: number;
    /** It ends where it starts without these. */
    endLine?: number;
    endColumn?: number;
    severity: 'error' | 'warning' | 'information' | 'hint';
    message: string;
    /** The rule it broke, as the source names it. */
    code?: string;
}

export interface FileProblems {
    /** Relative to the project folder. */
    path: string;
    problems: Problem[];
}

/**
 * Needs `problemSources.provide`, and the id under `provides.problemSources` in the manifest. Names a source `problems.report` speaks for; its problems show under `title`. Throws for
 * an id the manifest does not list.
 */
export function defineProblemSource(source: { id: string; title: string }): void;

/**
 * Needs `problemSources.provide`. The problems of a source show with the editor's own and in what an agent reads of the project.
 * The machine keeps them in memory, until the project closes or the extension is turned off, changed or removed.
 */
export const problems: {
    /**
     * Replaces everything this source said about these files; a file with no problems is cleared. At most 200 problems
     * per file and 500 files per source in a project, past which it answers `limit`.
     */
    report(project: ProjectRef, source: string, files: FileProblems[]): Promise<Result<void>>;
    /** Takes back everything this source said in the project. */
    clear(project: ProjectRef, source: string): Promise<Result<void>>;
};

export interface FileEntry {
    path: string;
    name: string;
    kind: 'file' | 'directory' | 'symlink' | 'other';
}

/** What a read answers with `{ version: true }`: the contents, and the version a write names to change only this one. */
export interface VersionedText {
    text: string;
    version: string;
}

export interface VersionedBytes {
    bytes: Uint8Array;
    version: string;
}

export interface WriteOptions {
    /** The version a read answered. The write answers `conflict` once the file is another, or gone, and changes nothing. */
    version?: string;
}

export interface WriteBytesOptions extends WriteOptions {
    /** Swaps a file that is there, whatever its version. */
    replace?: boolean;
}

export interface FindFiles {
    /** The folder of the project to look under; the project folder by default. */
    folder?: string;
    /** Globs, such as `*.md` or `src/**`, of which a path relative to the project folder matches one. */
    globs?: string[];
    /** Extensions without the dot, such as `ts` or `d.ts`, of which a file ends in one. One with the dot throws. */
    extensions?: string[];
    /** 1000 by default and 5000 at most. */
    limit?: number;
}

export interface FoundFiles {
    /** Relative to the project folder, with `/` between names. */
    paths: string[];
    /** More files matched than `limit`, or the project is larger than Ruimte walks. */
    truncated: boolean;
}

export interface FileChange {
    /** What changed under the path a watch follows, relative to the project folder; null when the machine could not name it all. */
    paths: string[] | null;
}

/**
 * The folder of a project only, so a path outside it answers `outside-project`, also through a symlink that leads out.
 * Needs `files.read`, and `files.write` to write. Nothing in `.git` or `.ruimte` is read, listed, followed or written, also
 * through a symlink that leads there, which answers `refused`. A write makes a file that is not there with its folders.
 * One read or write carries at most 32 MiB of bytes or 2 MiB of text, past which it answers `limit`.
 */
export const files: {
    readText(project: ProjectRef, path: string): Promise<Result<string>>;
    readText(project: ProjectRef, path: string, options: { version: true }): Promise<Result<VersionedText>>;
    readBytes(project: ProjectRef, path: string): Promise<Result<Uint8Array>>;
    readBytes(project: ProjectRef, path: string, options: { version: true }): Promise<Result<VersionedBytes>>;
    /** Makes the file or writes over the one there. Answers the version it wrote, for the next write. */
    write(project: ProjectRef, path: string, text: string, options?: WriteOptions): Promise<Result<string>>;
    /**
     * Makes a new file of `bytes` and answers the version it wrote. A file that is there answers `exists`, unless `replace`
     * swaps it or `version` names the one it swaps.
     */
    writeBytes(project: ProjectRef, path: string, bytes: Uint8Array, options?: WriteBytesOptions): Promise<Result<string>>;
    list(project: ProjectRef, folder: string): Promise<Result<FileEntry[]>>;
    /** The files of the project a person keeps: what git does not ignore, or outside a repository what a walk finds. */
    find(project: ProjectRef, options?: FindFiles): Promise<Result<FoundFiles>>;
    /** Calls back when the file or anything under the folder changes, with what changed. Answers how to stop. */
    watch(project: ProjectRef, path: string, listener: (change: FileChange) => void): Promise<Result<() => void>>;
};

export interface OpenTerminal {
    project: ProjectRef;
    /** A profile of this extension, by its id. Without one it is a plain shell. */
    profile?: string;
    title?: string;
    cwd?: string;
    /** Beside the first of these, on its canvas. Without one the terminal is a view of its own. */
    near?: NodeRef[];
}

export const terminals: {
    /** Needs `terminals.read`. What the terminal shows now. */
    read(terminal: NodeRef): Promise<Result<string>>;
    /** Needs `terminals.control`. Opens a terminal and starts it, so `write` reaches it at once. */
    open(options: OpenTerminal): Promise<Result<NodeRef>>;
    /**
     * Needs `terminals.control`. Types `text` as it is, so end a line with `\n` to run it. Answers `refused` for a terminal this
     * extension did not open itself, and while an agent in it waits for the person.
     */
    write(terminal: NodeRef, text: string): Promise<Result<void>>;
};

/**
 * What an extension keeps, named by where it lives. `machine` is this machine's, the keys a client reads and writes with the
 * `machine` scope of `useStorage`. A key of the `computer` scope stays on that computer, out of reach of `server/`. `get`
 * answers undefined for a key never written or deleted. A value is kept as JSON.
 */
export const storage: {
    machine: {
        get<Value>(key: string): Promise<Result<Value | undefined>>;
        set<Value>(key: string, value: Value): Promise<Result<void>>;
        delete(key: string): Promise<Result<void>>;
    };
};

/**
 * What a person chose in the section `defineProjectSettings` of `client/` put in a project's settings. Undefined for a
 * field nobody changed, since its default lives in `client/`.
 */
export const projectSettings: {
    get<Value extends boolean | string>(project: ProjectRef, key: string): Promise<Result<Value | undefined>>;
};

/** Kept readable only by the person who runs the machine. `get` answers undefined for a key never written or deleted. */
export const secrets: {
    get(key: string): Promise<Result<string | undefined>>;
    set(key: string, value: string): Promise<Result<void>>;
    delete(key: string): Promise<Result<void>>;
};

export type LinuxArch = 'arm64' | 'x64';

/** Ruimte for Linux of the version this machine runs, for a machine source that puts a machine somewhere that runs Linux. */
export interface LinuxRuntime {
    version: string;
    /** The folder on this computer that holds `ruimte` once `step` ran. Mount it read only. */
    folder: string;
    /**
     * The step that puts it there, first among the steps of your start. Ruimte describes it: from a checkout of Ruimte it
     * compiles that checkout, and otherwise it downloads the package of this version from npm once and checks it. It
     * does nothing when the folder is current, so run it on every start.
     */
    step: MachineStep;
}

export const machine: {
    platform: string;
    dataFolder: string;
    /** An action of the machine in a project, such as `launch.start`, within what your manifest asks for. */
    run<Name extends MachineActionName>(project: ProjectRef, action: Name, input: MachineInput<Name>): Promise<Result<MachineOutput<Name>>>;
    /**
     * Needs `machineSources.provide`. Where Ruimte for Linux of this machine's version comes from, for `arch` (this computer's
     * own without one). Answers `unavailable`, with a reason a person reads, when that version has none to get.
     */
    linuxRuntime(options?: { arch?: LinuxArch }): Promise<Result<LinuxRuntime>>;
};

/** A language server as Settings, Language servers lists it, and as an extension adds it there. */
export interface LanguageServer {
    name: string;
    command: string;
    args?: string[];
    env?: Record<string, string>;
    /** The ids of the languages it serves, such as one `defineLanguage` of `client/` names. */
    languages: string[];
    patterns: string[];
}

/** The language servers of Settings, which outlive the process of `server/`. */
export const languageServers: {
    /**
     * Needs `languageServers.provide`, apart from `languages.provide` of a grammar, since a server is a program that runs.
     * Adds a server to Settings, listed like one a person added and started without asking:
     * installing the extension was the approval. Adding one again under the same name changes it. It stays when `server/`
     * stops, and goes when the extension is removed, unless a person edited it.
     */
    add(server: LanguageServer): Promise<Result<void>>;
};

export const log: {
    info(message: string): void;
    /** `error` is what a `catch` caught, of any shape. */
    error(message: string, error?: unknown): void;
};
