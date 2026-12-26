import { readFile, realpath } from 'node:fs/promises';
import { basename } from 'node:path';
import {
    bridgeVueTypeScript,
    ErrorCodes,
    fileUriToPath,
    LspError,
    LspSession,
    lspLanguageId,
    pathToFileUri,
    StaleResultError,
    vueServerOrder,
    watchesFile,
    type ApplyWorkspaceEditParams,
    type ApplyWorkspaceEditResult,
    type CallHierarchyItem,
    type ConfigurationItem,
    type ContentChange,
    type Diagnostic,
    type Disposable,
    type DocumentDiagnosticReport,
    type FileSystemWatcher,
    type LspDocument,
    type MessageActionItem,
    type ProgressParams,
    type PublishDiagnosticsParams,
    type ShowDocumentParams,
    type ShowDocumentResult,
    type ShowMessageRequestParams,
    type CreatedFile,
    type DeletedFile,
    type RenamedFile,
    type TextDocumentSaveReason,
    type TextMirror,
    type TraceValue,
    type TypeHierarchyItem,
    type WorkspaceDiagnosticReport,
    type WorkspaceDocumentDiagnosticReport,
    type WorkspaceEdit
} from '@adecore/lsp';
import type { LanguageServerId, LanguageServerState } from '@ruimte/contracts';
import { errorText } from '../error-text.ts';
import { reportHelperExit } from '../telemetry/reporter.ts';
import { realTimers } from '../timers.ts';
import type { FileChange } from './file-watch.ts';
import { LanguageLog } from './log.ts';
import { findManifests, topmostManifests } from './manifests.ts';
import { mergeCodeActions, mergeProviders } from './merge.ts';
import {
    CARGO_DEPTH,
    componentServes,
    initializationOptionsOf,
    KIND_PROFILES,
    pinnedNativeTypescript,
    pinnedTypescriptLib,
    resolveNativeTypescript,
    resolveTypescriptLib,
    type ComponentProfile,
    type KindProfile,
    type LaunchContext,
    type ProjectSqlSettings
} from './profiles.ts';
import type { LanguageChild, LanguageExit, LanguageRuntime, SpawnLanguageProcess } from './runtime.ts';

const SHIPPED_COMPONENTS = new Set(Object.values(KIND_PROFILES).flatMap((kind) => kind.components.map((component) => component.name)));

export const STOP_GRACE_MS = 3_000;

// How long a server beside the first has to answer a request that merges the answers of several, after which it is left out.
export const MERGE_DEADLINE_MS = 1_000;

/* What a server has to say about files that are about to move: longer than a merged call, since it may search a whole project, and no longer than a person waits at a rename. */
const WILL_RENAME_DEADLINE_MS = 5_000;

// How long the first code action request waits for a sidecar that has to start, which loads the project before it answers.
export const SIDECAR_START_DEADLINE_MS = 10_000;

// How long a process may take to answer its handshake before the kind counts as crashed.
export const INITIALIZE_TIMEOUT_MS = 30_000;

// How long a process has to have been ready for an end of its own to count as a crash worth one more start; one that ends sooner is a loop.
export const STABLE_AFTER_MS = 60_000;

// How long typing pauses before a server that is asked for its diagnostics is asked again.
const PULL_DELAY_MS = 200;

export interface LanguageClock {
    set(run: () => void, ms: number): () => void;
}

export const realLanguageClock: LanguageClock = realTimers;

/* One file as the daemon holds it, shared by every client that has it open. The daemon owns the version. */
export interface SharedDocument {
    readonly absolutePath: string;
    readonly uri: string;
    /* The kinds of server that serve it, the one of its language first; empty for a language none serves, which the daemon still holds so a client's calls stay uniform. */
    kinds: LanguageServerId[];
    /* The stored path a client hears about it under. */
    readonly storedPath: string;
    languageId: string;
    /* The text the servers see, kept by line so a change costs the lines it touches. */
    readonly mirror: TextMirror;
    version: number;
    readonly clients: Set<string>;
    /* The calls of agents reading it now, which keep it open and take no edit. */
    readonly agents: Set<string>;
    /* What each process last reported for it, by the name of the process, which an agent reads back. */
    reported?: Map<string, Diagnostic[]>;
    /* The kinds that would serve it but stay off it because its file lies in a worktree whose build code a person has not allowed. */
    buildHeld?: LanguageServerId[];
}

export interface LanguageServerHooks {
    /* The state, the message or the capabilities changed. */
    status(server: LanguageServer): void;
    diagnostics(document: SharedDocument, component: string, params: PublishDiagnosticsParams): void;
    /* What a document may ask changed. */
    providers(document: SharedDocument): void;
    /* The files a process asked to hear about changed, or the process went. */
    watching(server: LanguageServer): void;
    /* The server asks for an edit, which only the client that ran a command can be asked to make. */
    applyEdit(server: LanguageServer, params: ApplyWorkspaceEditParams): Promise<ApplyWorkspaceEditResult>;
    /* A message of a process for a person. A notification resolves null at once; a request resolves with the action chosen, or null. */
    message(server: LanguageServer, profile: ComponentProfile, params: ShowMessageRequestParams, request: boolean): Promise<MessageActionItem | null>;
    /* A whole-project pull found the problems of a file that is no document: a report replaces the earlier one of the process for the file. */
    workspaceReport(server: LanguageServer, component: string, uri: string, diagnostics: Diagnostic[]): void;
    /* A process asks to have a document or an address shown; the answer says whether it was. */
    showDocument(server: LanguageServer, profile: ComponentProfile, params: ShowDocumentParams): Promise<ShowDocumentResult>;
}

export interface LanguageServerOptions {
    kind: LanguageServerId;
    /* What the kind runs: the catalog's, or the profile made of a server of a person's own. */
    profile: KindProfile;
    projectId: string;
    folder: string;
    /* The folder the kind runs from, asked at each start, since an update moves it. */
    installDirectory(): string;
    /* What a kind that is a program of its own runs: the file and the stubs beside it. */
    native?: () => { executable: string; stubsCommit?: string } | null;
    /* The settings of the project's SQL as they stand, asked at each start; null when the project has none to give. */
    sqlSettings?: () => Promise<ProjectSqlSettings | null>;
    isInstalled(): Promise<boolean>;
    /* Awaited at each start before a process is spawned, so a start waits for work on the kind's storage. */
    beforeSpawn?: () => Promise<void>;
    runtime: LanguageRuntime;
    spawn: SpawnLanguageProcess;
    clock?: LanguageClock;
    /* The time in milliseconds, which only the decision to start a crashed process again reads. */
    now?: () => number;
    exists(path: string): Promise<boolean>;
    readText?: (path: string) => Promise<string | null>;
    realPath?: (path: string) => Promise<string>;
    /* False for a project folder made from another machine's work, whose own TypeScript is never run; the pinned one is. */
    ownTypescript?: boolean;
    /* True while the project lies in a worktree whose build code a person has not allowed; asked at each start. */
    buildHeld?: () => boolean;
    hooks: LanguageServerHooks;
}

