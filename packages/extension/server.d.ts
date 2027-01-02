import type { AgentMode, AgentStatus, ChatSummary, Json, MachineActionName, MachineInput, MachineOutput, NodeRef, ProjectRef, Result, ViewRef } from './client';

export type {
    AgentMode,
    AgentStatus,
    ChatSummary,
    ExtensionErrorCode,
    Json,
    MachineActionName,
    MachineActions,
    MachineInput,
    MachineOutput,
    NodeRef,
    ProjectRef,
    Result,
    ViewRef
} from './client';

/** What the client can call. The default export of `server/index.ts`. A method that throws reaches the client as `failed`, with its message. */
export function defineServer<Api extends Record<string, (...args: never[]) => Promise<unknown>>>(api: Api): Api;

/** The machine's events `server/` can follow, with what each says. */
export interface ServerEvents {
    /** A chat changed what it is doing. Needs `chats.read`. */
    'chat.status': { chat: ChatSummary };
    /** Something new in a chat's thread; `chats.read` reads it. Needs `chats.read`. */
    'chat.event': { chatId: string };
    /** The agent in a terminal changed what it is doing. Needs `terminals.read`. */
    'session.status': { nodeId: string; status: AgentStatus };
}

/** Follows a machine event, behind its permission; any other name is refused. Set `"autostart": true` to follow them with no client open. */
export function onEvent<Name extends keyof ServerEvents>(name: Name, listener: (event: ServerEvents[Name]) => void): () => void;

/** Says something to every client of this machine, where `useServerEvent(name)` hears `payload`, or undefined without one. */
export function emit<Payload>(name: string, payload?: Payload): void;

/** What an agent reads of a node along a line, also with no client open. */
export function defineNodeContext<Data>(nodeType: string, read: (node: { data: Data }) => Promise<{ text: string }[]> | { text: string }[]): void;

/**
 * Needs `agents.tools`. Any agent Ruimte starts on this machine can then find it with `tool_list` and call it with `tool_run`.
 * Having it starts `server/` with the machine, since an agent can only find what is running. It answers in text. Type `Input`
 * after `parameters`, a JSON Schema.
 */
export function defineAgentTool<Input extends object = { [key: string]: Json | undefined }>(tool: {
    id: string;
    description: string;
    parameters?: object;
    run(input: Input, context: { caller: string }): string | Promise<string>;
}): void;

/** Needs the permission `clock`. Runs on this process's own clock: `every` is like 30s, 5m or 1h, of at least 10 seconds and at most 596 hours. */
export function schedule(task: { id: string; every: string; run(): void | Promise<void> }): void;

export const agents: {
    /** Needs `agents.run`. One hidden prompt on a CLI of the person, with the answer whole. */
    run(options: { prompt: string; context?: string[]; provider?: string }): Promise<Result<{ text: string }>>;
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

/** `list` and `read` need `chats.read`, `send` needs `chats.send`. */
export const chats: {
    list(): Promise<Result<ChatSummary[]>>;
    /** The thread as text, as an agent reads it. */
    read(chatId: string): Promise<Result<string>>;
    /** Wakes the chat. At most 20 messages per chat per hour, past which it answers `limit`. */
    send(chatId: string, text: string): Promise<Result<void>>;
};

export const storage: {
    get<Value>(key: string): Promise<Value | undefined>;
    set<Value>(key: string, value: Value): Promise<void>;
    delete(key: string): Promise<void>;
};

/** Kept readable only by the person who runs the machine. */
export const secrets: {
    get(key: string): Promise<string | undefined>;
    set(key: string, value: string): Promise<void>;
};

export const machine: {
    platform: string;
    dataFolder: string;
    /** An action of the machine in a project, such as `launch.start`, within what your manifest asks for. */
    run<Name extends MachineActionName>(project: ProjectRef, action: Name, input: MachineInput<Name>): Promise<Result<MachineOutput<Name>>>;
};

/**
 * Needs `languages.servers`. Adds a server, listed in Settings like one a person added, and started without asking: installing the extension
 * was the approval. Calling it again with the same name changes it, and removing the extension removes it unless a person edited it.
 */
export function defineLanguageServer(server: {
    name: string;
    command: string;
    args?: string[];
    env?: Record<string, string>;
    languages: string[];
    patterns: string[];
}): Promise<Result<void>>;

export const log: {
    info(message: string): void;
    /** `error` is what a `catch` caught, of any shape. */
    error(message: string, error?: unknown): void;
};
