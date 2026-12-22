/*
 * `createTestServer` of `@ruimte/extension/testing`: an extension's `server/index.ts` in the test's own process, on the
 * same `createServerApi` and policy as the machine, with memory for files, a clock the test turns and answers it scripts.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseExtensionActionInput } from '@ruimte/contracts/extension-actions';
import {
    EXTENSION_FILE_MAX_BYTES,
    EXTENSION_FIND_DEFAULT_LIMIT,
    EXTENSION_FIND_MAX_LIMIT,
    EXTENSION_TEXT_MAX_BYTES,
    extensionActionOutputToWire,
    extensionProjectPath,
    nodeDataProblem
} from '@ruimte/contracts/extension-client';
import { EXTENSION_PROBLEM_FILES, EXTENSION_PROBLEMS_PER_FILE, ExtensionProblemsReportSchema } from '@ruimte/contracts/extension-problems';
import { allowsProposed, extensionAgentKind, extensionRunRefusal, projectSettingKey, uiSourceName } from '@ruimte/contracts/extension-providers';
import { extensionChatFor } from '@ruimte/contracts/extension-results';
import type * as PublicServer from '../../../../packages/extension/server';
import type * as PublicTesting from '../../../../packages/extension/testing';
import {
    agentProviderDescribed,
    candidatesListed,
    composerTextRead,
    launchesListed,
    machineStartDescribed,
    referenceItemsListed,
    uiAnswerRead,
    uiSourceDescribed,
    type AgentProviderDescription,
    type UiSourceDescription
} from './descriptions.ts';
import { findsFile, isClosedToExtensions } from './file-rules.ts';
import {
    askRefusal,
    eventRefusal,
    permissionsOf,
    problemSourceRefusal,
    SendLimit,
    terminalProfileRefusal,
    terminalWriteRefusal,
    type Refusal
} from './policy.ts';
import { callHandler, cancelledAsk, createServerApi, MissingHandler, type KeyValues, type ServerCore, type ServerMessage } from './server-api.ts';
import { loadFresh } from './test-loader.ts';

type Result<Value> = PublicServer.Result<Value>;
type Json = PublicServer.Json;
type Ask = PublicTesting.TestAsk;
type Answers = PublicTesting.TestServerAnswers;
// What `server-api.ts` sends for a write and a find, which the machine reads with the ask schemas of `extension-host.ts`.
type FileWriteAsk = { projectId: string; path: string; text?: string; data?: string; replace?: boolean; version?: string };
type FileFindAsk = { projectId: string } & PublicServer.FindFiles;

const DURATION_UNITS: Readonly<Record<string, number>> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 };

export class TestRefusal extends Error {
    readonly code: PublicServer.ExtensionErrorCode;

    constructor(code: PublicServer.ExtensionErrorCode, message: string) {
        super(message);
        this.code = code;
    }
}

export function refusal(code: PublicServer.ExtensionErrorCode, message: string): Error {
    return new TestRefusal(code, message);
}

/* As it crosses the pipe to the machine and back, so a value JSON cannot carry fails here and not only in Ruimte. */
function wire<Value>(value: unknown): Value {
    return JSON.parse(JSON.stringify(value ?? null)) as Value;
}

function failure(code: PublicServer.ExtensionErrorCode, message: string): Result<never> {
    return { ok: false, error: { code, message } };
}

/* Answers `cancelled` once the signal aborts, as `ask` in the process of `server/` does. */
function abandoned(signal: AbortSignal): Promise<'abandoned'> {
    return new Promise((resolve) => {
        signal.addEventListener('abort', () => resolve('abandoned'), { once: true });
    });
}

function durationMs(duration: string | number): number {
    if (typeof duration === 'number') {
        return duration;
    }

    const match = /^(\d+)(ms|s|m|h)$/.exec(duration);

    if (match === null) {
        throw new TypeError(`advance takes milliseconds or something like 30s, 5m or 1h, not ${duration}`);
    }

    return Number(match[1]) * (DURATION_UNITS[match[2] as string] as number);
}

function tooManyProblems(file: unknown): boolean {
    const problems = (file as { problems?: unknown } | null)?.problems;

    return Array.isArray(problems) && problems.length > EXTENSION_PROBLEMS_PER_FILE;
}

type TestManifest = NonNullable<PublicTesting.TestServerOptions['manifest']> & { api?: number | string };

function manifestIn(folder: string): TestManifest {
    try {
        return JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8')) as TestManifest;
    } catch {
        return {};
    }
}

const TEST_PROJECT: PublicServer.ProjectInfo = { id: 'project-1', name: 'Project', folder: '/project' };

function memory(values: Record<string, unknown>, changed: () => void = () => undefined): KeyValues {
    return {
        get: async (key) => ({ ok: true, value: Object.hasOwn(values, key) ? wire(values[key]) : undefined }),
        set: async (key, value) => {
            // A key set to undefined crosses as none, as on the machine.
            if (value === undefined) {
                delete values[key];
            } else {
                values[key] = wire(value);
            }

            changed();

            return { ok: true, value: undefined };
        },
        delete: async (key) => {
            delete values[key];
            changed();

            return { ok: true, value: undefined };
        }
    };
}