interface Component {
    profile: ComponentProfile;
    child: LanguageChild;
    session: LspSession;
    documents: Map<string, LspDocument>;
    progress: Set<string | number>;
    subscriptions: Disposable[];
    /* The diagnostics requests waiting for typing to pause, by document. */
    pulls: Map<string, () => void>;
    /* What a whole-project pull heard per file nobody has open, so the next pull can ask for what changed. */
    workspace: Map<string, { resultId?: string; diagnostics: Diagnostic[] }>;
    /* Whether a whole-project pull ever ended for this process, since a pull that found nothing leaves `workspace` empty too. */
    workspacePulled: boolean;
    /* The pull under way, which a second asker joins. */
    workspacePull: Promise<WorkspacePull> | undefined;
}

/* How one whole-project pull of a process ended: the files it reported in full, and every file it reported or found unchanged. */
interface WorkspacePull {
    files: number;
    touched: Map<string, 'full' | 'unchanged'>;
}

/* The problems a process holds for a file, as a whole-project pull left them. `fresh` is false for a file the process found unchanged. */
interface WorkspaceProblemsReport {
    server: string;
    uri: string;
    diagnostics: Diagnostic[];
    fresh: boolean;
}

/* A merged answer: items of several processes, each with the one that made it. */
interface ServerReply {
    result: unknown;
    server: string;
    version: number;
    /* Set when the result is a list of items from more than one process. */
    itemServers?: string[];
}

type Expired = 'expired';

/* What a sidecar of code actions will offer, which is known before it starts. */
const SIDECAR_ACTION_OPTIONS = {
    resolveProvider: true,
    codeActionKinds: ['quickfix', 'refactor', 'refactor.extract', 'refactor.inline', 'refactor.rewrite', 'refactor.move']
};

type Phase = 'stopped' | 'starting' | 'ready' | 'crashed';

/* The hierarchy follow-ups carry the item of an earlier answer, with no `textDocument` beside it; willSaveWaitUntil carries a reason. */
function requestOf(open: LspDocument, method: string, params: object): Promise<unknown> {
    const options = { cancelPrevious: false, timeoutMs: 0 };
    const { item } = params as { item: CallHierarchyItem };
    if (method === 'callHierarchy/incomingCalls') {
        return open.incomingCalls(item, options);
    }
    if (method === 'callHierarchy/outgoingCalls') {
        return open.outgoingCalls(item, options);
    }
    if (method === 'typeHierarchy/supertypes') {
        return open.supertypes(item as TypeHierarchyItem, options);
    }
    if (method === 'typeHierarchy/subtypes') {
        return open.subtypes(item as TypeHierarchyItem, options);
    }
    if (method === 'textDocument/willSaveWaitUntil') {
        return open.willSaveWaitUntil((params as { reason?: TextDocumentSaveReason }).reason ?? 1, options);
    }
    return open.request(method, params, options);
}

const LEVELS = ['error', 'warning', 'info', 'log', 'debug'] as const;

/* What tells a file apart: a server may escape more of the uri than the daemon does, and write a drive letter in either case. */
function fileKey(uri: string): string {
    const path = fileUriToPath(uri);

    return path === null ? uri : `${path.charAt(0).toUpperCase()}${path.slice(1)}`;
}

/* The name of an LSP `MessageType`, 1 to 5. */
export function levelOf(type: number): string {
    return LEVELS[type - 1] ?? 'log';
}

/* What a failure or a log line calls a process. */
export function titleOf(profile: ComponentProfile): string {
    return profile.title ?? profile.name;
}

/* What a process is told through `workspace/configuration`: its fixed settings with those of the project over them, for one document when a path says which. */
function configurationOf(profile: ComponentProfile, context: LaunchContext, path?: string): Record<string, unknown> | undefined {
    const own = profile.settings?.(context, path) ?? {};
    // A project with nothing to say leaves a server exactly as it was without these settings.
    if (Object.keys(own).length === 0) {
        return profile.configuration;
    }
    return { ...profile.configuration, ...own };
}

/* A section of the settings, `a.b` reaching into `a`, the way a client answers `workspace/configuration`. */
function sectionOf(configuration: Record<string, unknown>, section: string | undefined): unknown {
    if (section === undefined || section === '') {
        return configuration;
    }
    let value: unknown = configuration;
    for (const key of section.split('.')) {
        if (typeof value !== 'object' || value === null || !Object.hasOwn(value, key)) {
            return null;
        }
        value = (value as Record<string, unknown>)[key];
    }
    return value ?? null;
}

/*
 * The servers of one kind in one project: one process, or two for Vue. It starts when a document
 * needs it and an install exists, and goes when asked to stop. A process that ends by itself after
 * the kind had been ready for `STABLE_AFTER_MS` is started once more at once; any other end marks the
 * kind crashed, and only `restart` brings it back. The decision is made on the exit and never on a timer.
 */
export class LanguageServer {
    readonly kind: LanguageServerId;
    readonly projectId: string;
    readonly log = new LanguageLog();
    private readonly options: LanguageServerOptions;
    private readonly clock: LanguageClock;
    private readonly documents = new Map<string, SharedDocument>();
    private components: Component[] = [];
    private phase: Phase = 'stopped';
    private trace: TraceValue = 'off';
    private failure: string | undefined;
    private generation = 0;
    private launching = 0;
    private children = 0;
    private readyAt: number | null = null;
    private startPromise: Promise<void> | undefined;
    private cancelledStart: Promise<void> | undefined;
    private sidecarPromise: Promise<Component | null> | undefined;
    /* Why a sidecar did not start or ended, which keeps it from starting again until the kind does. */
    private sidecarFailure: string | undefined;
    /* What the processes of the last start were started with, which a change of the project's settings is laid over. */
    private context: LaunchContext | null = null;

    constructor(options: LanguageServerOptions) {
        this.options = options;
        this.kind = options.kind;
        this.projectId = options.projectId;
        this.clock = options.clock ?? realLanguageClock;
    }

    /* True from the moment a start begins until every process it made has exited, so storage it may read is not touched meanwhile. */
    get live(): boolean {
        return this.launching > 0 || this.children > 0;
    }

    private now(): number {
        return (this.options.now ?? Date.now)();
    }

    get state(): LanguageServerState {
        if (this.phase === 'ready' && this.components.some((component) => component.profile.sidecar !== true && component.progress.size > 0)) {
            return 'indexing';
        }
        return this.phase;
    }

