import type { ActionInput, ActionName, ActionOutput } from '@ruimte/actions';
import type {
    ChatCheckpointDiff,
    ChatSearchResult,
    ContextSource,
    ExtensionManifest,
    ExtensionNotificationEvent,
    ExtensionText,
    Plan,
    ProcessAlert,
    ProcessesSampleEvent,
    ProjectContent,
    ProviderInfo,
    RuntimeMode,
    UsageLimitsSnapshot,
    UsageSummaryResult
} from '@ruimte/contracts';
import type {
    ExtensionActionCall,
    ExtensionProjectCall,
    ExtensionProjectFunction,
    ExtensionServerProjectCall
} from '@ruimte/contracts/extension-project-calls';
import type * as Project from '../../../../../packages/extension/project';
import type { ServerProjectApi } from '../../../../../packages/extension/server';
import type { DiagramStore } from '../../projects/diagram-store.ts';
import type { DrawingStore } from '../../projects/drawing-store.ts';
import type { ExtensionChatThread } from '../chat-changes.ts';
import type { ExtensionNodesPort } from '../extension-nodes.ts';
import type { ExtensionProblemsPort } from '../problems.ts';
import type { ExtensionFilesPort } from '../project-files.ts';
import type { ExtensionGitPort } from '../project-git.ts';
import { ExtensionRefusal, unknownProject } from '../refusal.ts';
import type { ExtensionTerminalPort } from '../terminals.ts';

/* A chat to start, as a client or `server/` asked for it. */
export interface ExtensionChatStart {
    projectId: string;
    // Where the chat works instead: the project the machine knows in this folder, which then wins over `projectId`.
    folder?: string | undefined;
    // A chat the extension draws itself with `Chat`: never on a canvas, and a view the sidebar does not list.
    hidden?: boolean | undefined;
    viewId?: string | undefined;
    beside?: string | undefined;
    provider?: string | undefined;
    title?: string | undefined;
    prompt?: string | undefined;
    mode?: RuntimeMode | undefined;
    model?: string | undefined;
    effort?: string | undefined;
    // The worktree the chat works in, on a branch of its own without one named.
    worktree?: Project.AgentWorktree | undefined;
}

/* The chat a start made, as `agents.start` answers it. */
export interface StartedExtensionChat {
    nodeId: string;
    worktree: Project.StartedWorktree | null;
}

/* What a call weighs before it changes a chat. */
export interface ExtensionChatState {
    working: boolean;
    /* The extension that started it, by the machine's own record. */
    startedBy: string | null;
    forkOf: string | null;
}

/* The chats of the machine, as far as an extension reaches them. */
export interface ExtensionChatsPort {
    /* Those of one project that a person sees, each with the status only `agents.status` may read. */
    list(projectId: string): Promise<(Project.ChatSummary & { status: Project.AgentStatus })[]>;
    read(chatId: string, since?: number): Promise<ExtensionChatThread>;
    send(chatId: string, text: string): Promise<{ turnId: string; queued: boolean }>;
    /* Loads the chat first, so what comes after it finds the chat in memory. */
    state(chatId: string): Promise<ExtensionChatState>;
    stop(chatId: string): void;
    /* False for a message that no longer waits. */
    unqueue(chatId: string, turnId: string): boolean;
    /* `by` is the name of the extension, which the chat tells the person beside what changed. */
    configure(chatId: string, settings: { model?: string | undefined; effort?: string | undefined }, by: string): void;
    compact(chatId: string): void;
    fork(chatId: string, options: { turnId: string | null; title?: string | undefined }): Promise<{ nodeId: string }>;
    summarize(chatId: string): Promise<{ turnId: string }>;
    /* Each path counts from `folder`, the folder of the project. */
    turnDiff(chatId: string, turnId: string, folder: string): Promise<ChatCheckpointDiff | null>;
    search(projectId: string, query: string, limit: number | undefined): Promise<ChatSearchResult>;
    /* Oldest first. */
    plans(chatId: string): Promise<Plan[]>;
    /* `check` throws once the extension was turned off, changed or removed since it was granted, so it runs after every await before the chat starts. */
    start(extensionId: string, start: ExtensionChatStart, check: () => void): Promise<StartedExtensionChat>;
    /* One prompt on a CLI of the person, in the folder of the project, with the answer whole. */
    run(folder: string, options: { prompt: string; provider?: string | undefined }, signal: AbortSignal): Promise<{ text: string }>;
    /* The same prompt with the answer in pieces as the CLI writes them. Settles once the CLI is done or `signal` stopped it. */
    stream(folder: string, options: { prompt: string; provider?: string | undefined }, chunk: (text: string) => void, signal: AbortSignal): Promise<void>;
}