const folders = new Set<string>();

/* Removes the data folder of every test server, which the test runtime does once the tests are done. */
export function removeTestFolders(): void {
    for (const folder of folders) {
        rmSync(folder, { recursive: true, force: true });
    }

    folders.clear();
}

/* What a test host reads of a test server it was handed, so the client's `machine` storage is the same keys `server/` keeps. */
export const machineStorageOf = new WeakMap<object, { values: Record<string, Json>; subscribe(listener: () => void): () => void }>();

/* The wire's `agents.start` back in the words of the API, as an answer reads it. */
function startOptions(start: {
    projectId: string;
    folder?: string;
    viewId?: string;
    beside?: string;
    prompt?: string;
    provider?: string;
    title?: string;
    hidden?: boolean;
}) {
    return {
        ...(start.projectId === '' ? {} : { project: { id: start.projectId } }),
        ...(start.folder === undefined ? {} : { folder: start.folder }),
        ...(start.hidden === true ? { hidden: true } : {}),
        ...(start.viewId === undefined ? {} : { view: { id: start.viewId } }),
        ...(start.beside === undefined ? {} : { near: [{ id: start.beside }] }),
        ...(start.prompt === undefined ? {} : { prompt: start.prompt }),
        ...(start.provider === undefined ? {} : { provider: start.provider }),
        ...(start.title === undefined ? {} : { title: start.title })
    };
}

interface Scheduled {
    every: number;
    due: number;
    run(): Promise<void>;
}

class TestMachine {
    readonly id: string;
    readonly storage: Record<string, Json>;
    readonly secrets: Record<string, string>;
    readonly emitted: { name: string; payload?: Json }[] = [];
    readonly storageListeners = new Set<() => void>();
    readonly asked: Ask[] = [];
    readonly languageServers: PublicServer.LanguageServer[] = [];
    readonly logs: string[] = [];
    readonly terminals: PublicTesting.TestTerminal[];
    readonly profiles = new Map<string, { title: string; icon?: string }>();
    readonly launchSources = new Map<string, { title: string; changes: number }>();
    readonly problemSources = new Map<string, string>();
    readonly machineSources = new Map<string, string>();
    readonly notificationChannels = new Map<string, string>();
    readonly uiSources = new Map<string, UiSourceDescription>();
    readonly agentProviders = new Map<string, AgentProviderDescription>();
    readonly references = new Map<string, string>();
    readonly slashCommands = new Map<string, string>();
    // The lines a machine source reported while it described a start, by the number it was asked under.
    readonly machineReports = new Map<number, string[]>();
    nextMachineStart = 1;
    readonly problems: { source: string; files: PublicServer.FileProblems[] }[] = [];
    readonly files: Record<string, string | Uint8Array>;
    readonly nodes: PublicServer.ExtensionNode[];
    readonly project: PublicServer.ProjectInfo;
    readonly core: ServerCore;
    // Why the machine would not run this extension at all, such as a proposed part in one a person installed.
    readonly notRun: string | null;

    private readonly permissions: ReadonlySet<string>;
    private readonly manifest: TestManifest & { id: string };
    private readonly proposedAllowed: boolean;
    private readonly answers: Answers;
    private readonly subscriptions = new Set<string>();
    private readonly tools = new Map<string, boolean>();
    private readonly scheduled: Scheduled[] = [];
    // The files and folders `files.watch` follows, by the number each asked under, as the path in the project.
    private readonly fileWatches = new Map<number, string>();
    private readonly fileVersions = new Map<string, number>();
    private readonly sends: SendLimit;
    private now = 0;

    constructor(options: PublicTesting.TestServerOptions, folder: string) {
        const manifest = { ...manifestIn(folder), ...options.manifest };

        // An author's own run is a dev link, where a proposed part works; a test names `installed` to see what a person gets.
        const provenance = options.provenance ?? 'dev-link';

        this.id = manifest.id ?? 'test.extension';
        this.manifest = { ...manifest, id: this.id };
        this.proposedAllowed = allowsProposed(provenance);
        this.notRun = extensionRunRefusal(this.manifest, provenance);
        this.project = { ...TEST_PROJECT, ...options.project };
        this.terminals = (options.terminals ?? []).map((terminal) => ({ openedBy: 'person', needsYou: false, written: [], ...terminal }));
        this.permissions = permissionsOf(manifest);
        this.answers = options.answers ?? {};
        this.storage = wire(options.storage ?? {});
        this.files = { ...options.files };
        this.nodes = (options.nodes ?? []).map((node) => wire({ title: node.type, data: null, dataVersion: 1, view: { id: 'view-1' }, ...node }));
        this.secrets = { ...options.secrets };
        this.sends = new SendLimit(() => this.now);
        // A folder of its own that exists, as the machine gives each extension, so two test servers share nothing.
        const dataFolder = mkdtempSync(join(tmpdir(), `ruimte-extension-test-${this.id}-`));

        folders.add(dataFolder);
        this.core = createServerApi({
            dataFolder,
            platform: process.platform,
            permissions: this.permissions,
            provides: this.manifest,
            proposedAllowed: this.proposedAllowed,
            ask: (method, args, signal) => this.ask(method, args, signal),
            clock: {
                every: (every, run) => {
                    this.scheduled.push({ every, due: this.now + every, run });
                }
            },
            send: (message) => this.said(message),
            storage: memory(this.storage, () => {
                for (const listener of [...this.storageListeners]) {
                    listener();
                }
            }),
            secrets: memory(this.secrets),
            log: {
                info: (message) => void this.logs.push(message),
                error: (message, error) =>
                    void this.logs.push(error === undefined ? message : `${message} ${error instanceof Error ? error.message : String(error)}`)
            }
        });
    }