    private get label(): string {
        return this.options.profile.components[0]?.title ?? this.kind;
    }

    get message(): string | undefined {
        return this.failure;
    }

    /* The hold on build code its last start read, which is what its processes run with; null before its first start read it. */
    get appliedBuildHeld(): boolean | null {
        return this.context?.buildHeld ?? null;
    }

    get traceValue(): TraceValue {
        return this.trace;
    }

    /* Kept across a restart of the processes; a start of the daemon begins at `off`. */
    async setTrace(value: TraceValue): Promise<void> {
        this.trace = value;

        await Promise.all(
            this.components
                .filter((component) => component.session.state === 'ready')
                .map(async (component) => {
                    try {
                        await component.session.setTrace(value);
                    } catch (error) {
                        this.log.push('host', `Could not set the trace of ${titleOf(component.profile)}: ${errorText(error)}`);
                    }
                })
        );
        this.notify();
    }

    get sidecars(): Array<{ name: string; title: string; state: 'idle' | 'starting' | 'ready' | 'crashed'; message?: string }> {
        return this.options.profile.components
            .filter((profile) => profile.sidecar === true)
            .map((profile) => {
                const component = this.components.find((candidate) => candidate.profile === profile);
                const title = titleOf(profile);
                if (this.sidecarFailure !== undefined) {
                    return { name: profile.name, title, state: 'crashed', message: this.sidecarFailure };
                }
                return { name: profile.name, title, state: component === undefined ? 'idle' : component.session.state === 'ready' ? 'ready' : 'starting' };
            });
    }

    get documentCount(): number {
        return this.documents.size;
    }

    /* The capabilities of each process once it answered its handshake, by the name of the process. */
    get capabilities(): Record<string, unknown> | undefined {
        if (this.phase !== 'ready' && this.phase !== 'starting') {
            return undefined;
        }
        const ready = this.components.filter((component) => component.session.state === 'ready');
        return ready.length === 0 ? undefined : Object.fromEntries(ready.map((component) => [component.profile.name, component.session.capabilities]));
    }

    /* What the processes registered to hear about when files change on disk. */
    watchedFiles(): FileSystemWatcher[] {
        return this.components.filter((component) => component.session.state === 'ready').flatMap((component) => component.session.watchedFiles());
    }

    /* Tells each process the changes its own patterns name. */
    async filesChanged(changes: readonly FileChange[]): Promise<void> {
        await Promise.all(
            this.components.map(async (component) => {
                if (component.session.state !== 'ready') {
                    return;
                }
                const watchers = component.session.watchedFiles();
                const named = changes.filter((change) => watchesFile(watchers, this.options.folder, change.path, change.type));
                if (named.length === 0) {
                    return;
                }
                try {
                    await component.session.didChangeWatchedFiles(named.map((change) => ({ uri: pathToFileUri(change.path), type: change.type })));
                } catch (error) {
                    this.log.push('host', `Could not tell the server about changed files: ${errorText(error)}`);
                }
            })
        );
    }

    async pullNow(document: SharedDocument): Promise<void> {
        await Promise.all(this.components.map((component) => this.pull(component, document)));
    }

    /* The processes that have the document open and push what they find rather than being asked, by name. */
    pushers(document: SharedDocument): string[] {
        return this.components
            .filter(
                (component) =>
                    component.profile.sidecar !== true && component.profile.pullDiagnostics !== true && component.documents.has(document.absolutePath)
            )
            .map((component) => component.profile.name);
    }

    readsSettings(): boolean {
        return this.options.profile.components.some((component) => component.settings !== undefined);
    }

    serves(languageId: string): boolean {
        const id = lspLanguageId(languageId);
        return this.options.profile.components.some((component) => component.languages.includes(id));
    }

    attach(document: SharedDocument): void {
        this.documents.set(document.absolutePath, document);
        if (this.phase === 'ready') {
            this.openInComponents(document);
            return;
        }
        void this.ensureStarted();
    }

    async detach(document: SharedDocument): Promise<void> {
        this.documents.delete(document.absolutePath);
        await Promise.all(
            this.components.map(async (component) => {
                const open = component.documents.get(document.absolutePath);
                component.documents.delete(document.absolutePath);
                component.pulls.get(document.absolutePath)?.();
                component.pulls.delete(document.absolutePath);
                await open?.close().catch((error) => this.log.push('host', errorText(error)));
            })
        );
    }

    /*
     * Starts the processes when a document waits for them and the kind is installed; nothing happens
     * otherwise, and a crashed kind stays crashed. Callers share the start that is under way, unless a stop canceled
     * it: that one ends without a spawn, so a caller after the stop starts again once it settled.
     */
    ensureStarted(): Promise<void> {
        const previous = this.startPromise;

        if (previous !== undefined && previous !== this.cancelledStart) {
            return previous;
        }

        const generation = this.generation;
        const promise = (previous === undefined ? this.begin(generation) : previous.catch(() => undefined).then(() => this.begin(generation))).finally(() => {
            if (this.startPromise === promise) {
                this.startPromise = undefined;
            }
        });
        this.startPromise = promise;

        return promise;
    }

    private async begin(generation: number): Promise<void> {
        if (generation !== this.generation || this.phase !== 'stopped' || this.documents.size === 0 || !(await this.options.isInstalled())) {
            return;
        }
        // A stop that came while the install was looked up wins.
        if (generation !== this.generation || this.phase !== 'stopped' || this.documents.size === 0) {
            return;
        }
        await this.start();
    }

    async change(document: SharedDocument, changes: readonly ContentChange[]): Promise<void> {
        await Promise.all(
            this.components.map(async (component) => {
                const open = component.documents.get(document.absolutePath);
                if (!open) {
                    return;
                }
                try {
                    await open.applyChanges(changes);
                    this.schedulePulls(component, document, open);
                } catch (error) {
                    this.log.push('host', `Could not forward a change of ${document.storedPath}: ${errorText(error)}`);
                }
            })
        );
    }

    /* Tells each ready process that has the document open a save is coming; `open.willSave` sends only to a server that asked. */
    async willSave(document: SharedDocument, reason: TextDocumentSaveReason): Promise<void> {
        await this.eachOpen(document, `a save of ${document.storedPath}`, (open) => open.willSave(reason));
    }

    /* Tells them the file is on disk with the text they hold; `open.save` sends only to a server that asked. */
    async saved(document: SharedDocument): Promise<void> {
        await this.eachOpen(document, `the save of ${document.storedPath}`, (open) => open.save());
    }