/* The agents at work in a project, whether a chat or a terminal holds them. */
export interface ExtensionAgentsPort {
    list(projectId: string): Promise<Project.ProjectAgent[]>;
}

export interface ExtensionDatabasePort {
    connections(place: { projectId: string; folder: string }): Promise<{ id: string; name: string }[]>;
    query(projectId: string, connection: string, sql: string): Promise<{ columns: string[]; rows: Project.DatabaseValue[][]; hasMore: boolean }>;
}

export interface ExtensionProcessesPort {
    /* The process table as it is now, or null on a machine that cannot read one. */
    reading(): ProcessesSampleEvent | null;
    alerts(): ProcessAlert[];
}

/* What the CLIs of the machine used and which ones it has. */
export interface ExtensionUsagePort {
    /* The day it is on this machine, as `YYYY-MM-DD`. */
    today(): string;
    summary(from: string, to: string): Promise<UsageSummaryResult>;
    limits(): UsageLimitsSnapshot;
    providers(): Promise<ProviderInfo[]>;
}

export interface ExtensionProjectsPort {
    /* The folder of a project this machine knows, or null. */
    folderOf(projectId: string): string | null;
    content(projectId: string): Promise<ProjectContent>;
    /* The project a node or a view of its own is in, by its id. */
    projectOfNode(nodeId: string): string | null;
    /* What an agent reads of a node along a line. */
    readSource(source: ContextSource, projectId: string): Promise<string>;
}

export interface ExtensionActionsPort {
    /* An action of the catalog, as the extension. `check` runs again before the write it leads to. */
    execute<Name extends ActionName>(extensionId: string, projectId: string, action: Name, input: ActionInput<Name>): Promise<ActionOutput<Name>>;
    /* An action of `EXTENSION_ACTIONS`, in the shapes the extension API gives it. */
    run(extensionId: string, projectId: string, action: string, input: unknown): Promise<unknown>;
}

/* Everything of the machine a call of `ProjectApi` reaches. A port is asked for at the call, since the machine wires the extensions before it is up. */
export interface ProjectCallMachine {
    projects(): ExtensionProjectsPort;
    actions(): ExtensionActionsPort;
    files(): ExtensionFilesPort;
    git(): ExtensionGitPort;
    nodes(): ExtensionNodesPort;
    agents(): ExtensionAgentsPort;
    chats(): ExtensionChatsPort;
    terminals(): ExtensionTerminalPort;
    problems(): ExtensionProblemsPort;
    databases(): ExtensionDatabasePort;
    processes(): ExtensionProcessesPort;
    usage(): ExtensionUsagePort;
    drawings(): Pick<DrawingStore, 'read' | 'edit'>;
    diagrams(): Pick<DiagramStore, 'read' | 'write'>;
}

/* What an extension may do as the store held it once no change of what runs was under way. */
export interface ExtensionGrant {
    permissions: ReadonlySet<string>;
    // Null for an extension that is gone.
    manifest: ExtensionManifest | null;
    proposedAllowed: boolean;
    // Throws once a change of what runs came after the grant, for a side effect that follows an await of its own.
    check(): void;
}

/* What a call of `server/` has beside one of a client: the process that asked, which hears its watches and defined its sources. */
export interface ServerCaller {
    /*
     * What the machine knows a file watch of this process by. A process counts its watches from one, so by the number
     * alone an ask that outlives its process would take the place of a watch of the next.
     */
    watchName(watch: number): string;
    fileChanged(watch: number, paths: string[] | null): void;
    /* What a CLI wrote in a run of `agents.stream`, by the number the run was asked under. */
    agentPiece(run: number, text: string): void;
    /* Shows a notification in every client of the machine, under the name of the extension. */
    notify(notification: Pick<ExtensionNotificationEvent, 'projectId' | 'viewId' | 'nodeId' | 'panel'> & { title: ExtensionText; body: ExtensionText }): void;
    /* The title a problem source gave itself, or undefined for one its module never defined. */
    problemSource(id: string): string | undefined;
}