    clockNow(): number {
        return this.now;
    }

    async advance(duration: string | number): Promise<void> {
        const until = this.now + durationMs(duration);

        for (let next = this.nextDue(until); next !== null; next = this.nextDue(until)) {
            this.now = next.due;
            next.due += next.every;
            await next.run();
        }

        this.now = until;
    }

    private nextDue(until: number): Scheduled | null {
        const due = this.scheduled.filter((task) => task.due <= until).sort((left, right) => left.due - right.due);

        return due[0] ?? null;
    }

    fire(name: string, payload: unknown): void {
        if (this.subscriptions.has(name)) {
            this.core.deliver(name, wire(payload));
        }
    }

    async runTool(id: string, input: object, context: PublicServer.AgentToolContext): Promise<string> {
        if (this.tools.get(id) !== true) {
            const missing = `No tool ${this.id}/${id}. tool_list says what there is`;

            throw new Error(this.tools.has(id) ? `${missing}. defineAgentTool needs the permission tools.provide in manifest.json` : missing);
        }

        const answer = await this.core.runTool(id, wire(input), wire(context));

        return typeof answer === 'string' ? answer : JSON.stringify(answer);
    }

    private said(message: ServerMessage): void {
        if (message.type === 'emit') {
            // Without a payload it sends none, as over the pipe; a client hears undefined.
            this.emitted.push(message.payload === undefined ? { name: message.name } : { name: message.name, payload: wire(message.payload) });
        } else if (message.type === 'tool') {
            // The machine lists a tool only with the permission, and says nothing of one without it.
            this.tools.set(message.name, this.permissions.has('tools.provide'));
        } else if (message.type === 'profile') {
            this.profiles.set(message.id, { title: message.title, ...(message.icon === undefined ? {} : { icon: message.icon }) });
        } else if (message.type === 'launchSource') {
            this.launchSources.set(message.id, { title: message.title, changes: 0 });
        } else if (message.type === 'launchesChanged') {
            const source = this.launchSources.get(message.source);

            if (source !== undefined) {
                source.changes += 1;
            }
        } else if (message.type === 'problemSource') {
            this.problemSources.set(message.id, message.title);
        } else if (message.type === 'machineSource') {
            this.machineSources.set(message.id, message.title);
        } else if (message.type === 'machineReport') {
            this.machineReports.get(message.run)?.push(message.line);
        } else if (message.type === 'notificationChannel') {
            this.notificationChannels.set(message.id, message.title);
        } else if (message.type === 'reference') {
            this.references.set(message.id, message.title);
        } else if (message.type === 'slashCommand') {
            this.slashCommands.set(message.name, message.description);
        } else if (message.type === 'uiSource') {
            const described = uiSourceDescribed(message.description, message.parameters);

            if (typeof described === 'string') {
                this.logs.push(`The UI source ${message.id} ${described}`);
            } else {
                this.uiSources.set(message.id, described);
            }
        } else if (message.type === 'agentProvider') {
            const described = agentProviderDescribed(message.description);

            if (typeof described === 'string') {
                this.logs.push(`The agent ${message.id} ${described}`);
            } else {
                this.agentProviders.set(message.id, described);
            }
        } else {
            const reason = eventRefusal(message.name, this.permissions);

            if (reason === null) {
                this.subscriptions.add(message.name);
            } else {
                this.logs.push(reason);
            }
        }
    }

    /*
     * What the host answers an ask, in its order: the permission, the input of an action, an answer at all, the sends of the
     * hour, then the answer. An input of the wrong shape throws, as the extension's own mistake.
     */
    private async ask(method: string, args: unknown[], signal?: AbortSignal): Promise<Result<unknown>> {
        if (signal?.aborted === true) {
            return cancelledAsk();
        }

        const refused = askRefusal(this.id, method, args, this.permissions);

        if (refused === null && method === 'action') {
            args = [args[0], args[1], this.actionInput(args[1] as PublicServer.MachineActionName, args[2])];
        }

        const [name, recorded] = this.named(method, args);
        const answered = refused === null ? this.answer(method, args, signal ?? new AbortController().signal) : Promise.resolve(this.refused(method, refused));
        // As the machine lets go of an ask the extension abandons: the call answers `cancelled` and records nothing.
        const result = await (signal === undefined ? answered : Promise.race([answered, abandoned(signal)]));

        if (result === 'abandoned') {
            return cancelledAsk();
        }

        // Letting go of a watch is the function `files.watch` answered, which a test sees as changes it no longer hears.
        if (method !== 'files.unwatch') {
            this.asked.push({ method: name, args: wire(recorded), result });
        }

        return result;
    }