    private async eachOpen(document: SharedDocument, what: string, run: (open: LspDocument) => Promise<void>): Promise<void> {
        if (this.phase !== 'ready') {
            return;
        }

        await Promise.all(
            this.components
                .filter((component) => component.profile.sidecar !== true)
                .map(async (component) => {
                    const open = component.documents.get(document.absolutePath);

                    if (!open) {
                        return;
                    }

                    try {
                        await run(open);
                    } catch (error) {
                        this.log.push('host', `Could not tell ${titleOf(component.profile)} about ${what}: ${errorText(error)}`);
                    }
                })
        );
    }

    /*
     * Asks each ready process that offers workspace diagnostics for the problems of every file. Full
     * reports of files nobody has open go out through `workspaceReport` as they come in; what the
     * asker gets back is everything the pull touched, including files the process found unchanged.
     */
    async workspaceProblems(): Promise<{ servers: string[]; files: number; reports: WorkspaceProblemsReport[] }> {
        const servers: string[] = [];
        const reports: WorkspaceProblemsReport[] = [];
        let files = 0;

        if (this.phase !== 'ready') {
            return { servers, files, reports };
        }

        await Promise.all(
            this.components
                .filter((component) => component.profile.sidecar !== true && component.session.supports('workspace/diagnostic'))
                .map(async (component) => {
                    try {
                        component.workspacePull ??= this.pullWorkspace(component).finally(() => {
                            component.workspacePull = undefined;
                        });

                        const pull = await component.workspacePull;

                        servers.push(component.profile.name);
                        files += pull.files;

                        for (const [uri, kind] of pull.touched) {
                            reports.push({
                                server: component.profile.name,
                                uri,
                                diagnostics: component.workspace.get(uri)?.diagnostics ?? [],
                                fresh: kind === 'full'
                            });
                        }
                    } catch (error) {
                        this.log.push('host', `${titleOf(component.profile)} could not report the problems of the project: ${errorText(error)}`);
                    }
                })
        );

        return { servers, files, reports };
    }

    /*
     * What the last whole-project pull of each ready process left, without asking anything. `pulled` is
     * false while a process that offers workspace diagnostics never had a pull, which a person starts.
     */
    cachedWorkspaceProblems(): { servers: string[]; pulled: boolean; reports: WorkspaceProblemsReport[] } {
        const servers: string[] = [];
        const reports: WorkspaceProblemsReport[] = [];
        let pulled = true;

        if (this.phase !== 'ready') {
            return { servers, pulled: false, reports };
        }

        for (const component of this.components) {
            if (component.profile.sidecar === true || !component.session.supports('workspace/diagnostic')) {
                continue;
            }

            servers.push(component.profile.name);
            pulled &&= component.workspacePulled;

            for (const [uri, entry] of component.workspace) {
                reports.push({ server: component.profile.name, uri, diagnostics: entry.diagnostics, fresh: false });
            }
        }

        return { servers, pulled, reports };
    }

    private async pullWorkspace(component: Component): Promise<WorkspacePull> {
        const touched = new Map<string, 'full' | 'unchanged'>();
        const name = component.profile.name;
        const handle = (item: WorkspaceDocumentDiagnosticReport): void => {
            // A process that is being stopped may still stream reports, after its problems were taken back.
            if (!this.components.includes(component)) {
                return;
            }

            const document = this.documentByUri(item.uri);

            // A document of the process has its own push or pull, which is newer.
            if (document !== undefined && component.documents.has(document.absolutePath)) {
                return;
            }

            if (item.kind === 'unchanged') {
                if (component.workspace.has(item.uri)) {
                    touched.set(item.uri, 'unchanged');
                }

                return;
            }

            const had = (component.workspace.get(item.uri)?.diagnostics.length ?? 0) > 0;

            component.workspace.set(item.uri, { ...(item.resultId === undefined ? {} : { resultId: item.resultId }), diagnostics: item.items });
            touched.set(item.uri, 'full');

            // An empty report is only news when it takes problems away.
            if (item.items.length > 0 || had) {
                this.options.hooks.workspaceReport(this, name, item.uri, item.items);
            }
        };
        const previous = [...component.workspace].flatMap(([uri, entry]) => (entry.resultId === undefined ? [] : [{ uri, value: entry.resultId }]));
        const report = await component.session.workspaceDiagnostics(previous, undefined, {
            timeoutMs: 0,
            onPartialResult: (value) => (value as WorkspaceDiagnosticReport).items?.forEach(handle)
        });

        report.items.forEach(handle);
        component.workspacePulled = true;

        return { files: [...touched.values()].filter((kind) => kind === 'full').length, touched };
    }

    canAnswer(document: SharedDocument, method: string, params?: object, hint?: string): boolean {
        if (this.phase !== 'ready') {
            return false;
        }
        const answers = this.orderFor(document, method, params ?? {}, hint).some((component) => {
            const open = component.documents.get(document.absolutePath);
            return open !== undefined && component.session.supports(method, open);
        });
        return answers || (hint === undefined && this.sidecarFor(document, method, params ?? {}) !== undefined);
    }

    hasComponent(name: string): boolean {
        return this.options.profile.components.some((component) => component.name === name);
    }

    /* What the document may ask: by method, the options of the first process that supports it. */
    providers(document: SharedDocument, methods: readonly string[]): Record<string, unknown> {
        const result: Record<string, unknown> = {};
        for (const component of this.orderFor(document, '', undefined)) {
            const open = component.documents.get(document.absolutePath);
            if (!open) {
                continue;
            }
            for (const method of methods) {
                const options = component.session.providerOptions(method, open);
                if (options !== undefined && !(method in result) && component.session.state === 'ready') {
                    result[method] = options;
                }
            }
        }
        // The sidecar has not started yet when it is first asked, so what it will offer is known from what it is for.
        if (methods.includes('textDocument/codeAction') && this.sidecarFor(document, 'textDocument/codeAction', {}) !== undefined) {
            return mergeProviders([result, { 'textDocument/codeAction': SIDECAR_ACTION_OPTIONS }]);
        }
        return result;
    }

    /*
     * Asks the process that answers `method` for this document: the one a resolve names, else the
     * first of the Vue pair that supports it. Concurrent clients never cancel each other, so
     * superseding is the client's.
     */
    async request(document: SharedDocument, method: string, params: object, hint?: string): Promise<ServerReply> {
        this.requireReady();
        const sidecar = hint === undefined ? this.sidecarFor(document, method, params) : undefined;
        if (sidecar === undefined) {
            return this.requestProcess(document, method, params, hint);
        }
        const [main, extra] = await Promise.allSettled([this.requestProcess(document, method, params), this.askSidecar(sidecar, document, method, params)]);
        if (extra.status === 'rejected') {
            this.log.push('host', `The sidecar failed ${method}: ${errorText(extra.reason)}`);
        }
        if (extra.status === 'rejected' || extra.value === null) {
            if (main.status === 'rejected') {
                throw main.reason;
            }
            return main.value;
        }
        if (main.status === 'rejected') {
            return extra.value;
        }
        const merged = mergeCodeActions({ server: main.value.server, result: main.value.result }, { server: extra.value.server, result: extra.value.result });
        return { ...main.value, result: merged.result, itemServers: merged.itemServers };
    }