/* One call of an extension in a project, with the permission of the call already checked. */
export interface ProjectCallContext {
    readonly extension: string;
    readonly projectId: string;
    /* Null for a call a client makes. */
    readonly server: ServerCaller | null;
    readonly signal: AbortSignal;
    readonly grant: ExtensionGrant;
    readonly machine: ProjectCallMachine;
    /* Counts a message to a chat from `server/`, or throws once the chat had enough of them this hour. */
    countSend(chatId: string): void;
    /* Counts a notification, or throws once the extension sent enough of them this hour. */
    countNotification(): void;
    /* The messages this extension sent since the machine started, by the turn each starts. */
    readonly sent: { add(chatId: string, turnId: string): void; has(chatId: string, turnId: string): boolean };
}

type ServerOnlyFunction<Name extends ExtensionServerProjectCall> = Name extends `problems.${infer Call extends keyof ServerProjectApi['problems']}`
    ? ServerProjectApi['problems'][Call]
    : Name extends 'notifications.send'
      ? ServerProjectApi['notifications']['send']
      : never;
type CallFunction<Name extends ExtensionServerProjectCall> = Name extends ExtensionProjectCall ? ExtensionProjectFunction<Name> : ServerOnlyFunction<Name>;
type ValueOf<Answer> = Answer extends Promise<Project.Result<infer Value>> ? Value : never;

type Handler<Args extends readonly unknown[], Value> = (context: ProjectCallContext, ...args: Args) => Promise<Value> | Value;

/* What the types of an overload or a callback cannot say: an answer that depends on an option, and a listener that is a number here. */
interface ReshapedHandlers {
    'files.readText': Handler<[path: string, options?: { version?: boolean }], string | Project.VersionedText>;
    'files.readBytes': Handler<[path: string, options?: { version?: boolean }], Uint8Array | Project.VersionedBytes>;
    // The number the process follows the watch under, which `files.unwatch` ends.
    'files.watch': Handler<[path: string, watch: number], null>;
    // The number the process reads the pieces under.
    'agents.stream': Handler<[prompt: string, options: Omit<Project.AgentRunOptions, 'signal'>, run: number], null>;
}

type HandlerOf<Name extends ExtensionServerProjectCall> = Name extends keyof ReshapedHandlers
    ? ReshapedHandlers[Name]
    : CallFunction<Name> extends (...args: infer Args) => infer Answer
      ? Handler<Args, ValueOf<Answer>>
      : never;

/* A handler for each call of these areas that is no action of the machine, typed by the public API, so a call without one does not compile. */
export type ProjectCallHandlers<Area extends string = string> = {
    [Name in Exclude<ExtensionServerProjectCall, ExtensionActionCall> & `${Area}.${string}`]: HandlerOf<Name>;
};

/* The folder of the project a call is in. */
export function folderOf({ machine, projectId }: Pick<ProjectCallContext, 'machine' | 'projectId'>): string {
    const folder = machine.projects().folderOf(projectId);

    if (folder === null) {
        throw unknownProject(projectId);
    }

    return folder;
}

/* An action of the catalog on behalf of the extension, refused once it was turned off or changed since it asked. */
export function execute<Name extends ActionName>(context: ProjectCallContext, action: Name, input: ActionInput<Name>): Promise<ActionOutput<Name>> {
    context.grant.check();

    return context.machine.actions().execute(context.extension, context.projectId, action, input);
}

/* A terminal or a chat an extension names has to be in the project it asks in. */
export function assertInProject(context: ProjectCallContext, kind: 'chat' | 'terminal', nodeId: string): void {
    if (context.machine.projects().projectOfNode(nodeId) !== context.projectId) {
        folderOf(context);

        throw new ExtensionRefusal('not-found', `No ${kind} ${nodeId} in this project`);
    }
}
