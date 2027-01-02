import type {
    AgentRunOptions,
    ExtensionNode,
    Json,
    KeyStore,
    NodeRef,
    ProjectAgents,
    ProjectApi,
    ProjectEvents,
    ProjectInfo,
    ProjectRef,
    Result,
    SettingValue,
    Text,
    ViewRef
} from './project';

export * from './project';

export interface ServerProjectAgents extends ProjectAgents {
    /**
     * Needs `agents.run`. The same as `run`, in pieces as the CLI writes them. A failure is the last piece, and so is `cancelled`
     * once `signal` aborts, with no piece of text after it. The CLI stops once you stop reading.
     */
    stream(prompt: string, options?: AgentRunOptions): AsyncIterable<Result<{ text: string }>>;
}

/** A panel of this extension, by the id it gave `definePanel` in `client/`. */
export interface PanelRef {
    panel: string;
}

export interface ProjectNotifications {
    /**
     * Needs `notifications.send`. A system notification in every client of this machine, as `Title of the extension: title`
     * with `body` under it, at most 100 and 300 characters. A click brings the project in front and goes to `opens`: a view of it, a node
     * on one of its canvases, or a panel of this extension by the id it gave `definePanel`. Without `opens` it only brings the project
     * in front. At most 10 an hour per extension, past which it answers `limit`; a person's quiet hours and notification settings
     * hold for it, and no phone gets one.
     */
    send(notification: { title: Text; body: Text; opens?: ViewRef | NodeRef | PanelRef }): Promise<Result<void>>;
}

/** The project API on this machine, with what only `server/` has. */
export interface ServerProjectApi extends ProjectApi {
    agents: ServerProjectAgents;
    notifications: ProjectNotifications;
    problems: ProjectProblems;
    /** The fields of the section `defineProjectSettings` of `client/` put in the settings of this project. */
    projectSettings: ChosenSettings;
}

/** The projects of this machine that a client has open. */
export const projects: {
    /** Needs `projects.read`. */
    list(): Promise<Result<ProjectInfo[]>>;
};

/**
 * What the extension does in one project of this machine: the same areas and calls as `client/` has for the project in front,
 * whether a client has it open or not. Making it asks the machine nothing, so a call in a project this machine does not know
 * answers `not-found`.
 */
export function inProject(project: ProjectRef): ServerProjectApi;

/**
 * The events `server/` can follow: those of {@link ProjectEvents}, each with the `project` it happened in. There a node or
 * a view needs `context.read`, and a project opening or closing `projects.read`.
 */
export type ServerEvents = {
    [Name in Exclude<keyof ProjectEvents, 'project.opened'>]: ProjectEvents[Name] & { project: ProjectRef };
} & {
    /** The first client opened a project on this machine. A project already open when you start to follow comes first. */
    'project.opened': { project: ProjectInfo };
};

/**
 * What the client can call. The default export of `server/index.ts`. A method that throws an {@link ExtensionError} reaches the
 * client with its code and words, any other throw as `failed` with its message. {@link callerProject} says which project called.
 */
export function defineServer<Api extends Record<string, (...args: never[]) => Promise<unknown>>>(api: Api): Api;

/**
 * The project in front of the client whose call a method of `defineServer` answers, also after an `await` in that method. The
 * machine says which it is, and only for a project that client has open there, so no method takes a project from its arguments.
 * Null with no project with a folder in front, and outside of a method, where a tool, a source and an event are handed theirs.
 */
export function callerProject(): ProjectInfo | null;

/**
 * Follows a machine event, behind its permission; any other name is refused. With `filter.project` only the events of that
 * project are heard. Set `"autostart": true` to follow them with no client open. A listener that throws, or refuses the promise it
 * answers, is a line in the log, and every other one still hears.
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
 * for what a listener answers, 5 seconds at most for all of them together, then ends the process. `storage` still answers
 * there, so it is the place for a last write; every other call answers `unavailable`. Let go of what you hold: a timer, a socket,
 * a process you started. Not on Windows, where a stop ends the process at once, and not after a crash, so write what must
 * not be lost when it changes.
 */
export function onDispose(listener: () => void | Promise<void>): void;

/**
 * What an agent reads of a node of this extension along a line, by the id it gave `defineNode`, also with no client open. `node` is as
 * `canvas.ownNodes` answers it and `project` the one it stands in, so `inProject(project)` reads the rest.
 */
export function defineNodeContext<Data = Json>(
    nodeType: string,
    read: (node: ExtensionNode<Data>, context: { project: ProjectInfo }) => Promise<{ text: string }[]> | { text: string }[]
): void;

/** Who calls a tool of `defineAgentTool`, and where. */
export interface AgentToolContext {
    /** The chat or terminal whose agent called it. */
    caller: NodeRef;
    /** The project the agent works in, or the open project it named for this call. */
    project: ProjectInfo;
}

/**
 * Needs `tools.provide`, and throws without it. Any agent Ruimte starts on this machine can then find it with `tool_list` and call it with `tool_run`.
 * Having it starts `server/` with the machine, since an agent can only find what is running. It answers in text. Type `Input`
 * after `parameters`, a JSON Schema.
 */