    private requireReady(): void {
        if (this.phase !== 'ready') {
            throw new LspError(`The ${this.label} language server is ${this.state}`, ErrorCodes.ServerNotInitialized);
        }
    }

    private async requestProcess(document: SharedDocument, method: string, params: object, hint?: string): Promise<ServerReply> {
        for (const component of this.orderFor(document, method, params, hint)) {
            const open = component.documents.get(document.absolutePath);
            if (open && component.session.supports(method, open)) {
                const result = await requestOf(open, method, params);
                return { result, server: component.profile.name, version: open.version };
            }
        }
        throw new LspError(`No ${this.label} server answers ${method} for this document`, ErrorCodes.MethodNotFound);
    }

    /* The sidecar that should be asked for this: code actions for a document it serves, when a person is after fixes or refactors and it has not failed. */
    private sidecarFor(document: SharedDocument, method: string, params: object): ComponentProfile | undefined {
        if (method !== 'textDocument/codeAction' || this.sidecarFailure !== undefined || this.phase !== 'ready') {
            return undefined;
        }
        const only = (params as { context?: { only?: string[] } }).context?.only ?? [];
        // Organize imports and the like are the native server's own, and not worth starting a second process for.
        if (only.length > 0 && !only.some((kind) => kind === '' || kind.startsWith('quickfix') || kind.startsWith('refactor'))) {
            return undefined;
        }
        return this.options.profile.components.find(
            (profile) => profile.sidecar === true && componentServes(profile, document.languageId, document.storedPath)
        );
    }

    /*
     * The answer of the sidecar, started with the first call and kept in step with the documents after
     * that. Null when it did not answer in time (the first call allows for the start), failed or could
     * not start; the others' answer then stands alone.
     */
    private async askSidecar(profile: ComponentProfile, document: SharedDocument, method: string, params: object): Promise<ServerReply | null> {
        const cold = !this.components.some((component) => component.profile === profile && component.session.state === 'ready');
        const answer = (async (): Promise<ServerReply | null> => {
            const component = await this.ensureSidecar(profile);
            const open = component?.documents.get(document.absolutePath);
            if (!component || !open || !component.session.supports(method, open)) {
                return null;
            }
            const result = await requestOf(open, method, params);
            return { result, server: profile.name, version: open.version };
        })();
        const deadline = cold ? SIDECAR_START_DEADLINE_MS : MERGE_DEADLINE_MS;
        const outcome = await this.beforeDeadline(answer, deadline);
        if (outcome === 'expired') {
            this.log.push('host', `${titleOf(profile)} did not answer ${method} within ${deadline / 1000} seconds and was left out`);
            // A late answer is dropped, and a failure of it is the log's.
            answer.catch((error) => this.log.push('host', errorText(error)));
            return null;
        }
        return outcome;
    }

    private async beforeDeadline<T>(answer: Promise<T>, ms: number): Promise<T | Expired> {
        let cancel = (): void => undefined;
        const expired = new Promise<Expired>((resolve) => {
            cancel = this.clock.set(() => resolve('expired'), ms);
        });
        try {
            return await Promise.race([answer, expired]);
        } finally {
            cancel();
        }
    }

    /*
     * Asks each running process what it would change before files move, are made or are deleted, one after the
     * other, and hands every edit to `apply` before the next process is asked, since each one worked from the
     * text as it was. A process that is slow, fails or takes none of the files is left out; an `apply` that fails ends it all.
     */
    async willRenameFiles(files: readonly RenamedFile[], apply: (edit: WorkspaceEdit) => Promise<void>): Promise<void> {
        await this.askBefore('workspace/willRenameFiles', 'a rename', (session) => session.willRenameFiles(files), apply);
    }

    async willCreateFiles(files: readonly CreatedFile[], apply: (edit: WorkspaceEdit) => Promise<void>): Promise<void> {
        await this.askBefore('workspace/willCreateFiles', 'a new file', (session) => session.willCreateFiles(files), apply);
    }

    async willDeleteFiles(files: readonly DeletedFile[], apply: (edit: WorkspaceEdit) => Promise<void>): Promise<void> {
        await this.askBefore('workspace/willDeleteFiles', 'a delete', (session) => session.willDeleteFiles(files), apply);
    }

    /* Tells each running process which files moved, those its filters take. */
    async didRenameFiles(files: readonly RenamedFile[]): Promise<void> {
        await this.tell('renamed', (session) => session.didRenameFiles(files));
    }

    async didCreateFiles(files: readonly CreatedFile[]): Promise<void> {
        await this.tell('created', (session) => session.didCreateFiles(files));
    }

    async didDeleteFiles(files: readonly DeletedFile[]): Promise<void> {
        await this.tell('deleted', (session) => session.didDeleteFiles(files));
    }

    private async askBefore(
        method: string,
        what: string,
        ask: (session: LspSession) => Promise<WorkspaceEdit | null>,
        apply: (edit: WorkspaceEdit) => Promise<void>
    ): Promise<void> {
        for (const component of [...this.components]) {
            // A sidecar answers code actions only, and does not watch the files of a project, so its answer would rest on text that is out of date.
            if (component.session.state !== 'ready' || component.profile.sidecar === true) {
                continue;
            }
            const answer = ask(component.session);
            const title = titleOf(component.profile);
            let edit: WorkspaceEdit | null | 'expired';
            try {
                edit = await this.beforeDeadline(answer, WILL_RENAME_DEADLINE_MS);
            } catch (error) {
                this.log.push('host', `${title} could not say what ${what} changes: ${errorText(error)}`);
                continue;
            }
            if (edit === 'expired') {
                this.log.push('host', `${title} did not answer ${method} within ${WILL_RENAME_DEADLINE_MS / 1000} seconds and was left out`);
                answer.catch(() => undefined);
                continue;
            }
            if (edit !== null) {
                await apply(edit);
            }
        }
    }

    private async tell(what: string, send: (session: LspSession) => Promise<void>): Promise<void> {
        await Promise.all(
            this.components.map(async (component) => {
                if (component.session.state !== 'ready' || component.profile.sidecar === true) {
                    return;
                }
                try {
                    await send(component.session);
                } catch (error) {
                    this.log.push('host', `Could not tell the server about ${what} files: ${errorText(error)}`);
                }
            })
        );
    }