    /* The key of a file of the project in `files`, or why the machine would not read it. */
    private fileKey(method: string, projectId: unknown, path: unknown): { key: string } | Result<never> {
        if (projectId !== this.project.id) {
            return this.refused(method, { code: 'not-found', message: `No project ${String(projectId)} on this machine` });
        }

        const full = extensionProjectPath(this.project.folder, String(path));

        if (full === null) {
            return this.refused(method, { code: 'outside-project', message: `${String(path)} is outside the project folder` });
        }

        return {
            key: full
                .slice(this.project.folder.length)
                .replace(/^[\\/]+/, '')
                .replaceAll('\\', '/')
        };
    }

    /* Starts at 1 for a file the test gave, and moves with every write, also one that removed the file. */
    private versionOf(key: string): string {
        return String(this.fileVersions.get(key) ?? 1);
    }

    private answerFiles(method: string, args: unknown[]): Result<unknown> {
        if (method === 'files.unwatch') {
            this.fileWatches.delete(Number(args[0]));

            return { ok: true, value: null };
        }

        if (method === 'files.write' || method === 'files.writeBytes') {
            return this.writeOwnFile(method, args[0] as FileWriteAsk);
        }

        if (method === 'files.find') {
            return this.findFiles(method, args[0] as FileFindAsk);
        }

        const at = this.fileKey(method, args[0], args[1]);

        if (!('key' in at)) {
            return at;
        }

        if (isClosedToExtensions(at.key)) {
            return this.refused(method, {
                code: 'refused',
                message: `${String(args[1])} is the state of a repository or of Ruimte, which no extension reads or writes`
            });
        }

        if (method === 'files.watch') {
            this.fileWatches.set(Number(args[2]), at.key);

            return { ok: true, value: null };
        }

        if (method === 'files.readText' || method === 'files.readBytes') {
            const contents = this.files[at.key];

            if (!Object.hasOwn(this.files, at.key) || contents === undefined) {
                return this.refused(method, { code: 'not-found', message: `No file ${String(args[1])} in the project` });
            }

            const version = this.versionOf(at.key);

            if (method === 'files.readBytes') {
                const bytes = typeof contents === 'string' ? new TextEncoder().encode(contents) : contents;

                return { ok: true, value: { data: Buffer.from(bytes).toString('base64'), version } };
            }

            return typeof contents === 'string'
                ? { ok: true, value: { text: contents, version } }
                : this.refused(method, { code: 'refused', message: `${String(args[1])} is not a text file` });
        }

        const under = at.key === '' ? '' : `${at.key}/`;
        const names = new Map<string, PublicServer.FileEntry['kind']>();

        for (const path of Object.keys(this.files)) {
            if (path.startsWith(under)) {
                const [name, ...deeper] = path.slice(under.length).split('/') as [string, ...string[]];

                names.set(name, deeper.length === 0 ? 'file' : 'directory');
            }
        }

        return {
            ok: true,
            value: [...names]
                .sort(([left, leftKind], [right, rightKind]) => (leftKind === rightKind ? left.localeCompare(right) : leftKind === 'directory' ? -1 : 1))
                .map(([name, kind]) => ({ path: `${this.project.folder}/${under}${name}`, name, kind }))
        };
    }

    /* A write of `server/` itself, held to what the machine holds it to. */
    private writeOwnFile(method: string, { projectId, path, text, data = '', replace, version }: FileWriteAsk): Result<unknown> {
        const contents = text ?? new Uint8Array(Buffer.from(data, 'base64'));
        const limit = typeof contents === 'string' ? EXTENSION_TEXT_MAX_BYTES : EXTENSION_FILE_MAX_BYTES;

        if (Buffer.byteLength(contents) > limit) {
            return this.refused(method, { code: 'limit', message: `One write carries at most ${limit} bytes` });
        }

        const at = this.fileKey(method, projectId, path);

        if (!('key' in at)) {
            return at;
        }

        if (isClosedToExtensions(at.key)) {
            return this.refused(method, { code: 'refused', message: `${path} is the state of a repository or of Ruimte, which no extension writes` });
        }

        if (version !== undefined && (!Object.hasOwn(this.files, at.key) || this.versionOf(at.key) !== version)) {
            return this.refused(method, { code: 'conflict', message: 'That file changed since it was read' });
        }

        if (text === undefined && replace !== true && version === undefined && Object.hasOwn(this.files, at.key)) {
            return this.refused(method, { code: 'exists', message: `${path} is already there` });
        }

        this.writeFile(at.key, contents);

        return { ok: true, value: { version: this.versionOf(at.key) } };
    }

