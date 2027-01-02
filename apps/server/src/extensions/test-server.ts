/*
 * `createTestServer` of `@ruimte/extension/testing`: an extension's `server/index.ts` in the test's own process, on the
 * same `createServerApi` and policy as the machine, with memory for files, a clock the test turns and answers it scripts.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { textInLanguage } from '@ruimte/contracts/extension-client';
import { assertOptions } from '@ruimte/contracts/extension-options';
import { EXTENSION_PROBLEM_FILES, EXTENSION_PROBLEMS_PER_FILE } from '@ruimte/contracts/extension-problems';
import {
    EXTENSION_SERVER_PROJECT_CALLS,
    extensionValueFromJson,
    extensionValueToJson,
    isExtensionProjectCall
} from '@ruimte/contracts/extension-project-calls';
import { parseExtensionProjectArgs } from '@ruimte/contracts/extension-project-inputs';
import { extensionAgentKind, uiSourceName } from '@ruimte/contracts/extension-providers';
import { machineSettingKey, nodeDataVersion, projectSettingKey, storedTextProblem, storedValueProblem } from '@ruimte/contracts/extension-storage';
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
import { askRefusal, eventRefusal, problemSourceRefusal, SendLimit, type Refusal } from './policy.ts';
import { callHandler, createServerApi, thrownFailure, type ServerCore, type ServerMessage, type StoredValues } from './server-api.ts';
import { cancelledAsk } from './server-project.ts';
import { moveDate, passTime } from './test-clock.ts';
import { loadFresh } from './test-loader.ts';
import { ownNode, runTestCall, untilAborted } from './test-project-calls.ts';
import { errorText, Refused, TestProject, type ProjectState, type TestMachineProjects } from './test-project.ts';
import { COMMAND_DESCRIPTION_LENGTH, readLocales, TITLE_LENGTH, toldIn, type Locales } from './words.ts';

type Result<Value> = PublicServer.Result<Value>;
type Json = PublicServer.Json;
type Ask = PublicTesting.TestAsk;
type Answers = PublicTesting.TestServerAnswers;
type ProblemCall = keyof typeof EXTENSION_SERVER_PROJECT_CALLS & `problems.${string}`;
const DURATION_UNITS: Readonly<Record<string, number>> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 };

export function refusal(code: PublicServer.ExtensionErrorCode, message: string): Error {
    return new Refused(code, message);
}

/* As it crosses the pipe to the machine and back, so a value JSON cannot carry fails here and not only in Ruimte. */
function wire<Value>(value: unknown): Value {
    return JSON.parse(JSON.stringify(value ?? null)) as Value;
}