    /* Runs a server command for this document, on the process that offered it (`hint`) or the first that supports commands. */
    async executeCommand(document: SharedDocument, command: string, args: unknown[] | undefined, hint?: string): Promise<{ result: unknown; server: string }> {
        this.requireReady();
        for (const component of this.orderFor(document, 'workspace/executeCommand', {}, hint)) {
            if (component.documents.has(document.absolutePath) && component.session.supports('workspace/executeCommand')) {
                const result = await component.session.executeCommand(command, args, { timeoutMs: 0 });
                return { result, server: component.profile.name };
            }
        }
        throw new LspError(`No ${this.label} server runs commands for this document`, ErrorCodes.MethodNotFound);
    }

    /*
     * The project's SQL settings changed: each running process that reads them is told the new ones,
     * and the next start takes them as well. A process that is not up yet gets them with its handshake.
     */
    async reconfigure(sql: ProjectSqlSettings | null): Promise<void> {
        if (this.context !== null) {
            this.context = { ...this.context, sql };
        }
        const context = this.context;
        if (context === null) {
            return;
        }
        await Promise.all(
            this.components.map(async (component) => {
                const configuration = configurationOf(component.profile, context);
                if (component.profile.settings === undefined || configuration === undefined || component.session.state !== 'ready') {
                    return;
                }
                try {
                    await component.session.setConfiguration(configuration);
                } catch (error) {
                    this.log.push('host', `Could not tell the server its new settings: ${errorText(error)}`);
                }
            })
        );
    }

    /* A person's restart, the only way out of crashed. */
    async restart(): Promise<void> {
        await this.stop();
        await this.startPromise;
        this.failure = undefined;
        this.notify();
        await this.ensureStarted();
    }

    /* Ends the processes and leaves the documents attached, for a restart or for the project going. */
    async stop(): Promise<void> {
        this.generation++;
        this.cancelledStart = this.startPromise;
        this.sidecarPromise = undefined;
        const components = this.components;
        this.components = [];
        this.phase = 'stopped';
        for (const component of components) {
            this.clearWorkspaceReports(component);
            component.documents.clear();
        }
        this.options.hooks.watching(this);
        // The Vue server first, since it leans on the TypeScript one.
        for (const component of [...components].reverse()) {
            await this.shutdown(component);
        }
        this.notify();
    }

    private async start(): Promise<void> {
        this.launching++;

        try {
            await this.launch();
        } finally {
            this.launching--;
        }
    }

    private async launch(): Promise<void> {
        const generation = ++this.generation;
        this.phase = 'starting';
        this.failure = undefined;
        this.notify();
        this.sidecarFailure = undefined;
        await this.options.beforeSpawn?.();

        if (generation !== this.generation) {
            return;
        }

        // The hold is read after the last await of the start, so one a person set while it read its configuration is what it spawns with.
        const context: LaunchContext = { ...(await this.launchContext()), buildHeld: this.options.buildHeld?.() === true };
        const build = this.options.profile.runsBuildCode;

        // A kind that cannot turn building off does not start under the hold, as when it was kept off at open.
        if (context.buildHeld && build !== undefined && build.off === undefined) {
            this.phase = 'stopped';
            this.notify();

            return;
        }

        this.context = context;
        try {
            for (const profile of this.options.profile.components.filter((candidate) => candidate.sidecar !== true)) {
                if (generation !== this.generation) {
                    return;
                }
                const component = this.spawnComponent(profile, context, generation);
                this.components.push(component);
                if (profile.name === 'vue') {
                    const typescript = this.components.find((candidate) => candidate.profile.name === 'typescript');
                    if (typescript) {
                        component.subscriptions.push(bridgeVueTypeScript(component.session, typescript.session));
                    }
                }
                await this.withinHandshake(component.session.initialize(), profile);
            }
            if (generation !== this.generation) {
                return;
            }
            this.phase = 'ready';
            this.readyAt = this.now();
            this.notify();
            // Settings that changed while the handshake ran reached no process yet.
            if (this.context !== context) {
                void this.reconfigure(this.context?.sql ?? null);
            }
            for (const document of this.documents.values()) {
                this.openInComponents(document);
            }
        } catch (error) {
            // A stop that came while the handshake ran closed the connection under it, which is no crash.
            if (generation === this.generation) {
                await this.fail(`The ${this.label} language server did not start: ${errorText(error)}`);
            }
        }
    }

    private async launchContext(): Promise<LaunchContext> {
        const { folder, exists } = this.options;
        const installDirectory = this.options.installDirectory();
        const ownTypescript = this.options.ownTypescript !== false;
        return {
            installDirectory,
            projectFolder: folder,
            typescriptLib: ownTypescript ? await resolveTypescriptLib(folder, installDirectory, exists) : pinnedTypescriptLib(installDirectory),
            native: this.options.native?.() ?? null,
            sql: this.readsSettings()
                ? await (this.options.sqlSettings?.() ?? Promise.resolve(null)).catch((error: unknown) => {
                      this.log.push('host', `Could not work out the SQL settings of the project: ${errorText(error)}`);
                      return null;
                  })
                : null,
            typescriptExecutable: !this.options.profile.components.some((component) => component.native)
                ? ''
                : ownTypescript
                  ? await resolveNativeTypescript(folder, installDirectory, {
                        exists,
                        readText: this.options.readText ?? ((path) => readFile(path, 'utf8').catch(() => null)),
                        realPath: this.options.realPath ?? realpath
                    })
                  : pinnedNativeTypescript(installDirectory),
            ...(this.options.profile.components.some((component) => component.cargoManifests)
                ? { cargoManifests: topmostManifests(await findManifests(folder, 'Cargo.toml', CARGO_DEPTH)) }
                : {})
        };
    }

    /* A server that never answers its handshake would leave the kind starting for good. */
    private async withinHandshake(handshake: Promise<unknown>, profile: ComponentProfile): Promise<void> {
        if ((await this.beforeDeadline(handshake, INITIALIZE_TIMEOUT_MS)) === 'expired') {
            throw new Error(`the ${titleOf(profile)} process did not answer within ${INITIALIZE_TIMEOUT_MS / 1000} seconds`);
        }
    }

    /* Starts the sidecar, or joins the start under way. Null when it cannot start, which is remembered until the kind starts again. */
    private ensureSidecar(profile: ComponentProfile): Promise<Component | null> {
        const running = this.components.find((component) => component.profile === profile && component.session.state === 'ready');
        if (running) {
            return Promise.resolve(running);
        }
        if (this.sidecarPromise === undefined) {
            const starting: Promise<Component | null> = this.startSidecar(profile).finally(() => {
                if (this.sidecarPromise === starting) {
                    this.sidecarPromise = undefined;
                }
            });
            this.sidecarPromise = starting;
        }
        return this.sidecarPromise;
    }