    private findFiles(method: string, { projectId, folder = '.', globs, extensions, limit = EXTENSION_FIND_DEFAULT_LIMIT }: FileFindAsk): Result<unknown> {
        if (!Number.isInteger(limit) || limit < 1 || limit > EXTENSION_FIND_MAX_LIMIT) {
            this.logs.push(`${method} answered invalid-input: limit is a whole number from 1 to ${EXTENSION_FIND_MAX_LIMIT}`);

            throw new TypeError(`files.find takes a limit from 1 to ${EXTENSION_FIND_MAX_LIMIT}`);
        }

        const at = this.fileKey(method, projectId, folder);

        if (!('key' in at)) {
            return at;
        }

        const matched = Object.keys(this.files)
            .filter(findsFile({ folder: at.key, globs, extensions }))
            .sort();

        return { ok: true, value: { paths: matched.slice(0, limit), truncated: matched.length > limit } };
    }

    /* A change to a file of the project, told to every watch of it or of a folder above it with its path. */
    writeFile(path: string, contents: string | Uint8Array | null): void {
        if (contents === null) {
            delete this.files[path];
        } else {
            this.files[path] = contents;
        }

        this.fileVersions.set(path, Number(this.versionOf(path)) + 1);

        for (const [watch, watched] of [...this.fileWatches]) {
            if (watched === '' || watched === path || path.startsWith(`${watched}/`)) {
                this.core.fileChanged(watch, [path]);
            }
        }
    }

    private answerProblems(method: string, args: unknown[]): Result<unknown> {
        const [projectId, source, reported] = args as [unknown, string, unknown];
        const refused = problemSourceRefusal(this.manifest, String(source), this.proposedAllowed);

        if (refused !== null) {
            return this.refused(method, refused);
        }

        if (projectId !== this.project.id) {
            return this.refused(method, { code: 'not-found', message: `No project ${String(projectId)} on this machine` });
        }

        const held = this.problems.find((entry) => entry.source === source);

        if (method === 'problems.clear') {
            if (held !== undefined) {
                this.problems.splice(this.problems.indexOf(held), 1);
            }

            return { ok: true, value: null };
        }

        const limit = `A source reports at most ${EXTENSION_PROBLEMS_PER_FILE} problems per file and ${EXTENSION_PROBLEM_FILES} files at once`;

        if (Array.isArray(reported) && (reported.length > EXTENSION_PROBLEM_FILES || reported.some((file) => tooManyProblems(file)))) {
            return this.refused(method, { code: 'limit', message: limit });
        }

        const parsed = ExtensionProblemsReportSchema.safeParse(args);

        if (!parsed.success) {
            this.logs.push(`${method} answered invalid-input: ${parsed.error.issues[0]?.message ?? 'invalid'}`);

            throw new TypeError(`problems.report takes another shape: ${parsed.error.issues[0]?.message ?? 'invalid'}`);
        }

        if (!this.problemSources.has(source)) {
            return this.refused(method, { code: 'not-found', message: `${this.id} lists the problem source ${source} and did not define it` });
        }

        const files = new Map((held?.files ?? []).map((file) => [file.path, file]));

        for (const file of parsed.data[2]) {
            const at = this.fileKey(method, projectId, file.path);

            if (!('key' in at)) {
                return at;
            }

            if (file.problems.length === 0) {
                files.delete(at.key);
            } else {
                files.set(at.key, { path: at.key, problems: file.problems });
            }
        }

        if (files.size > EXTENSION_PROBLEM_FILES) {
            return this.refused(method, { code: 'limit', message: limit });
        }

        if (held === undefined) {
            this.problems.push({ source, files: [...files.values()] });
        } else {
            held.files = [...files.values()];
        }

        return { ok: true, value: null };
    }

    private actionInput(action: PublicServer.MachineActionName, input: unknown): unknown {
        const parsed = parseExtensionActionInput(action, wire(input));

        if (!parsed.ok) {
            this.logs.push(`action answered invalid-input: ${parsed.message}`);

            throw new TypeError(parsed.message);
        }

        return parsed.input;
    }

    private refused(method: string, { code, message }: Refusal): Result<never> {
        this.logs.push(`${method} answered ${code}: ${message}`);

        return failure(code, message);
    }

    private named(method: string, args: unknown[]): [Ask['method'], unknown[]] {
        if (method === 'action') {
            return ['machine.run', [{ id: args[0] }, args[1], args[2]]];
        }

        if (method === 'languages.add') {
            return ['languageServers.add', args];
        }

        if (method === 'canvas.nodes') {
            return [method, [{ id: args[0] }, ...(args[1] === undefined ? [] : [{ type: args[1] }])]];
        }

        if (method === 'canvas.update') {
            return [method, [{ id: args[0] }, { id: args[1] }, args[2]]];
        }

        if (method === 'agents.start') {
            return ['agents.start', [startOptions(args[0] as Parameters<typeof startOptions>[0])]];
        }

        if (method === 'terminals.open') {
            const { projectId, beside, ...rest } = args[0] as { projectId: string; beside?: string };

            return ['terminals.open', [{ project: { id: projectId }, ...rest, ...(beside === undefined ? {} : { near: [{ id: beside }] }) }]];
        }

        if (method === 'terminals.write' || method === 'terminals.read' || method === 'chats.read' || method === 'chats.send') {
            return [method, [{ id: args[0] }, ...args.slice(1)]];
        }

        // The number a watch asks under is the pipe's own.
        if (method === 'files.watch') {
            return [method, [{ id: args[0] }, args[1]]];
        }

        if (method.startsWith('files.') || method.startsWith('problems.')) {
            return [method as Ask['method'], [{ id: args[0] }, ...args.slice(1)]];
        }

        return [method as Ask['method'], args];
    }