export function defineAgentTool<Input extends object = { [key: string]: Json | undefined }>(tool: {
    id: string;
    description: string;
    parameters?: object;
    run(input: Input, context: AgentToolContext): string | Promise<string>;
}): void;

/**
 * Needs `clock`. Runs on this process's own clock: `every` is like 30s, 5m or 1h, at least 10 seconds and at most 596 hours. The
 * first run is one `every` after the call, and a restart of the process counts from there again. A run that is still going when the
 * next one is due skips it, so a task never runs twice at once. What fell due while the computer slept is not made up for: it goes
 * on once the computer wakes, so compare `Date.now()` with a time you stored for work that belongs to a time of day.
 */
export function schedule(task: { id: string; every: string; run(): void | Promise<void> }): void;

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
 * Needs `terminalProfiles.provide`, and the id under `provides.terminalProfiles` in the manifest, which is how the menu of
 * a new terminal lists it before `server/` runs. Picking it starts `server/` and asks `spawn`; a throw there leaves a
 * plain shell that says why. `available` hides it in a project where it has nothing to open. Ruimte asks it only while
 * `server/` runs, and shows the profile when no answer comes within 2 seconds. Throws for an id the manifest does not list.
 */
export function defineTerminalProfile(profile: {
    id: string;
    title: Text;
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
 * Needs `launchSources.provide`, and the id under `provides.launchSources` in the manifest, which starts `server/` once a
 * project's launches are read. Its launches show beside a person's own, under `title`, and start only after a person
 * approved them on this machine: the command, the folder, the variables and the fingerprint together. At most 64
 * launches per source. A `list` that throws or takes over 10 seconds lists nothing: the person reads that among the
 * launches, with the message of the error in their language, and the log has the reason. Throws for an id the manifest
 * does not list.
 */
export function defineLaunchSource(source: {
    id: string;
    title: Text;
    list(project: ProjectInfo): LaunchDescription[] | Promise<LaunchDescription[]>;
    /**
     * Call `changed` when the list should be read again, such as after the file it comes from changed. Answers how to
     * stop. Throw when it cannot follow: the log has the reason, and Ruimte asks again the next time it reads the list for
     * another reason than your `changed`, such as a start or a new version of your extension.
     */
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
    title: Text;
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
 * Needs `notificationChannels.provide`, and the id under `provides.notificationChannels` in the manifest. A channel shows under
 * Settings, Notifications of the app on this computer and is off until a person turns it on.
 * Ruimte decides when: `deliver` runs when a phone would get the push, so it waits while the person is at a desktop and skips what they read or snoozed there. The channel only delivers. One that throws or
 * does not settle in time loses that one notification, with a line in the extension's log. Throws for an id the
 * manifest does not list.
 */
export function defineNotificationChannel(channel: { id: string; title: Text; deliver(notification: Notification): void | Promise<void> }): void;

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
    title: Text;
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
    /** At most 200 characters. */
    description: Text;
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
 * Needs `problemSources.provide`, and the id under `provides.problemSources` in the manifest. Names a source that
 * `problems.report` speaks for; its problems show under `title`. That is a plain string, the name of a tool, since an agent
 * reads it beside each problem too. Throws for an id the manifest does not list.
 */
export function defineProblemSource(source: { id: string; title: string }): void;

/**
 * Needs `problemSources.provide`. The problems of a source show with the editor's own and in what an agent reads of the project.
 * The machine keeps them in memory, until the project closes or the extension is turned off, changed or removed.
 */
export interface ProjectProblems {
    /**
     * Replaces everything this source said about these files; a file with no problems is cleared. At most 200 problems
     * per file and 500 files per source in a project, past which it answers `limit`.
     */
    report(source: string, files: FileProblems[]): Promise<Result<void>>;
    /** Takes back everything this source said in the project. */
    clear(source: string): Promise<Result<void>>;
}

/** What a person chose in fields Ruimte draws, read here by the key of the field. Only the person writes it. */
export interface ChosenSettings {
    /** Undefined for a field nobody changed, since its default lives in `client/`: keep both in one module the two sides import. */
    get<Value extends SettingValue>(key: string): Promise<Result<Value | undefined>>;
    /** Calls back after the person changed this field, so read it again there. Answers how to stop. */
    watch(key: string, listener: () => void): () => void;
}

/**
 * The fields of `defineExtensionSettings` in `client/` with `scope: 'machine'`, as chosen for this machine. One without that scope stays
 * on the computer of the person, out of reach of `server/`.
 */
export const settings: ChosenSettings;

/**
 * What an extension keeps, named by where it lives. `machine` is this machine's, the keys a client reads and writes with the
 * `machine` scope of `useStorage`. A key of the `computer` scope stays on that computer, out of reach of `server/`. It still answers
 * inside a listener of {@link onDispose}.
 */
export const storage: {
    machine: KeyStore;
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