    private async startSidecar(profile: ComponentProfile): Promise<Component | null> {
        const generation = this.generation;
        if (this.phase !== 'ready' || this.sidecarFailure !== undefined) {
            return null;
        }
        const { folder, exists, ownTypescript } = this.options;
        const installDirectory = this.options.installDirectory();
        const context: LaunchContext = {
            installDirectory,
            projectFolder: folder,
            typescriptLib:
                ownTypescript === false
                    ? pinnedTypescriptLib(installDirectory, profile.sdkPackage)
                    : await resolveTypescriptLib(folder, installDirectory, exists, profile.sdkPackage),
            typescriptExecutable: ''
        };
        if (generation !== this.generation) {
            return null;
        }
        this.notify();
        const component = this.spawnComponent(profile, context, generation);
        this.components.push(component);
        this.notify();
        try {
            await this.withinHandshake(component.session.initialize(), profile);
        } catch (error) {
            if (generation === this.generation) {
                this.dropSidecar(component, `The ${titleOf(profile)} process did not start: ${errorText(error)}`);
            }
            return null;
        }
        if (generation !== this.generation) {
            return null;
        }
        for (const document of this.documents.values()) {
            this.openInComponents(document, [component]);
        }
        this.notify();
        return component;
    }

    /* A sidecar that failed or ended is let go of, and stays away until the kind starts again; the kind itself carries on. */
    private dropSidecar(component: Component, message: string): void {
        if (!this.components.includes(component)) {
            return;
        }
        this.components = this.components.filter((candidate) => candidate !== component);
        component.documents.clear();
        this.release(component);
        void this.end(component);
        this.sidecarFailure = message;
        this.log.push('host', message);
        this.notify();
    }

    private spawnComponent(profile: ComponentProfile, context: LaunchContext, generation: number): Component {
        const { runtime } = this.options;
        const own = profile.native ? context.typescriptExecutable : (profile.program?.(context) ?? profile.command);
        const env = { ...profile.env, ...(context.buildHeld === true ? this.options.profile.runsBuildCode?.env : {}) };
        const child = this.options.spawn(
            own === undefined
                ? {
                      command: runtime.command,
                      args: [...runtime.args, `${context.installDirectory}/node_modules/${profile.entry}`, ...profile.args(context)],
                      cwd: this.options.folder,
                      env: { ...runtime.env, ...env }
                  }
                : { command: own, args: profile.args(context), cwd: this.options.folder, env }
        );
        const rootUri = pathToFileUri(this.options.folder);
        const configuration = configurationOf(profile, context);
        const session = new LspSession(child.transport, {
            rootUri,
            workspaceFolders: [{ uri: rootUri, name: basename(this.options.folder) }],
            initializationOptions: initializationOptionsOf(this.options.profile, profile, context),
            clientInfo: { name: 'ruimte' },
            snippetSupport: true,
            resourceOperations: ['create', 'rename', 'delete'],
            insertTextModes: [1, 2],
            completionItemDefaults: ['commitCharacters', 'editRange', 'insertTextFormat', 'insertTextMode'],
            ...(configuration === undefined ? {} : { configuration }),
            ...(profile.settings === undefined
                ? {}
                : {
                      onConfiguration: (item: ConfigurationItem) => {
                          const path = item.scopeUri === undefined ? undefined : (fileUriToPath(item.scopeUri) ?? undefined);
                          return sectionOf(configurationOf(profile, this.context ?? context, path) ?? {}, item.section);
                      }
                  }),
            onApplyEdit: (params) => this.options.hooks.applyEdit(this, params),
            trace: this.trace,
            onLog: (params) => this.log.push('server', params.message, { source: 'log', level: levelOf(params.type) }),
            onTrace: (params) => this.log.push('server', params.verbose ? `${params.message}\n${params.verbose}` : params.message, { source: 'trace' }),
            onMessage: (params) => void this.options.hooks.message(this, profile, params, false),
            onShowMessage: (params) => this.options.hooks.message(this, profile, params, true),
            onShowDocument: (params) => this.options.hooks.showDocument(this, profile, params),
            timeoutMs: 0
        });
        const component: Component = {
            profile,
            child,
            session,
            documents: new Map(),
            progress: new Set(),
            subscriptions: [],
            pulls: new Map(),
            workspace: new Map(),
            workspacePulled: false,
            workspacePull: undefined
        };
        child.onStderr((text) => this.log.push('server', text, { source: 'stderr' }));
        component.subscriptions.push(
            session.onError((error) => this.log.push('host', errorText(error))),
            session.onProgress((params) => this.progressed(component, params)),
            session.onDiagnostics((params) => {
                const document = this.documentByUri(params.uri);
                // The diagnostics of the native server are the ones shown, so a sidecar's would only repeat or contradict them.
                if (document && profile.sidecar !== true) {
                    this.options.hooks.diagnostics(document, profile.name, params);
                }
            }),
            session.onCapabilitiesChanged(() => this.refreshed())
        );
        this.children++;
        void child.exited.then((exit) => {
            this.children--;
            this.exited(component, exit, generation);
        });

        return component;
    }

    private openInComponents(document: SharedDocument, only: readonly Component[] = this.components): void {
        for (const component of only) {
            // A sidecar that is still starting opens every document once it is up.
            if (
                component.session.state !== 'ready' ||
                !componentServes(component.profile, document.languageId, document.storedPath) ||
                component.documents.has(document.absolutePath)
            ) {
                continue;
            }
            try {
                component.documents.set(
                    document.absolutePath,
                    component.session.openDocument({
                        uri: document.uri,
                        languageId: lspLanguageId(document.languageId),
                        text: document.mirror.text,
                        version: document.version
                    })
                );
                void this.pull(component, document);
            } catch (error) {
                this.log.push('host', `Could not open ${document.storedPath}: ${errorText(error)}`);
            }
        }
        this.options.hooks.providers(document);
    }

    private orderFor(document: SharedDocument, method: string, params: unknown, hint?: string): Component[] {
        const named = (name: string): Component[] => this.components.filter((component) => component.profile.name === name);
        if (hint) {
            return named(hint);
        }
        if (this.kind === 'vue') {
            return vueServerOrder(method, document.mirror.text, params).flatMap(named);
        }
        // A sidecar answers only for what it was asked, by name, or through `askSidecar`.
        return this.components.filter((component) => component.profile.sidecar !== true);
    }

    private documentByUri(uri: string): SharedDocument | undefined {
        const key = fileKey(uri);
        for (const document of this.documents.values()) {
            if (fileKey(document.uri) === key) {
                return document;
            }
        }
        return undefined;
    }