    private async answer(method: string, args: unknown[], signal: AbortSignal): Promise<Result<unknown>> {
        if (method === 'canvas.nodes' || method === 'canvas.update') {
            return this.answerNodes(method, args);
        }

        if (method === 'languages.add') {
            this.languageServers.push(wire(args[0]));

            return { ok: true, value: null };
        }

        if (method === 'terminals.open') {
            return this.openTerminal(args[0] as { projectId: string; profile?: string; title?: string; cwd?: string });
        }

        if (method === 'terminals.write') {
            return this.writeTerminal(String(args[0]), String(args[1]));
        }

        if (method.startsWith('files.')) {
            return this.answerFiles(method, args);
        }

        if (method.startsWith('problems.')) {
            return this.answerProblems(method, args);
        }

        const answer = this.scripted(method, args, signal);

        if (answer === null) {
            return this.refused(method, { code: 'unavailable', message: `Nothing answers ${method} in this test. Give it under answers` });
        }

        if (method === 'chats.send') {
            const limited = this.sends.take(this.id, String(args[0]));

            if (limited !== null) {
                return this.refused(method, limited);
            }
        }

        try {
            const value = await answer();

            if (method === 'chats.list') {
                const seesStatus = this.permissions.has('agents.status');

                return { ok: true, value: wire((value as PublicServer.ChatSummary[]).map((chat) => extensionChatFor(chat, seesStatus))) };
            }

            return { ok: true, value: wire(method === 'agents.start' ? { nodeId: (value as PublicServer.NodeRef).id } : value) };
        } catch (e) {
            if (e instanceof TestRefusal) {
                return this.refused(method, { code: e.code, message: e.message });
            }

            return this.refused(method, { code: 'failed', message: e instanceof Error ? e.message : String(e) });
        }
    }

    /*
     * The machine of a test opens the terminal itself and keeps what it would: who opened it, the profile that starts
     * it and what that profile's `spawn` described, asked as the machine asks it once the session starts.
     */
    private async openTerminal(open: { projectId: string; profile?: string; title?: string; cwd?: string }): Promise<Result<unknown>> {
        const { profile, title, cwd } = open;
        const refused = profile === undefined ? null : terminalProfileRefusal(this.manifest, profile, this.proposedAllowed);

        if (refused !== null) {
            return this.refused('terminals.open', refused);
        }

        if (profile !== undefined && !this.profiles.has(profile)) {
            return this.refused('terminals.open', { code: 'not-found', message: `${this.id} lists the terminal profile ${profile} and did not define it` });
        }

        const id = `terminal-${this.terminals.length + 1}`;
        const terminal: PublicTesting.TestTerminal = {
            id,
            openedBy: 'extension',
            needsYou: false,
            written: [],
            ...(profile === undefined ? {} : { profile }),
            ...(title === undefined ? {} : { title }),
            ...(cwd === undefined ? {} : { cwd })
        };

        if (profile !== undefined) {
            try {
                terminal.spawn = wire(await this.core.askProfile(profile, 'spawn', { project: this.project, cwd: cwd ?? this.project.folder }));
            } catch (e) {
                return this.refused('terminals.open', { code: 'failed', message: e instanceof Error ? e.message : String(e) });
            }
        }

        this.terminals.push(terminal);

        return { ok: true, value: { nodeId: id } };
    }

    private writeTerminal(nodeId: string, text: string): Result<unknown> {
        const terminal = this.terminals.find((candidate) => candidate.id === nodeId);
        const record = terminal === undefined ? null : { openedBy: terminal.openedBy === 'extension' ? this.id : undefined };
        const refused = terminalWriteRefusal(this.id, nodeId, record, terminal?.needsYou === true);

        if (refused !== null) {
            return this.refused('terminals.write', refused);
        }

        terminal?.written.push(text);

        return { ok: true, value: null };
    }

    /* The machine holds the canvas, so a test server keeps the nodes of the test's project itself, as `nodes` gave them. */
    private answerNodes(method: string, args: unknown[]): Result<unknown> {
        const [projectId, second, patch] = args as [string, string | undefined, { title?: string; data?: unknown; dataVersion?: number } | undefined];
        const tooMuch = patch?.data === undefined ? null : nodeDataProblem(patch.data);

        if (tooMuch !== null) {
            return this.refused(method, { code: 'limit', message: tooMuch });
        }

        if (projectId !== this.project.id) {
            return this.refused(method, { code: 'not-found', message: `No project ${projectId} on this machine` });
        }

        if (method === 'canvas.nodes') {
            return { ok: true, value: wire(this.nodes.filter((node) => second === undefined || node.type === second)) };
        }

        const node = this.nodes.find((candidate) => candidate.id === second);

        if (node === undefined) {
            return this.refused(method, { code: 'not-found', message: `No node ${second} of ${this.id} in this project` });
        }

        Object.assign(node, wire<object>(patch ?? {}));

        return { ok: true, value: null };
    }