function failure(code: PublicServer.ExtensionErrorCode, message: string): Result<never> {
    return { ok: false, error: { code, message } };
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

const TOO_MANY_PROBLEMS = `A source reports at most ${EXTENSION_PROBLEMS_PER_FILE} problems per file and ${EXTENSION_PROBLEM_FILES} files at once`;

interface MemoryRules {
    // What a write answers while a test has it fail.
    failed(): Result<never> | null;
    changed?(key: string): void;
    problem?(value: unknown, text: string): string | null;
}

/* Values held to `problem` as they are set, telling `changed` of each key once it is kept. */
function memory(values: Record<string, unknown>, { failed, changed = () => undefined, problem = () => null }: MemoryRules): StoredValues {
    return {
        get: async (key) => ({ ok: true, value: Object.hasOwn(values, key) ? wire(values[key]) : undefined }),
        set: async (key, value) => {
            const failing = failed();

            if (failing !== null) {
                return failing;
            }

            // A key set to undefined crosses as none, as on the machine.
            if (value === undefined) {
                delete values[key];
            } else {
                const refused = problem(value, JSON.stringify({ ...values, [key]: value }));

                if (refused !== null) {
                    return failure('limit', refused);
                }

                values[key] = wire(value);
            }

            changed(key);

            return { ok: true, value: undefined };
        },
        delete: async (key) => {
            const failing = failed();

            if (failing !== null) {
                return failing;
            }

            delete values[key];
            changed(key);

            return { ok: true, value: undefined };
        },
        keys: async () => ({ ok: true, value: Object.keys(values) })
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

/* What a test host needs of the test server it was handed, whose machine it is a window of. */
export const linkedServerOf = new WeakMap<
    object,
    {
        machine: TestMachineProjects;
        /* The keys `server/` keeps, which are the client's `machine` storage. */
        values: Record<string, Json>;
        /* The client wrote or deleted this key, so whatever follows it hears that. */
        changed(key: string): void;
        /* Calls a method for a client with this project in front, whose language `say` speaks. */
        callFrom(client: { project: ProjectState['project']; say(text: PublicServer.Text): string }, method: string, args: unknown[]): Promise<Result<unknown>>;
        subscribe(listener: () => void): () => void;
    }
>();

/* A turn of the event loop, in which what a step set going goes on. `setImmediate` runs under fake timers too. */
function settledTurn(): Promise<void> {
    return new Promise((resolve) => setImmediate(resolve));
}

interface Scheduled {
    every: number;
    due: number;
    run(): Promise<void>;
}

class TestMachine extends TestProject {
    readonly storage: Record<string, Json>;
    readonly secrets: Record<string, string>;
    readonly emitted: { name: string; payload?: Json }[] = [];
    readonly storageListeners = new Set<() => void>();
    readonly asked: Ask[] = [];
    readonly languageServers: PublicServer.LanguageServer[] = [];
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
    stopping = false;
    // What a write of `storage` and `secrets` fails with while a test has it fail.
    storageFailure: Error | null = null;
    // Another once `server/` started again.
    core: ServerCore;
    readonly answers: Answers;
    // A folder of its own that exists, as the machine gives each extension, so two test servers share nothing.
    readonly dataFolder: string;
    protected readonly tellsAgent = false;

    private readonly locales: Locales;
    readonly language: string;
    private readonly subscriptions = new Set<string>();
    private readonly tools = new Map<string, boolean>();
    private readonly scheduled: Scheduled[] = [];
    // What ends each `files.watch`, by the number it asked under.
    private readonly fileWatches = new Map<number, () => void>();
    private readonly sends: SendLimit;
    private now = 0;

    constructor(options: PublicTesting.TestServerOptions, folder: string) {
        super({ ...options, files: options.files ?? {} }, folder, { id: 'project-1', name: 'Project', folder: '/project', view: 'view-1' });
        this.answers = options.answers ?? {};
        this.language = options.language ?? 'en';
        this.locales = readLocales(folder, (problem) => void this.logs.push(problem));
        this.terminals.push(...(options.terminals ?? []).map((terminal) => ({ openedBy: 'person' as const, needsYou: false, written: [], ...terminal })));
        this.storage = wire(options.storage ?? {});
        this.secrets = { ...options.secrets };

        for (const { id, type, title = type, data = null, dataVersion = 1, view } of options.nodes ?? []) {
            this.seedNode({ id, title, extension: { type, data, dataVersion }, ...(view === undefined ? {} : { view: view.id }) });
        }

        for (const project of options.projects ?? []) {
            this.seedProject({ files: {}, ...project });
        }

        this.sends = new SendLimit(() => this.now);
        this.dataFolder = mkdtempSync(join(tmpdir(), `ruimte-extension-test-${this.id}-`));
        folders.add(this.dataFolder);
        this.core = this.newCore();
    }

    /* The API one run of `server/` speaks to the machine with. */
    private newCore(): ServerCore {
        const failed = (): Result<never> | null => {
            const { storageFailure: e } = this;

            return e === null ? null : failure(e instanceof Refused ? e.code : 'failed', e.message);
        };

        return createServerApi({
            dataFolder: this.dataFolder,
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
            storage: memory(this.storage, {
                failed,
                changed: (key) => this.storageChanged(key),
                problem: (value, text) => storedValueProblem(value) ?? storedTextProblem(text)
            }),
            secrets: memory(this.secrets, { failed }),
            log: {
                info: (message) => void this.logs.push(message),
                error: (message, error) => void this.logs.push(error === undefined ? message : `${message} ${errorText(error)}`)
            }
        });
    }

    // A test server always has its project, unlike a window.
    override get project(): PublicServer.ProjectInfo {
        return super.project as PublicServer.ProjectInfo;
    }

    /* The project a test names, which it may do by part of it: what it leaves out is of the one the machine has under that id, else of the test's own. */
    infoOf(given: Partial<PublicServer.ProjectInfo> = {}): PublicServer.ProjectInfo {
        const known = given.id === undefined ? undefined : this.machine.projects.get(given.id)?.project;

        return { ...this.project, ...(known as PublicServer.ProjectInfo | undefined), ...given };
    }

    projectNamed(id: string): this {
        const state = this.machine.projects.get(id);

        if (state === undefined) {
            throw new Refused('not-found', `No project ${id} on this machine`);
        }

        return this.on(state);
    }

    /* The projects of the machine a `server/` is told of, which are those with a folder. */
    openProjects(): PublicServer.ProjectInfo[] {
        return [...this.machine.projects.values()].flatMap(({ project }) =>
            project === null || project.folder === null ? [] : [{ ...project, folder: project.folder }]
        );
    }

    /* Ends one run of `server/` and readies the machine for the next: what it defined, follows and reported goes with its process. */
    async stop(): Promise<void> {
        this.stopping = true;
        await this.core.dispose();
        this.stopping = false;

        for (const unwatch of this.fileWatches.values()) {
            unwatch();
        }

        for (const kept of [
            this.subscriptions,
            this.tools,
            this.fileWatches,
            this.profiles,
            this.launchSources,
            this.problemSources,
            this.machineSources,
            this.notificationChannels,
            this.uiSources,
            this.agentProviders,
            this.references,
            this.slashCommands,
            this.machineReports
        ]) {
            kept.clear();
        }

        this.scheduled.length = 0;
        this.languageServers.length = 0;

        for (const { problems } of this.machine.projects.values()) {
            problems.length = 0;
        }

        this.core = this.newCore();
    }

    /* A key changed, whoever changed it, which `server/` and a test host handed this server hear. */
    storageChanged(key: string): void {
        this.core.storageChanged(key);

        for (const listener of [...this.storageListeners]) {
            listener();
        }
    }

    /* What a person chose in a field, kept under the key the client keeps it. */
    choose(key: string, value: PublicServer.SettingValue): void {
        this.storage[key] = value;
        this.storageChanged(key);
    }

    clockNow(): number {
        return this.now;
    }

    async advance(duration: string | number): Promise<void> {
        const until = this.now + durationMs(duration);

        for (let next = this.nextDue(until); next !== null; next = this.nextDue(until)) {
            passTime(next.due - this.now);
            this.now = next.due;
            next.due += next.every;
            await next.run();
            await settledTurn();
        }

        passTime(until - this.now);
        this.now = until;
        await settledTurn();
    }

    private nextDue(until: number): Scheduled | null {
        const due = this.scheduled.filter((task) => task.due <= until).sort((left, right) => left.due - right.due);

        return due[0] ?? null;
    }

    /* What happens in a project, with the project it happened in, as the machine tells `server/`. */
    protected override hear(state: ProjectState, name: string, payload: object): void {
        this.fire(name, { ...payload, project: { id: state.project?.id ?? '' } });
    }

    /* One a test host opened that the machine did not have. */
    protected override projectAdded({ project }: ProjectState): void {
        if (project !== null && project.folder !== null) {
            this.fire('project.opened', { project });
        }
    }

    protected override refusedAs(): string {
        return this.id;
    }

    override canvasInFrontOrNull(): string | null {
        return this.views.find((view) => view.kind === 'canvas')?.id ?? null;
    }

    override countSend(chatId: string): void {
        const limited = this.sends.take(this.id, chatId);

        if (limited !== null) {
            throw new Refused(limited.code, limited.message);
        }
    }

    /* Asked as the machine asks it once the session starts. */
    override async spawnOf(profile: string, cwd: string | undefined): Promise<PublicTesting.TestTerminal['spawn']> {
        if (!this.profiles.has(profile)) {
            throw new Refused('not-found', `${this.id} lists the terminal profile ${profile} and did not define it`);
        }

        try {
            return wire(await this.core.askProfile(profile, 'spawn', { project: this.project, cwd: cwd ?? this.project.folder }));
        } catch (e) {
            throw new Refused('failed', errorText(e));
        }
    }

    fire(name: string, payload: unknown): void {
        if (name === 'terminal.exited') {
            const { terminal, project } = payload as Partial<PublicServer.ServerEvents['terminal.exited']> & { terminal: { id: string } };

            this.on(this.machine.projects.get(project?.id ?? '') ?? this.state).terminalEnded(terminal.id);
        }

        if (this.subscriptions.has(name)) {
            this.core.deliver(name, wire(payload));
        }
    }

    async runTool(id: string, input: object, context: PublicServer.AgentToolContext): Promise<string> {
        if (this.tools.get(id) !== true) {
            const missing = `No tool ${this.id}/${id}. tool_list says what there is`;

            throw new Error(this.tools.has(id) ? `${missing}. defineAgentTool needs the permission tools.provide in manifest.json` : missing);
        }

        const answer = await this.worded(() => this.core.runTool(id, wire(input), wire(context)));

        return typeof answer === 'string' ? answer : JSON.stringify(answer);
    }

    /* A text as a person of this test reads it, by the rules of the machine. */
    say(text: unknown, name = '', length = Number.POSITIVE_INFINITY, language = this.language): string {
        const told = toldIn(this.locales, text, name, length, (problem) => {
            if (!this.logs.includes(problem)) {
                this.logs.push(problem);
            }
        });

        return textInLanguage(told.text, told.translations, language);
    }

    /*
     * What the machine itself asks of the extension. A failure under a key of `locales/` rejects with its words, in
     * English, as the machine reads everything it asks for; `language` is for the one a person reads.
     */
    async worded<Value>(ask: () => Value, language = 'en'): Promise<Awaited<Value>> {
        try {
            return await ask();
        } catch (e) {
            const { code, text } = thrownFailure(e);

            throw typeof text === 'string' ? e : refusal(code, this.say(text, '', Number.POSITIVE_INFINITY, language));
        }
    }

    private said(message: ServerMessage): void {
        if (message.type === 'emit') {
            // Without a payload it sends none, as over the pipe; a client hears undefined.
            const said = message.payload === undefined ? { name: message.name } : { name: message.name, payload: wire<Json>(message.payload) };

            this.emitted.push(said);

            for (const side of this.machine.sides) {
                side.heardFromServer(said.name, said.payload);
            }
        } else if (message.type === 'tool') {
            // The machine lists a tool only with the permission, and says nothing of one without it.
            this.tools.set(message.name, this.permissions.has('tools.provide'));
        } else if (message.type === 'profile') {
            this.profiles.set(message.id, {
                title: this.say(message.title, message.id, TITLE_LENGTH),
                ...(message.icon === undefined ? {} : { icon: message.icon })
            });
        } else if (message.type === 'launchSource') {
            this.launchSources.set(message.id, { title: this.say(message.title, message.id, TITLE_LENGTH), changes: 0 });
        } else if (message.type === 'launchesChanged') {
            const source = this.launchSources.get(message.source);

            if (source !== undefined) {
                source.changes += 1;
            }
        } else if (message.type === 'problemSource') {
            this.problemSources.set(message.id, message.title);
        } else if (message.type === 'machineSource') {
            this.machineSources.set(message.id, this.say(message.title, message.id, TITLE_LENGTH));
        } else if (message.type === 'machineReport') {
            this.machineReports.get(message.run)?.push(message.line);
        } else if (message.type === 'notificationChannel') {
            this.notificationChannels.set(message.id, this.say(message.title, message.id, TITLE_LENGTH));
        } else if (message.type === 'reference') {
            this.references.set(message.id, this.say(message.title, message.id, TITLE_LENGTH));
        } else if (message.type === 'slashCommand') {
            this.slashCommands.set(message.name, this.say(message.description, message.name, COMMAND_DESCRIPTION_LENGTH));
        } else if (message.type === 'uiSource') {
            const described = uiSourceDescribed(message.description, message.parameters);

            if (typeof described === 'string') {
                this.logs.push(`The UI source ${message.id} ${described}`);
            } else {
                this.uiSources.set(message.id, described);
            }
        } else if (message.type === 'unsubscribe') {
            this.subscriptions.delete(message.name);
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
                const first = !this.subscriptions.has(message.name);

                this.subscriptions.add(message.name);

                // As the machine tells a process that starts after a project opened, once whoever follows it is done with what it was at.
                if (first && message.name === 'project.opened') {
                    const { core } = this;

                    // Its runtime tells a listener that starts later, so it hears of the closing too, as the machine has it.
                    this.subscriptions.add('project.closed');

                    queueMicrotask(() => {
                        for (const project of core === this.core ? this.openProjects() : []) {
                            this.fire('project.opened', { project });
                        }
                    });
                }
            } else {
                this.logs.push(reason);
            }
        }
    }

    /* What the machine answers an ask. An argument of the wrong shape throws, as the extension's own mistake. */
    private async ask(method: string, args: unknown[], signal?: AbortSignal): Promise<Result<unknown>> {
        if (signal?.aborted === true) {
            return cancelledAsk();
        }

        // `storage` answers without asking, so a last write in `onDispose` is kept, as on the machine.
        if (this.stopping) {
            return this.refused(method === 'project' ? String(args[1]) : method, { code: 'unavailable', message: 'The extension stopped' });
        }

        if (method === 'project') {
            const [projectId, call, given] = args as [string, string, unknown[]];
            const values = given.map(extensionValueFromJson);
            // The number a watch or a stream asks under is the pipe's own.
            const recorded = call === 'files.watch' || call === 'agents.stream' ? values.slice(0, -1) : values;
            const result = await this.settled({ method: call as Ask['method'], project: { id: projectId }, args: recorded }, () =>
                this.answerProject(projectId, call, values, signal)
            );

            return result.ok ? { ok: true, value: { value: extensionValueToJson(result.value) } } : result;
        }

        // Letting go of a watch is the function `files.watch` answered, which a test sees as changes it no longer hears.
        if (method === 'files.unwatch') {
            this.fileWatches.get(Number(args[0]))?.();
            this.fileWatches.delete(Number(args[0]));

            return { ok: true, value: null };
        }

        const name = method === 'languages.add' ? 'languageServers.add' : (method as Ask['method']);

        return this.settled({ method: name, project: null, args }, () => {
            const refused = askRefusal(this.id, method, this.permissions);

            if (refused !== null) {
                throw new Refused(refused.code, refused.message);
            }

            return untilAborted(signal, () => this.answerMachine(method, args));
        });
    }

    /* Runs an ask and records it, unless the extension abandoned it: the machine lets go of that one, and it answers `cancelled`. */
    private async settled(asked: Omit<Ask, 'args' | 'result'> & { args: unknown[] }, run: () => Promise<unknown>): Promise<Result<unknown>> {
        let result: Result<unknown>;

        try {
            result = { ok: true, value: await run() };
        } catch (e) {
            if (e instanceof TypeError) {
                this.logs.push(`${asked.method} answered invalid-input: ${e.message}`);

                throw e;
            }

            if (e instanceof Refused && e.code === 'cancelled') {
                return cancelledAsk();
            }

            result = this.refused(asked.method, e instanceof Refused ? { code: e.code, message: e.message } : { code: 'failed', message: errorText(e) });
        }

        this.asked.push({ ...asked, args: extensionValueToJson(asked.args) as Json[], result });

        return result;
    }

    private async answerProject(projectId: string, call: string, args: unknown[], signal: AbortSignal | undefined): Promise<unknown> {
        const known = isExtensionProjectCall(call);

        if (known) {
            this.permitCall(call);
        } else {
            this.permit(EXTENSION_SERVER_PROJECT_CALLS[call as keyof typeof EXTENSION_SERVER_PROJECT_CALLS]);
        }

        const project = this.projectNamed(projectId);

        if (call === 'agents.stream') {
            return untilAborted(signal, (stop) => project.streamPieces(args, stop));
        }

        if (call === 'notifications.send') {
            return project.answerNotification(args);
        }

        if (!known) {
            return project.answerProblems(call as ProblemCall, args);
        }

        if (call !== 'files.watch') {
            return runTestCall(project, call, args, signal);
        }

        const [path, watch] = args as [string, number];

        this.fileWatches.set(
            watch,
            project.watchFiles(path, (paths) => this.core.fileChanged(watch, paths))
        );

        return undefined;
    }

    /* The pieces a test gave, one by one, until the extension stops reading. */
    private async streamPieces(args: unknown[], signal: AbortSignal): Promise<undefined> {
        const parsed = parseExtensionProjectArgs('agents.stream', args);

        if (!parsed.ok) {
            throw new TypeError(parsed.message);
        }

        const [prompt, options, run] = parsed.args as [string, PublicServer.AgentRunOptions, number];
        const answer = this.answerTo('agents.stream') as Answers['agents.stream'];

        if (answer === undefined) {
            throw new Refused('unavailable', 'Nothing answers agents.stream in this test. Give it under answers');
        }

        for await (const text of await answer(prompt, { ...options, signal })) {
            if (signal.aborted) {
                return;
            }

            this.core.agentPiece(run, text);
        }
    }

    private async answerMachine(method: string, args: unknown[]): Promise<unknown> {
        if (method === 'languages.add') {
            const added = wire(args[0]) as PublicServer.LanguageServer;
            const known = this.languageServers.findIndex((server) => server.name === added.name);

            // Under a name it added before, it changes that one, as the machine's list does.
            this.languageServers.splice(known < 0 ? this.languageServers.length : known, known < 0 ? 0 : 1, added);

            return undefined;
        }

        if (method === 'projects.list' && this.answers['projects.list'] === undefined) {
            return this.openProjects();
        }

        const answer = (this.answers as Record<string, ((...values: unknown[]) => unknown) | undefined>)[method];

        if (answer === undefined) {
            throw new Refused('unavailable', `Nothing answers ${method} in this test. Give it under answers`);
        }

        return wire(await answer(...wire<unknown[]>(args)));
    }

    /* Held as the machine holds it. What was sent is in `asked` of the test. */
    private answerNotification(args: unknown[]): undefined {
        const parsed = parseExtensionProjectArgs('notifications.send', args);

        if (!parsed.ok) {
            throw new TypeError(parsed.message);
        }

        const [{ opens }] = parsed.args as Parameters<PublicServer.ProjectNotifications['send']>;

        // Which panels there are only `client/` knows, so the machine takes one by its word.
        if (opens !== undefined && 'id' in opens && !this.nodes.has(opens.id) && !this.views.some((view) => view.id === opens.id)) {
            throw new Refused('not-found', `No view or node ${opens.id} in this project`);
        }

        const limited = this.sends.takeNotification(this.id);

        if (limited !== null) {
            throw new Refused(limited.code, limited.message);
        }

        return undefined;
    }

    private answerProblems(call: ProblemCall, args: unknown[]): unknown {
        const parsed = parseExtensionProjectArgs(call, args);

        if (!parsed.ok) {
            throw new TypeError(parsed.message);
        }

        const [source, reported = []] = parsed.args as [string, PublicServer.FileProblems[] | undefined];

        if (reported.length > EXTENSION_PROBLEM_FILES || reported.some((file) => file.problems.length > EXTENSION_PROBLEMS_PER_FILE)) {
            throw new Refused('limit', TOO_MANY_PROBLEMS);
        }

        const refused = problemSourceRefusal(this.manifest, source, this.proposedAllowed);

        if (refused !== null) {
            throw new Refused(refused.code, refused.message);
        }

        const held = this.problems.find((entry) => entry.source === source);

        if (call === 'problems.clear') {
            if (held !== undefined) {
                this.problems.splice(this.problems.indexOf(held), 1);
            }

            return undefined;
        }

        if (!this.problemSources.has(source)) {
            throw new Refused('not-found', `${this.id} lists the problem source ${source} and did not define it`);
        }

        const files = new Map((held?.files ?? []).map((file) => [file.path, file]));

        for (const file of reported) {
            const path = this.keyOf(file.path);

            if (file.problems.length === 0) {
                files.delete(path);
            } else {
                files.set(path, { path, problems: file.problems });
            }
        }

        if (files.size > EXTENSION_PROBLEM_FILES) {
            throw new Refused('limit', TOO_MANY_PROBLEMS);
        }

        if (held === undefined) {
            this.problems.push({ source, files: [...files.values()] });
        } else {
            held.files = [...files.values()];
        }

        return undefined;
    }

    private refused(method: string, { code, message }: Refusal): Result<never> {
        this.logs.push(`${method} answered ${code}: ${message}`);

        return failure(code, message);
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

function ownNodesOf(machine: TestMachine): PublicServer.ExtensionNode[] {
    return [...machine.nodes.values()].flatMap(ownNode);
}

/* A project of the machine as a test reads it. */
function projectShown(machine: TestMachine): PublicTesting.TestServerProject {
    return {
        terminals: machine.terminals,
        problems: machine.problems,
        files: machine.files ?? {},
        writeFile: (path, contents) => void machine.writeFile(path, contents),
        get nodes() {
            return ownNodesOf(machine);
        },
        canvas: machine.canvasShown(),
        views: () => machine.views.map((view) => ({ ...view }))
    };
}

const PROJECT_OPTIONS = {
    id: true,
    name: true,
    folder: true,
    views: true,
    nodes: true,
    files: true,
    answers: true
} as const satisfies Record<keyof PublicTesting.TestProjectOptions, true>;
const SERVER_OPTIONS = {
    manifest: true,
    provenance: true,
    project: PROJECT_OPTIONS,
    projects: [PROJECT_OPTIONS],
    terminals: true,
    files: true,
    nodes: true,
    entry: true,
    storage: true,
    secrets: true,
    answers: true,
    language: true
} as const satisfies Record<keyof PublicTesting.TestServerOptions, unknown>;

export async function createTestServer<Api>(options: PublicTesting.TestServerOptions = {}): Promise<PublicTesting.TestServer<Api>> {
    assertOptions('createTestServer', options, SERVER_OPTIONS);

    const folder = process.cwd();
    const machine = new TestMachine(options, folder);

    current = machine;

    if (machine.notLoaded !== null) {
        throw new Error(machine.notLoaded);
    }

    // What the default export of `server/index.ts` answers, of the run that is on.
    let handlers: Record<string, unknown> = {};

    const load = async (): Promise<void> => {
        const entry = resolve(folder, options.entry ?? join('server', 'index.ts'));
        const module = await loadFresh(entry, { '@ruimte/extension/server': machine.core.server });

        handlers = (module.default ?? {}) as Record<string, unknown>;
    };

    await load();

    let caller: PublicServer.ProjectInfo | null = { ...machine.project };

    const callAs = async (
        from: PublicServer.ProjectInfo | null,
        method: string,
        args: unknown[],
        say = (text: PublicServer.Text) => machine.say(text)
    ): Promise<Result<unknown>> => {
        try {
            return { ok: true, value: wire(await callHandler(handlers, method, wire(args), from)) };
        } catch (e) {
            const { code, text } = thrownFailure(e);

            return failure(code, say(text));
        }
    };

    const server: PublicTesting.TestServer<Api> = {
        ...projectShown(machine),
        // Read as it is each time, which a spread would do once.
        get nodes() {
            return ownNodesOf(machine);
        },
        inProject: ({ id }) => projectShown(machine.projectNamed(id)),
        dataFolder: machine.dataFolder,
        async restart() {
            handlers = {};
            await machine.stop();
            await load();
        },
        failStorage(error) {
            machine.storageFailure = error;
        },
        // Typed by the author's `Api`, which only the default export of `server/index.ts` holds to.
        call: ((method: string, ...args: unknown[]) => callAs(caller, method, args)) as unknown as PublicTesting.TestServer<Api>['call'],
        callFrom(project) {
            // One without a folder reaches no `server/`, as on the machine.
            caller = project === null || project.folder === null ? null : { ...project };
        },
        storage: machine.storage,
        secrets: machine.secrets,
        clock: {
            now: () => machine.clockNow(),
            advance: (duration) => machine.advance(duration),
            sleep: (duration) => moveDate(durationMs(duration))
        },
        fire: (name, payload) => machine.fire(name, payload),
        emitted: machine.emitted,
        asked: machine.asked,
        say: (text) => machine.say(text),
        languageServers: machine.languageServers,
        logs: machine.logs,
        profile: (id) => {
            const defined = machine.profiles.get(id);

            if (defined === undefined) {
                throw new Error(`No terminal profile ${id}. defineTerminalProfile says what there is`);
            }

            return {
                ...defined,
                available: async (project = {}) => (await machine.worded(() => machine.core.askProfile(id, 'available', machine.infoOf(project)))) !== false,
                spawn: async (context = {}) =>
                    wire(
                        await machine.worded(() =>
                            machine.core.askProfile(id, 'spawn', {
                                project: machine.infoOf(context.project),
                                cwd: context.cwd ?? machine.infoOf(context.project).folder
                            })
                        )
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
                    const asked = machine.infoOf(project);
                    // A person reads this failure among the launches, in their own language.
                    const answered = machine.worded(() => machine.core.askLaunchSource(id, 'list', asked), machine.language);

                    try {
                        return launchesListed(wire(await answered), (reason) => {
                            machine.logs.push(`${id} ${reason}`);
                        });
                    } finally {
                        // Also for one that failed, since its word of a change is what has the machine ask it again.
                        try {
                            await machine.core.askLaunchSource(id, 'watch', asked);
                        } catch (e) {
                            // As on the machine: the list stands, and the log says why nothing tells of a change.
                            machine.logs.push(`The launch source ${id} did not watch ${asked.name}: ${errorText(e)}`);
                        }
                    }
                },
                stop: async (project = {}) => {
                    await machine.core.askLaunchSource(id, 'unwatch', machine.infoOf(project));
                }
            };
        },
        machineSource: (id) => {
            const title = machine.machineSources.get(id);

            if (title === undefined) {
                throw new Error(`No machine source ${id}. defineMachineSource says what there is`);
            }

            const list = async (project: Partial<PublicServer.ProjectInfo> = {}) =>
                candidatesListed(
                    wire(await machine.worded(() => machine.core.askMachineSource(id, 'list', { project: machine.infoOf(project) }))),
                    (reason) => {
                        machine.logs.push(`${id} ${reason}`);
                    }
                );

            return {
                title,
                list,
                start: async (candidateId, options = {}) => {
                    const project = machine.infoOf(options.project);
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
                        const asked = machine.worded(() => machine.core.askMachineSource(id, 'start', { project, candidate, run }));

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
                    referenceItemsListed(
                        wire(await machine.worded(() => machine.core.askReference(id, 'list', { project: machine.infoOf(project) }))),
                        (reason) => {
                            machine.logs.push(`${id} ${reason}`);
                        }
                    ),
                read: async (item, project = {}) =>
                    composerTextRead(wire(await machine.worded(() => machine.core.askReference(id, 'read', { project: machine.infoOf(project), item }))))
            };
        },
        slashCommand: (name) => {
            const description = machine.slashCommands.get(name);

            if (description === undefined) {
                throw new Error(`No slash command ${name}. defineSlashCommand says what there is`);
            }

            return {
                description,
                run: async (args = '', project = {}) =>
                    composerTextRead(wire(await machine.worded(() => machine.core.expandCommand(name, args, machine.infoOf(project)))))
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
                    uiAnswerRead(await machine.worded(() => machine.core.readUiSource(id, wire(args), machine.infoOf(project)))) as Json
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
                        await machine.worded(() => machine.core.deliverNotification(id, wire(handed)));

                        return true;
                    } catch (e) {
                        machine.logs.push(`${id} did not deliver a notification: ${e instanceof Error ? e.message : String(e)}`);

                        return false;
                    }
                }
            };
        },
        async dispose() {
            machine.stopping = true;
            await machine.core.dispose();
            // The next call would start it again, and what it asks then is answered.
            machine.stopping = false;
        },
        setProjectSetting: (key, value, project = {}) => machine.choose(projectSettingKey(project.id ?? machine.project.id, key), value),
        setSetting: (key, value) => machine.choose(machineSettingKey(key), value),
        tool: (id) => ({
            run: (input = {}, context = {}) =>
                machine.runTool(id, input, { caller: context.caller ?? { id: 'agent-1' }, project: machine.infoOf(context.project) })
        }),
        async nodeContext(nodeType, given, node = {}) {
            const data = wire<Json>(given);
            const read: PublicServer.ExtensionNode = {
                id: 'node-1',
                title: nodeType,
                dataVersion: 1,
                version: nodeDataVersion(data),
                view: { id: machine.canvasInFrontOrNull() ?? '' },
                ...node,
                type: nodeType,
                data
            };

            return wire(await machine.worded(() => machine.core.readNodeContext(read, { ...machine.project })));
        }
    };

    linkedServerOf.set(server, {
        machine: machine.machine,
        values: machine.storage,
        changed: (key) => machine.storageChanged(key),
        callFrom: ({ project, say }, method, args) =>
            callAs(project === null || project.folder === null ? null : { ...project, folder: project.folder }, method, args, say),
        subscribe: (listener) => {
            machine.storageListeners.add(listener);

            return () => {
                machine.storageListeners.delete(listener);
            };
        }
    });

    return server;
}