    private progressed(component: Component, params: ProgressParams): void {
        const kind = (params.value as { kind?: string } | null)?.kind;
        const before = this.state;
        if (kind === 'begin') {
            component.progress.add(params.token);
        } else if (kind === 'end') {
            component.progress.delete(params.token);
        }
        if (this.state !== before) {
            this.notify();
        }
    }

    private refreshed(): void {
        this.options.hooks.watching(this);
        if (this.phase !== 'ready') {
            return;
        }
        for (const document of this.documents.values()) {
            this.options.hooks.providers(document);
            for (const component of this.components) {
                this.schedulePull(component, document);
            }
        }
    }

    /* The changed document is asked again, and with a server whose diagnostics reach across files every other document of it too. */
    private schedulePulls(component: Component, changed: SharedDocument, open: LspDocument): void {
        const acrossFiles = component.session.providerOptions('textDocument/diagnostic', open)?.interFileDependencies === true;
        for (const document of this.documents.values()) {
            if (document === changed || (acrossFiles && component.documents.has(document.absolutePath))) {
                this.schedulePull(component, document);
            }
        }
    }

    private schedulePull(component: Component, document: SharedDocument): void {
        if (!component.profile.pullDiagnostics) {
            return;
        }
        component.pulls.get(document.absolutePath)?.();
        component.pulls.set(
            document.absolutePath,
            this.clock.set(() => {
                component.pulls.delete(document.absolutePath);
                void this.pull(component, document);
            }, PULL_DELAY_MS)
        );
    }

    /* Asks a server that does not push for the diagnostics of the document as it stands, and reports them as a push would. */
    private async pull(component: Component, document: SharedDocument): Promise<void> {
        const open = component.documents.get(document.absolutePath);
        if (!open || !component.profile.pullDiagnostics || !component.session.supports('textDocument/diagnostic', open)) {
            return;
        }
        try {
            const report = await open.diagnostics(undefined, undefined, { timeoutMs: 0 });
            if (component.documents.get(document.absolutePath) !== open) {
                return;
            }
            if (report.kind === 'full') {
                this.options.hooks.diagnostics(document, component.profile.name, { uri: document.uri, version: open.version, diagnostics: report.items });
            }
            this.reportRelated(component, report.relatedDocuments);
        } catch (error) {
            // A request overtaken by a change or a newer request is not a failure.
            if (!(error instanceof StaleResultError) && !(error instanceof LspError && error.code === ErrorCodes.RequestCancelled)) {
                this.log.push('host', `Could not read the diagnostics of ${document.storedPath}: ${errorText(error)}`);
            }
        }
    }

    /* A report may carry the diagnostics of other documents; those the server has open are reported as if pulled for themselves. */
    private reportRelated(component: Component, related: Record<string, DocumentDiagnosticReport> | undefined): void {
        for (const [uri, report] of Object.entries(related ?? {})) {
            const document = this.documentByUri(uri);
            const open = document && component.documents.get(document.absolutePath);
            if (document && open && report.kind === 'full') {
                this.options.hooks.diagnostics(document, component.profile.name, { uri, version: open.version, diagnostics: report.items });
            }
        }
    }

    private exited(component: Component, exit: LanguageExit, generation: number): void {
        if (generation !== this.generation || !this.components.includes(component)) {
            return;
        }
        const reason = exit.error
            ? `could not run: ${exit.error}`
            : exit.signal
              ? `was stopped by ${exit.signal}`
              : `exited with code ${exit.code ?? 'unknown'}`;
        const said = this.log.last('server');
        const message = `The ${titleOf(component.profile)} language server ${reason}${said ? `: ${said}` : ''}`;
        // A person's own server, or a command that is not there, is no fault of Ruimte's to report.
        if (exit.error === undefined && SHIPPED_COMPONENTS.has(component.profile.name)) {
            reportHelperExit({
                helper: 'language-server',
                kind: component.profile.name,
                code: exit.code,
                signal: exit.signal,
                stderr: this.log.serverOutput()
            });
        }
        if (component.profile.sidecar === true) {
            this.dropSidecar(component, message);
        } else if (this.phase === 'ready' && this.readyAt !== null && this.now() - this.readyAt >= STABLE_AFTER_MS) {
            void this.recover(message);
        } else {
            void this.fail(message);
        }
    }

    /* A process that ran for a while and then ended: its kind starts again with the documents it holds, and a second end soon after is a crash. */
    private async recover(message: string): Promise<void> {
        this.teardown();
        this.phase = 'stopped';
        this.log.push('host', `${message}; starting it again`);
        await this.ensureStarted();
    }

    private async fail(message: string): Promise<void> {
        this.teardown();
        this.phase = 'crashed';
        this.failure = message;
        this.log.push('host', message);
        this.notify();
    }

    private teardown(): void {
        const components = this.components;
        this.components = [];
        this.generation++;
        this.readyAt = null;
        this.sidecarPromise = undefined;
        for (const component of components) {
            this.clearReports(component);
            component.documents.clear();
            this.release(component);
            void this.end(component);
        }
        this.options.hooks.watching(this);
        for (const document of this.documents.values()) {
            this.options.hooks.providers(document);
        }
    }

    /* What a process reported goes with it, so a crashed server leaves no problems behind in the clients. */
    private clearReports(component: Component): void {
        this.clearWorkspaceReports(component);

        for (const path of component.documents.keys()) {
            const document = this.documents.get(path);
            if (document) {
                this.options.hooks.diagnostics(document, component.profile.name, { uri: document.uri, diagnostics: [] });
            }
        }
    }

    /* The problems of a whole-project pull, in files nobody has open; closing a session clears only those of open documents. */
    private clearWorkspaceReports(component: Component): void {
        for (const [uri, entry] of component.workspace) {
            if (entry.diagnostics.length > 0) {
                this.options.hooks.workspaceReport(this, component.profile.name, uri, []);
            }
        }

        component.workspace.clear();
        component.workspacePulled = false;
    }

    private release(component: Component): void {
        for (const subscription of component.subscriptions) {
            subscription.dispose();
        }
        component.subscriptions = [];
        for (const cancel of component.pulls.values()) {
            cancel();
        }
        component.pulls.clear();
    }

    private async shutdown(component: Component): Promise<void> {
        await component.session.shutdown().catch((error) => this.log.push('host', errorText(error)));
        this.release(component);
        await this.end(component);
    }

    /* Asks the process to go, and kills it when it is still there after the grace. */
    private async end(component: Component): Promise<void> {
        component.child.kill('SIGTERM');
        await new Promise<void>((resolve) => {
            const cancel = this.clock.set(() => {
                component.child.kill('SIGKILL');
                resolve();
            }, STOP_GRACE_MS);
            void component.child.exited.then(() => {
                cancel();
                resolve();
            });
        });
    }

    private notify(): void {
        this.options.hooks.status(this);
    }
}