    private scripted(method: string, args: unknown[], signal: AbortSignal): (() => unknown) | null {
        const answers = this.answers as Record<string, ((...values: unknown[]) => unknown) | undefined>;

        if (method === 'action') {
            const [projectId, action, input] = args as [string, string, unknown];
            const run = (
                this.answers['machine.run'] as Record<string, ((input: unknown, project: PublicServer.ProjectRef) => unknown) | undefined> | undefined
            )?.[action];

            return run === undefined ? null : async () => extensionActionOutputToWire(action, await run(wire(input), { id: projectId }));
        }

        const run = answers[method];

        if (run === undefined) {
            return null;
        }

        // The pipe carries the id and a bare `since`; an answer gets the ref the extension gave and the options it named.
        if (method === 'chats.read') {
            return () => run({ id: args[0] }, args[1] === undefined ? {} : { since: args[1] });
        }

        if (method === 'terminals.read' || method === 'chats.send') {
            return () => run({ id: args[0] }, ...wire<unknown[]>(args.slice(1)));
        }

        if (method === 'agents.run') {
            return () => run({ ...wire<object>(args[0]), signal });
        }

        return method === 'agents.start' ? () => run(startOptions(args[0] as Parameters<typeof startOptions>[0])) : () => run(...wire<unknown[]>(args));
    }
}

let current: TestMachine | null = null;

/*
 * The machine `@ruimte/extension/server` speaks for in a file a test imports itself: the test server created last, or one of
 * the manifest alone outside of one. What a test server loaded speaks for that server.
 */
export function currentServer(): typeof PublicServer {
    current ??= new TestMachine({}, process.cwd());

    return current.core.server;
}

export async function createTestServer<Api>(options: PublicTesting.TestServerOptions = {}): Promise<PublicTesting.TestServer<Api>> {
    const folder = process.cwd();
    const machine = new TestMachine(options, folder);

    current = machine;

    if (machine.notRun !== null) {
        throw new Error(machine.notRun);
    }

    const module = await loadFresh(resolve(folder, options.entry ?? join('server', 'index.ts')), { '@ruimte/extension/server': machine.core.server });
    const handlers = (module.default ?? {}) as Record<string, unknown>;

    const call = async (method: string, ...args: unknown[]): Promise<Result<unknown>> => {
        try {
            return { ok: true, value: wire(await callHandler(handlers, method, wire(args))) };
        } catch (e) {
            return failure(e instanceof MissingHandler ? 'not-found' : 'failed', e instanceof Error ? e.message : String(e));
        }
    };

    const server: PublicTesting.TestServer<Api> = {
        // Typed by the author's `Api`, which only the default export of `server/index.ts` holds to.
        call: call as unknown as PublicTesting.TestServer<Api>['call'],
        storage: machine.storage,
        secrets: machine.secrets,
        clock: { now: () => machine.clockNow(), advance: (duration) => machine.advance(duration) },
        fire: (name, payload) => machine.fire(name, payload),
        emitted: machine.emitted,
        asked: machine.asked,
        languageServers: machine.languageServers,
        logs: machine.logs,
        terminals: machine.terminals,
        profile: (id) => {
            const defined = machine.profiles.get(id);

            if (defined === undefined) {
                throw new Error(`No terminal profile ${id}. defineTerminalProfile says what there is`);
            }

            return {
                ...defined,
                available: async (project = {}) => (await machine.core.askProfile(id, 'available', { ...machine.project, ...project })) !== false,
                spawn: async (context = {}) =>
                    wire(
                        await machine.core.askProfile(id, 'spawn', {
                            project: { ...machine.project, ...context.project },
                            cwd: context.cwd ?? context.project?.folder ?? machine.project.folder
                        })
                    )
            };
        },
        launchSource: (id) => {
            const defined = machine.launchSources.get(id);

            if (defined === undefined) {
                throw new Error(`No launch source ${id}. defineLaunchSource says what there is`);
            }

            return {
                title: defined.title,
                get changes() {
                    return defined.changes;
                },
                list: async (project = {}) => {
                    const asked = { ...machine.project, ...project };
                    const listed = launchesListed(wire(await machine.core.askLaunchSource(id, 'list', asked)), (reason) => {
                        machine.logs.push(`${id} ${reason}`);
                    });

                    await machine.core.askLaunchSource(id, 'watch', asked);

                    return listed;
                },
                stop: async (project = {}) => {
                    await machine.core.askLaunchSource(id, 'unwatch', { ...machine.project, ...project });
                }
            };
        },
        machineSource: (id) => {
            const title = machine.machineSources.get(id);

            if (title === undefined) {
                throw new Error(`No machine source ${id}. defineMachineSource says what there is`);
            }

            const list = async (project: Partial<PublicServer.ProjectInfo> = {}) =>
                candidatesListed(wire(await machine.core.askMachineSource(id, 'list', { project: { ...machine.project, ...project } })), (reason) => {
                    machine.logs.push(`${id} ${reason}`);
                });

            return {
                title,
                list,
                start: async (candidateId, options = {}) => {
                    const project = { ...machine.project, ...options.project };
                    const candidate = (await list(project)).find((listed) => listed.id === candidateId);

                    if (candidate === undefined) {
                        throw new Error(`${id} lists no place ${candidateId}`);
                    }

                    const run = machine.nextMachineStart;
                    const reports: string[] = [];
                    const abort = (): void => machine.core.abortMachineStart(run);

                    machine.nextMachineStart += 1;
                    machine.machineReports.set(run, reports);
                    options.signal?.addEventListener('abort', abort);

                    try {
                        const asked = machine.core.askMachineSource(id, 'start', { project, candidate, run });

                        // A stop from before the ask still reaches the source, after the ask it is about.
                        if (options.signal?.aborted === true) {
                            abort();
                        }

                        return { start: machineStartDescribed(wire(await asked)), reports };
                    } finally {
                        machine.machineReports.delete(run);
                        options.signal?.removeEventListener('abort', abort);
                    }
                }
            };
        },
        reference: (id) => {
            const title = machine.references.get(id);

            if (title === undefined) {
                throw new Error(`No reference ${id}. defineReference says what there is`);
            }

            return {
                title,
                list: async (project = {}) =>
                    referenceItemsListed(wire(await machine.core.askReference(id, 'list', { project: { ...machine.project, ...project } })), (reason) => {
                        machine.logs.push(`${id} ${reason}`);
                    }),
                read: async (item, project = {}) =>
                    composerTextRead(wire(await machine.core.askReference(id, 'read', { project: { ...machine.project, ...project }, item })))
            };
        },
        slashCommand: (name) => {
            const description = machine.slashCommands.get(name);

            if (description === undefined) {
                throw new Error(`No slash command ${name}. defineSlashCommand says what there is`);
            }

            return {
                description,
                run: async (args = '', project = {}) => composerTextRead(wire(await machine.core.expandCommand(name, args, { ...machine.project, ...project })))
            };
        },
        agentProvider: async (id) => {
            // One that lists its models says what it is once they are read.
            await machine.core.agentsDescribed();

            const described = machine.agentProviders.get(id);

            if (described === undefined) {
                throw new Error(`No agent provider ${id}. defineAgentProvider says what there is`);
            }

            return { kind: extensionAgentKind(machine.id, id) ?? '', ...described };
        },
        uiSource: (id) => {
            const described = machine.uiSources.get(id);

            if (described === undefined) {
                throw new Error(`No UI source ${id}. defineUiSource says what there is`);
            }

            return {
                name: uiSourceName(machine.id, id),
                ...described,
                read: async (args = {}, project = {}) =>
                    uiAnswerRead(await machine.core.readUiSource(id, wire(args), { ...machine.project, ...project })) as Json
            };
        },
        notificationChannel: (id) => {
            const title = machine.notificationChannels.get(id);

            if (title === undefined) {
                throw new Error(`No notification channel ${id}. defineNotificationChannel says what there is`);
            }

            return {
                title,
                deliver: async (notification = {}) => {
                    const handed: PublicServer.Notification = {
                        title: 'Agent',
                        body: 'The agent needs your attention.',
                        project: { id: machine.project.id },
                        node: { id: 'node-1' },
                        reason: 'needsYou',
                        ...notification
                    };

                    try {
                        await machine.core.deliverNotification(id, wire(handed));

                        return true;
                    } catch (e) {
                        machine.logs.push(`${id} did not deliver a notification: ${e instanceof Error ? e.message : String(e)}`);

                        return false;
                    }
                }
            };
        },
        problems: machine.problems,
        files: machine.files,
        writeFile: (path, text) => machine.writeFile(path, text),
        nodes: machine.nodes,
        dispose: () => machine.core.dispose(),
        setProjectSetting(key, value, project = {}) {
            machine.storage[projectSettingKey(project.id ?? machine.project.id, key)] = value;

            for (const listener of [...machine.storageListeners]) {
                listener();
            }
        },
        tool: (id) => ({
            run: (input = {}, context = {}) =>
                machine.runTool(id, input, { caller: context.caller ?? { id: 'agent-1' }, project: { ...machine.project, ...context.project } })
        }),
        nodeContext: async (nodeType, data) => wire(await machine.core.readNodeContext(nodeType, wire(data)))
    };

    machineStorageOf.set(server, {
        values: machine.storage,
        subscribe: (listener) => {
            machine.storageListeners.add(listener);

            return () => {
                machine.storageListeners.delete(listener);
            };
        }
    });

    return server;
}
