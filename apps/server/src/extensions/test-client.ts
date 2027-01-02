import type { AnswerReader } from '@ruimte/contracts/extension-answers';
/*
 * `@ruimte/extension/client` under `ruimte extension test`, over one test host: each `define*` is recorded, a call answers
 * what the host holds or what the test scripted, and a hook reads the host as React draws. Held to the public types, so a
 * member the API gains and the fake lacks breaks the check rather than an author's test.
 */
import {
    assertShape,
    copyContentProblem,
    copyContentRefusal,
    EXTENSION_FILE_MAX_BYTES,
    ExtensionError,
    extensionWord,
    fileExtensionsProblem,
    fileTooLargeMessage,
    isUint8Array,
    lazyComponentProblem,
    missingPermissionMessage,
    openAtProblem,
    pickFileProblem,
    printProblem,
    renderKindPermissions,
    renderMemberPermissions,
    renderPermissions,
    renderProblem,
    renderUnavailable,
    renderVectorProblem,
    saveFileProblem,
    settingFieldsProblem,
    shortcutProblem,
    startingData,
    unwrapExtensionResult
} from '@ruimte/contracts/extension-client';
import { assertOptions, OPEN_ARTIFACT_OPTIONS, STREAM_OPTIONS, withKnownOptions } from '@ruimte/contracts/extension-options';
import { extensionProjectCalls, type ExtensionProjectCall } from '@ruimte/contracts/extension-project-calls';
import { openDiffProblem } from '@ruimte/contracts/extension-project-inputs';
import { extensionPointOf, extensionPointRefusal, languageProblem, proposedSlotRefusal, settingsTabsProblem } from '@ruimte/contracts/extension-providers';
import { extensionChatFor } from '@ruimte/contracts/extension-results';
import {
    assertStorageKey,
    extensionKeysIn,
    machineSettingKey,
    machineSettingOf,
    nodeDataVersion,
    projectSettingKey
} from '@ruimte/contracts/extension-storage';
import { NODE_ACCENT_COLORS } from '@ruimte/contracts/node-accents';
import type * as PublicClient from '../../../../packages/extension/client';
import type * as PublicTesting from '../../../../packages/extension/testing';
import { callHandler } from './server-api.ts';
import type { Entry, TestHost } from './test-host.ts';
import { givenArgs, heldContents, RUN_STOPPED, runTestCall, untilAborted } from './test-project-calls.ts';
import { NEW_NODE, Refused, wire } from './test-project.ts';
import { formatModule, nodeContextOf, react } from './test-react.ts';
import { linkedServerOf } from './test-server.ts';

type Result<Value> = PublicClient.Result<Value>;
type NodeRef = PublicClient.NodeRef;
type ViewRef = PublicClient.ViewRef;
type Format = ReturnType<typeof PublicClient.useLocale>['format'];
type Slots = Record<string, unknown>;
type Lazy = { component?: unknown; frame?: unknown };
type ProjectAreas = Pick<typeof PublicClient, keyof PublicClient.ProjectApi>;

function assertLazy(surface: Lazy, what: string): void {
    assertShape(lazyComponentProblem(surface, what));
}

/* A list of `extensions` the API takes, or a throw that says how to write one, as Ruimte throws it. */
function assertFileExtensions(call: string, extensions: unknown): void {
    const problem = fileExtensionsProblem(call, extensions);

    if (problem !== null) {
        throw new TypeError(problem);
    }
}

/* Gives the toast of a `host.busy` its end, unless it has one: only the first counts, as in Ruimte. */
function settleToast(host: TestHost, handle: PublicClient.BusyToast, end: Partial<PublicTesting.TestToast>): void {
    const toast = host.toastOf.get(handle);

    if (toast?.state === 'busy') {
        Object.assign(toast, end);
    }
}

function busyToast(host: TestHost, title: PublicClient.Text): PublicClient.BusyToast {
    const toast: PublicTesting.TestToast = { title: host.say(title), state: 'busy', text: null, announced: false, reveal: false };
    const handle: PublicClient.BusyToast = {
        done: (text) => settleToast(host, handle, { state: 'done', text: host.say(text) }),
        fail: (text) => settleToast(host, handle, { state: 'failed', text: host.say(text) })
    };

    host.toasts.push(toast);
    host.toastOf.set(handle, toast);

    return handle;
}

/*
 * What Ruimte holds before it draws anything for a render or a print: the permissions of the target, of its kind and,
 * for a canvas, of each node on it, then whether the kind renders to `format` at all, and an SVG of a canvas only of
 * vectors. A print asks for `pdf`, since the shell prints what it would put in one.
 */
function holdRender(host: TestHost, target: object, format: string, call: 'render' | 'print'): void {
    for (const permission of renderPermissions(target)) {
        host.permit(permission);
    }

    // A node or a view asks what its kind reads too, all of it before anything is drawn.
    const kind = renderedKind(host, target);

    for (const permission of (kind === null ? null : renderKindPermissions(kind)) ?? []) {
        host.permit(permission);
    }

    // A canvas reads what each of its nodes reads, so one node the extension may not read fails it whole.
    for (const permission of kind === 'canvas' ? renderMemberPermissions(renderedMemberKinds(host, target)) : []) {
        host.permit(permission);
    }

    const unavailable = renderUnavailable(kind, format);

    if (unavailable !== null) {
        throw new Refused('unavailable', call === 'print' && kind !== null ? `A ${kind} cannot be printed` : unavailable);
    }

    const vectors = kind === 'canvas' && format === 'svg' ? renderVectorProblem(renderedMemberKinds(host, target)) : null;

    if (vectors !== null) {
        throw new Refused('unavailable', vectors);
    }
}

/*
 * The kind of the node or view a render names, or null for a file, a component or HTML; one the host lacks is `not-found`.
 * Some nodes render as the canvas they all stand on.
 */
function renderedKind(host: TestHost, target: object): string | null {
    if ('nodes' in target) {
        const views = new Set<string>();

        for (const { id } of target.nodes as NodeRef[]) {
            const node = host.nodes.get(id);

            if (node === undefined) {
                throw new Refused('not-found', `There is no node ${id} in this project`);
            }

            views.add(node.viewId);
        }

        if (views.size !== 1) {
            throw new Refused('unavailable', 'The nodes are not all on one canvas');
        }

        return 'canvas';
    }

    if ('node' in target) {
        const { id } = target.node as NodeRef;
        const node = host.nodes.get(id);

        if (node === undefined) {
            throw new Refused('not-found', `There is no node ${id} in this project`);
        }

        return node.kind;
    }

    if ('view' in target) {
        const { id } = target.view as ViewRef;
        const view = host.views.find((candidate) => candidate.id === id);

        if (view === undefined) {
            throw new Refused('not-found', `There is no view ${id} in this project`);
        }

        return view.kind;
    }

    return null;
}

/* The kinds of the nodes a canvas or some nodes of one draw, which is what it asks permission for beside its own. */
function renderedMemberKinds(host: TestHost, target: object): string[] {
    if ('nodes' in target) {
        return (target.nodes as NodeRef[]).flatMap(({ id }) => host.nodes.get(id)?.kind ?? []);
    }

    if ('view' in target) {
        const { id } = target.view as ViewRef;

        return [...host.nodes.values()].filter((node) => node.viewId === id && !node.hidden).map((node) => node.kind);
    }

    return [];
}

export function useHost(host: TestHost): void {
    react().useSyncExternalStore(
        (listener) => host.subscribe(listener),
        () => host.snapshot()
    );
}

/* The listener of the last draw, as in Ruimte: one written inline is another each draw, and following it anew would tell of the open project each time. */
function useLatest<Listener>(listener: Listener): { current: Listener } {
    const latest = react().useRef(listener);

    react().useLayoutEffect(() => {
        latest.current = listener;
    }, [latest, listener]);

    return latest;
}

function overlaps(bounds: PublicClient.CanvasArea, area: PublicClient.CanvasArea): boolean {
    return bounds.x < area.x + area.width && area.x < bounds.x + bounds.width && bounds.y < area.y + area.height && area.y < bounds.y + bounds.height;
}

/* The canvas a surface draws on: the one of the node it draws, or the one in front. */
function useSurfaceCanvas(host: TestHost): string {
    const module = react();
    const nodeId = module.useContext<string | null>(nodeContextOf(module));

    return (nodeId === null ? undefined : host.nodes.get(nodeId)?.viewId) ?? host.activeViewId ?? '';
}

function removeTitle(count: number, word: 'node' | 'item'): string {
    return count === 1 ? `Remove 1 ${word}?` : `Remove ${count} ${word}s?`;
}

function removeBody(count: number, name: string): string {
    return count === 1 ? `${name} asks to remove it.` : `${name} asks to remove them.`;
}

interface TestServerCalls {
    call(method: string, ...args: unknown[]): Promise<Result<unknown>>;
}

/* A test server hears which project the test host has in front. */
function callTestServer(host: TestHost, server: TestServerCalls, method: string, args: unknown[]): Promise<Result<unknown>> {
    const linked = linkedServerOf.get(server);

    return linked === undefined
        ? server.call(method, ...args)
        : linked.callFrom({ project: host.project, say: (text: PublicClient.Text) => host.say(text) }, method, args);
}

/* A method of `server/` answers as `useServer` reads it: the value as JSON, `failed` for a throw, `not-found` for none. */
async function serverCall(host: TestHost, method: string, args: unknown[]): Promise<Result<unknown>> {
    const server = host.answers.server;

    if (server !== undefined && typeof (server as { call?: unknown }).call === 'function' && 'asked' in server) {
        const result = await callTestServer(host, server as TestServerCalls, method, args);

        host.calls.push({ method: `server ${method}`, args, result });

        if (!result.ok) {
            host.logs.push(`server ${method}: ${result.error.code}: ${result.error.message}`);
        }

        return result;
    }

    return host.settle(`server ${method}`, args, async () => {
        const { project } = host;
        const caller = project === null || project.folder === null ? null : { id: project.id, name: project.name, folder: project.folder };

        try {
            return wire(await callHandler((server ?? {}) as Record<string, unknown>, method, wire<unknown[]>(args), caller)) ?? null;
        } catch (e) {
            // A `refusal` a fake throws is the answer the test wrote.
            if (e instanceof Refused) {
                throw e;
            }

            // Any throw of `server/` is an answer on the machine, a TypeError too.
            const { code, message } = host.thrown(e);

            throw new Refused(code, message);
        }
    });
}

/* `reading` is what the component that calls `.use()` reads with, which only a hook has. */
function serverClient(host: TestHost, reading: () => AnswerReader<PublicClient.Result<unknown>> = () => host.serverAnswers.reader()): unknown {
    return new Proxy(
        {},
        {
            get(_target, method) {
                if (typeof method !== 'string') {
                    return undefined;
                }

                // With the project in front, which `server/` may answer by.
                const keyOf = (args: unknown[]): string => JSON.stringify([host.project?.id ?? null, method, args]);

                return Object.assign((...args: unknown[]) => serverCall(host, method, args), {
                    use: (...args: unknown[]) => react().use(reading().read(keyOf(args), () => serverCall(host, method, args))),
                    reload: (...args: unknown[]) => host.serverAnswers.reload(keyOf(args), () => serverCall(host, method, args))
                });
            }
        }
    );
}

type Field = PublicClient.ExtensionSettingField;

/* What an extension gave `defineExtensionSettings` or `defineProjectSettings`, in whichever of its shapes. */
export interface SettingsPage {
    id?: string;
    label?: PublicClient.Text;
    title?: PublicClient.Text;
    description?: PublicClient.Text;
    fields?: Field[];
    groups?: PublicClient.SettingGroup<Field>[];
    tabs?: SettingsPage[];
    component?: PublicClient.LazyComponent;
}

/* Every field of a page of settings, whatever tab or group it stands in. */
function settingFieldsOf(page: SettingsPage): Field[] {
    return [...(page.fields ?? []), ...(page.groups ?? []).flatMap((group) => group.fields), ...(page.tabs ?? []).flatMap(settingFieldsOf)];
}

/* The field of this key a page the extension defined draws. */
export function settingField(host: TestHost, of: 'settings' | 'projectSettings', key: string): Field | undefined {
    return host.definitions
        .flatMap(({ kind, definition }) => (kind === of ? settingFieldsOf(definition as SettingsPage) : []))
        .find((field) => field.key === key);
}

export function settingValue(host: TestHost, of: 'settings' | 'projectSettings', key: string): PublicClient.SettingValue | undefined {
    const field = settingField(host, of, key);
    // One of a project is on the machine, as the client keeps it, so a test server handed to this host reads the same value.
    const [values, kept] =
        of === 'projectSettings'
            ? [host.storage.machine, projectSettingKey(host.project?.id ?? '', key)]
            : field?.scope === 'machine'
              ? [host.storage.machine, machineSettingKey(key)]
              : [host.settings, key];

    return (Object.hasOwn(values, kept) ? values[kept] : field?.default) as PublicClient.SettingValue | undefined;
}

/* What a person set, wherever it is kept. */
export function settingsSet(host: TestHost): Record<string, PublicClient.SettingValue> {
    const kept = Object.entries(host.storage.machine).flatMap(([key, value]) => {
        const field = machineSettingOf(key);

        return field === null ? [] : [[field, value as PublicClient.SettingValue] as const];
    });

    return { ...host.settings, ...Object.fromEntries(kept) };
}

/* A person choosing a field, kept where that field says. */
export function chooseSetting(host: TestHost, of: 'settings' | 'projectSettings', key: string, value: PublicClient.SettingValue): void {
    if (of === 'projectSettings') {
        host.keep('machine', '', projectSettingKey(host.project?.id ?? '', key), value);
    } else if (settingField(host, 'settings', key)?.scope === 'machine') {
        host.keep('machine', '', machineSettingKey(key), value);
    } else {
        host.settings[key] = value;
        host.changed();
    }
}

function assertFields(what: string, page: object): void {
    const problem = settingFieldsProblem(settingFieldsOf(page));

    if (problem !== null) {
        throw new TypeError(`${what}: ${problem}`);
    }
}

function ask<Value>(answer: Value | ((options: never) => Value) | undefined, options: object, fallback: Value): Value {
    if (typeof answer === 'function') {
        return (answer as (options: object) => Value)(options);
    }

    return answer === undefined ? fallback : answer;
}

function cancelledRun(): Result<never> {
    return { ok: false, error: { code: 'cancelled', message: RUN_STOPPED } };
}

function iteratorOf(pieces: string[] | AsyncIterable<string>): AsyncIterator<string> | Iterator<string> {
    return Symbol.asyncIterator in pieces ? pieces[Symbol.asyncIterator]() : pieces[Symbol.iterator]();
}

/* The pieces of a run as they come. `answers['agents.stream']` gives them whole or one by one, and a run that is stopped ends with `cancelled`. */
async function* streamAgent(
    host: TestHost,
    assertHeld: () => void,
    prompt: string,
    { signal, ...options }: PublicClient.AgentRunOptions = {}
): AsyncGenerator<Result<{ text: string }>> {
    const asked = givenArgs([prompt, Object.keys(options).length === 0 ? undefined : options]);

    const refused = (): boolean => {
        try {
            host.permitCall('agents.stream');
            assertHeld();
            host.projectId();

            return false;
        } catch {
            return true;
        }
    };

    // Aborted before it began, so no run starts, as in Ruimte; a refusal still answers first, below.
    if (signal?.aborted === true && !refused()) {
        yield cancelledRun();

        return;
    }

    // The run sees the signal from before it starts, so a fixture that waits, also to start, ends once it is stopped.
    const stop = new AbortController();
    const stopRun = (): void => stop.abort(signal?.reason);
    const stopped = new Promise<'stopped'>((resolve) => {
        stop.signal.addEventListener('abort', () => resolve('stopped'), { once: true });
    });
    const answer = host.answerTo('agents.stream');
    const close = (iterator: AsyncIterator<string> | Iterator<string>): void => {
        void Promise.resolve(iterator.return?.()).catch(() => undefined);
    };
    let source: AsyncIterator<string> | Iterator<string> | null = null;

    signal?.addEventListener('abort', stopRun);

    try {
        const starting = host.settle('agents.stream', asked, () => {
            assertHeld();
            host.projectId();

            if (typeof answer !== 'function') {
                throw new Refused('unavailable', 'Nothing answers agents.stream in this test. Give it under answers');
            }

            // An iterable is read as it goes, so a fixture can give some pieces and then fail.
            return (answer as (prompt: string, options: object) => unknown)(prompt, { ...wire<object>(options), signal: stop.signal }) as
                | string[]
                | AsyncIterable<string>
                | Promise<string[]>;
        });
        const pieces = await Promise.race([starting, stopped]);

        // Stopped while it started: what the fixture hands over after that is closed unread.
        if (pieces === 'stopped') {
            void starting.then(
                (late) => {
                    if (late.ok) {
                        close(iteratorOf(late.value));
                    }
                },
                () => undefined
            );

            yield cancelledRun();

            return;
        }

        if (!pieces.ok) {
            yield pieces;

            return;
        }

        source = iteratorOf(pieces.value);

        while (!stop.signal.aborted) {
            let next: IteratorResult<string> | 'stopped';

            try {
                next = await Promise.race([source.next(), stopped]);
            } catch (e) {
                yield host.failure('agents.stream', asked, e);

                return;
            }

            // A run stopped while a piece was on its way says no more than that it was stopped, as in Ruimte.
            if (next === 'stopped' || stop.signal.aborted) {
                break;
            }

            if (next.done === true) {
                return;
            }

            yield { ok: true, value: { text: String(next.value) } };
        }

        yield cancelledRun();
    } finally {
        signal?.removeEventListener('abort', stopRun);

        // A loop that broke off stops the run with it, without waiting on a fixture that never ends.
        stop.abort();

        if (source !== null) {
            close(source);
        }
    }
}

/*
 * The areas of `ProjectApi` for the project in front, with what only a client has: a listener, the canvas in front and the person.
 * `assertHeld` refuses a call of `inProject` once its project is no longer in front, before anything of it is done.
 */
function projectAreas(host: TestHost, assertHeld: () => void = () => undefined): ProjectAreas {
    const areas = extensionProjectCalls((call, args) => host.call(call as ExtensionProjectCall, args, assertHeld));
    const settle = <Value>(what: string, args: unknown[], run: () => Value | Promise<Value>): Promise<Result<Value>> =>
        host.settle(what, args, () => {
            assertHeld();

            return run();
        });
    /* What has no Result to answer does nothing where a call would be refused. */
    const whileHeld =
        <Args extends unknown[]>(run: (...args: Args) => void) =>
        (...args: Args): void => {
            try {
                assertHeld();
            } catch {
                return;
            }

            run(...args);
        };

    return {
        ...areas,
        files: {
            ...areas.files,
            // Called back by `changeFile` of the test host, and by a write, for this path or anything under it.
            watch: (path: string, listener: (change: PublicClient.FileChange) => void) =>
                settle('files.watch', [path], () => host.watchFiles(path, (paths) => host.runHeard('files.watch', () => listener({ paths })))),
            open(path: string, at?: { line: number; column?: number }) {
                assertShape(openAtProblem(at));

                return settle('files.open', at === undefined ? [path] : [path, at], () => {
                    host.readableInProject(path);
                    host.opened.push({ kind: 'file', id: path, ...(at === undefined ? {} : { params: at }) });
                });
            }
        },
        git: {
            ...areas.git,
            openDiff(path: string, options?: { repository?: string; staged?: boolean }) {
                assertShape(openDiffProblem(path, options));

                return settle('git.openDiff', options === undefined ? [path] : [path, options], () => {
                    heldContents(host, [path], options);
                    host.opened.push({ kind: 'diff', id: path, ...(options === undefined ? {} : { params: options }) });
                });
            }
        },
        artifacts: {
            ...areas.artifacts,
            // Opens anything until the test says what is in Output, under `artifacts.list` of its answers.
            open: (artifact: { id: string }, options?: { version?: { id: string } }) =>
                settle('artifacts.open', options === undefined ? [artifact] : [artifact, options], async () => {
                    assertOptions('artifacts.open', options, OPEN_ARTIFACT_OPTIONS);
                    host.projectId();

                    const list = host.answerTo('artifacts.list') as PublicTesting.TestProjectAnswers['artifacts.list'];
                    const known = (await list?.())?.find((each) => each.id === artifact.id);

                    if (list !== undefined && known === undefined) {
                        throw new Refused('not-found', `There is no artifact ${artifact.id} in Output`);
                    }

                    const version = options?.version;

                    // The list names only the latest one, so an earlier one is taken by its word where there is any.
                    if (version !== undefined && known !== undefined && known.versions === 1 && known.latest.id !== version.id) {
                        throw new Refused('not-found', `There is no version ${version.id} of that artifact`);
                    }

                    host.opened.push({
                        kind: 'artifact',
                        id: artifact.id,
                        ...(options?.version === undefined ? {} : { params: { version: options.version } })
                    });
                })
        },
        views: {
            ...areas.views,
            // In the words the client asks its person.
            remove: (view: ViewRef) =>
                settle('views.remove', [view], () => {
                    host.projectId();

                    const { id, name } = host.viewNamed(view);
                    const title = name === '' ? 'Remove this separator?' : `Remove “${name}”?`;
                    const body = `${host.name} asks to remove it. What runs in it stops.`;

                    if (!host.ask('confirm', title, ask(host.answers.confirm, { title, body }, true), body)) {
                        return false;
                    }

                    host.removeView(id);

                    return true;
                }),
            open: whileHeld((view: ViewRef) => host.openView(view.id)),
            focus: whileHeld((view: ViewRef) => void host.focused.push(view.id))
        },
        agents: {
            ...areas.agents,
            stream(prompt: string, options?: PublicClient.AgentRunOptions) {
                assertOptions('agents.stream', options, STREAM_OPTIONS);

                return streamAgent(host, assertHeld, prompt, options);
            },
            // Not a client event, so `fire` cannot reach it; `showChat` does.
            onShow: (listener: (chat: NodeRef) => void) => host.listen('agents.onShow', (chat: NodeRef) => host.runHeard('agents.onShow', () => listener(chat)))
        },
        canvas: {
            ...areas.canvas,
            // A person confirms, as anywhere a node goes away.
            remove: (items: (NodeRef | PublicClient.TextRef)[]) =>
                settle('canvas.remove', [items], () => {
                    const ids = host.inFront(items.map((item) => item.id));

                    if (ids.length === 0) {
                        throw new Refused('not-found', 'None of these is on the canvas in front');
                    }

                    const title = removeTitle(ids.length, ids.some((id) => host.texts.has(id)) ? 'item' : 'node');
                    const body = removeBody(ids.length, host.name);

                    if (!host.ask('confirm', title, ask(host.answers.confirm, { title, body }, true), body)) {
                        return false;
                    }

                    host.remove(ids);

                    return true;
                }),
            select: whileHeld((nodes: NodeRef[]) => host.select(nodes.map((node) => node.id))),
            reveal: whileHeld((target: NodeRef) => {
                const canvas = host.nodes.get(target.id)?.viewId;

                if (canvas !== undefined) {
                    host.openView(canvas);
                }

                host.revealed.push(target.id);
            })
        }
        // Built from the list that `ProjectApi` types, so its keys are those of the type.
    } as unknown as ProjectAreas;
}

/*
 * What `useNodeData` hands a component to write with, over the data it drew: false once someone else changed that meanwhile. Its
 * own writes count as drawn, so a component writes twice before it draws again.
 */
function nodeDataSetter<Data>(host: TestHost, nodeId: string, drawn: Data): (next: Data | ((last: Data) => Data)) => boolean {
    let known = nodeDataVersion(drawn);

    return (next) => {
        const node = host.nodes.get(nodeId);

        if (node === undefined || (typeof next !== 'function' && nodeDataVersion(node.data) !== known)) {
            return false;
        }

        const data = wire(typeof next === 'function' ? (next as (last: Data) => Data)(node.data as Data) : next);

        host.changeNode(nodeId, { data });
        known = nodeDataVersion(data);

        return true;
    };
}

export function clientApi(host: TestHost) {
    const fullId = (id: string): string => `${host.id}/${id}`;
    const project = projectAreas(host);
    const entry = (definition: object, { title, ...details }: Omit<Entry, 'slots' | 'title'> & { title: PublicClient.Text; slots?: Slots }): void => {
        const slots = details.slots ?? {};
        const refused = proposedSlotRefusal(host.manifest, slots, host.proposedAllowed);

        if (refused !== null) {
            throw new Error(refused);
        }

        const added: Entry = { ...details, title: '', slots };

        host.speak(
            () => title,
            (said) => {
                added.title = said;
            }
        );
        host.addEntry(definition, added);
    };
    const mayProvide = (define: string, provided: string): void => {
        const permission = extensionPointOf('client', define)?.point.permission;

        if (permission !== undefined && !host.permissions.has(permission)) {
            throw new Error(missingPermissionMessage(host.name, permission));
        }

        const refused = extensionPointRefusal(host.manifest, 'client', define, provided, host.proposedAllowed);

        if (refused !== null) {
            throw new Error(refused);
        }
    };
    const useServerEvent = <Payload>(name: string, listener: (payload: Payload) => void): void => {
        const latest = useLatest(listener);

        react().useEffect(
            () => host.listen(`server:${name}`, (payload: Payload) => host.runHeard(`useServerEvent ${name}`, () => latest.current(payload))),
            [name, latest]
        );
    };
    const onServerEvent = <Payload>(name: string, listener: (payload: Payload) => void): (() => void) =>
        host.listen(`server:${name}`, (payload: Payload) => host.runHeard(`onServerEvent ${name}`, () => listener(payload)));
    const actionHandle = (id: string): PublicClient.ActionHandle & { actionId: string } => ({
        actionId: id,
        run: async (context?: object) => {
            const found = host.entries.find((each) => each.id === id);

            if (found !== undefined) {
                await host.runEntry(found, found.title, { ...host.baseContext(), ...context }, 'code');
            }
        },
        useRunning: () => {
            useHost(host);

            return host.runs.some((run) => run.actionId === id);
        }
    });

    const api = {
        definePanel<Params>(panel: { id: string; title: PublicClient.Text } & Lazy): PublicClient.PanelHandle<Params> {
            assertLazy(panel, `definePanel ${panel.id}`);
            host.record('panel', panel);
            host.panels[panel.id] = { title: '', badge: null, open: false, params: undefined };

            let title = panel.title;
            const state = () => host.panels[panel.id] as (typeof host.panels)[string];

            host.speak(
                () => title,
                (said) => {
                    state().title = said;
                }
            );

            return {
                open: (params?: Params) => {
                    // One panel shows at a time, so it takes the place of the one that was open.
                    for (const other of Object.values(host.panels)) {
                        other.open = false;
                    }

                    Object.assign(state(), { open: true, params });
                    host.opened.push({ kind: 'panel', id: panel.id, params });
                    host.changed();
                },
                close: () => {
                    state().open = false;
                    host.changed();
                },
                setBadge: (text: string | null) => {
                    state().badge = text;
                    host.changed();
                },
                setTitle: (next: PublicClient.Text) => {
                    title = next;
                    state().title = host.say(next);
                    host.changed();
                }
            };
        },
        defineSidebarCard(card: { id: string; title: PublicClient.Text; component: unknown }): void {
            assertLazy(card, `defineSidebarCard ${card.id}`);
            host.record('sidebarCard', card);
        },
        defineView<Params>(view: { id: string; title: PublicClient.Text } & Lazy): { open(params?: Params): void } {
            assertLazy(view, `defineView ${view.id}`);
            host.record('view', view);

            return {
                open: (params?: Params) => {
                    // Kept as a view of a kind Ruimte does not know, as the client's project keeps it, and so `useViews` reads it.
                    const { id } = host.addView('unknown', host.say(view.title));

                    host.opened.push({ kind: 'view', id: view.id, params });
                    host.openView(id);
                }
            };
        },
        defineNode(node: {
            id: string;
            title: PublicClient.Text;
            icon?: string;
            size?: { width: number; height: number };
            initialData?: unknown;
            dataVersion?: number;
            addFrom?: Slots;
            component?: unknown;
            frame?: unknown;
        }): void {
            assertLazy(node, `defineNode ${node.id}`);
            host.record('node', node);
            // Adding is an action like any other, by default where a person adds nodes.
            entry(node, {
                id: fullId(`node/${node.id}`),
                kind: 'action',
                title: node.title,
                ...(node.icon === undefined ? {} : { icon: node.icon }),
                slots: node.addFrom ?? { canvasMenu: true, commandPalette: true },
                run: (context) => {
                    host.addNode(
                        'extension',
                        { viewId: host.canvasInFront(), at: (context as { at?: { x: number; y: number } }).at ?? { x: 0, y: 0 } },
                        {
                            title: host.say(node.title),
                            extension: { id: host.id, type: node.id },
                            data: wire(startingData(node.initialData)),
                            ...(node.dataVersion === undefined ? {} : { dataVersion: node.dataVersion })
                        },
                        node.size ?? NEW_NODE
                    );
                }
            });
        },
        defineCanvasOverlay(overlay: { id: string; component: unknown; space?: 'screen' | 'canvas' | 'node' }): void {
            assertLazy(overlay, `defineCanvasOverlay ${overlay.id}`);

            if (overlay.space !== undefined && overlay.space !== 'screen' && overlay.space !== 'canvas' && overlay.space !== 'node') {
                throw new TypeError(`defineCanvasOverlay ${overlay.id}: space is screen, canvas or node`);
            }

            host.record('canvasOverlay', overlay);
        },
        defineFileViewer(viewer: { id: string; extensions: string[]; component: unknown }): void {
            assertLazy(viewer, `defineFileViewer ${viewer.id}`);
            assertFileExtensions(`defineFileViewer ${viewer.id}`, viewer.extensions);
            host.record('fileViewer', viewer);
        },
        defineMarkdownBlock(block: { language: string; component: unknown }): void {
            assertLazy(block, `defineMarkdownBlock ${block.language}`);
            host.record('markdownBlock', block);
        },
        defineOverlay<Params, Answer>(overlay: { id: string; component: unknown }): { open(params: Params): Promise<Answer | null>; close(): void } {
            assertLazy(overlay, `defineOverlay ${overlay.id}`);
            host.record('overlay', overlay);

            return {
                open: async (params: Params) => {
                    host.opened.push({ kind: 'overlay', id: overlay.id, params });

                    const answer = host.answers.overlays?.[overlay.id] as ((params: Params) => Answer | null) | undefined;

                    return answer === undefined ? null : ((await answer(params)) ?? null);
                },
                close: () => undefined
            };
        },
        defineToolResult(result: { id: string; component: unknown }): void {
            assertLazy(result, `defineToolResult ${result.id}`);
            host.record('toolResult', result);
        },
        definePaletteSource: (source: object): void => host.record('paletteSource', source),
        defineDiffViewer(viewer: { id: string; extensions: string[]; component: unknown }): void {
            assertLazy(viewer, `defineDiffViewer ${viewer.id}`);
            assertFileExtensions(`defineDiffViewer ${viewer.id}`, viewer.extensions);
            host.record('diffViewer', viewer);
        },
        defineLanguage(language: { id: string; name: string; extensions: string[]; filenames?: string[]; grammar: string }): void {
            mayProvide('defineLanguage', language.id);

            const problem = languageProblem(language);

            if (problem !== null) {
                throw new TypeError(problem);
            }

            host.record('language', language);
        },
        defineEditorDecoration(decoration: { id: string; provide(file: PublicClient.FileInfo, context: PublicClient.BaseContext): unknown }): {
            refresh(): void;
        } {
            mayProvide('defineEditorDecoration', decoration.id);
            host.record('editorDecoration', decoration);

            return {
                refresh: () => {
                    for (const ask of [...host.editors]) {
                        ask();
                    }
                }
            };
        },
        defineFileIcon(icon: { extensions: string[]; path: string }): void {
            assertFileExtensions('defineFileIcon', icon.extensions);
            host.record('fileIcon', icon);
        },
        defineVoiceAction: (action: object): void => host.record('voiceAction', action),
        defineTemplate(template: { id: string; title: PublicClient.Text; icon?: string; create(context: never): void | Promise<void> }): void {
            host.record('template', template);
            entry(template, {
                id: fullId(`template/${template.id}`),
                kind: 'action',
                title: template.title,
                ...(template.icon === undefined ? {} : { icon: template.icon }),
                slots: { canvasMenu: true },
                run: template.create as (context: object) => unknown
            });
        },
        defineCommand: (command: object): void => host.record('command', command),
        defineExtensionSettings(settings: {
            component?: unknown;
            fields?: unknown;
            groups?: unknown;
            tabs?: PublicClient.SettingsTab[];
            section?: PublicClient.SettingsSection;
        }): void {
            if (settings.tabs !== undefined) {
                const problem = settingsTabsProblem(settings.tabs);

                if (problem !== null) {
                    throw new TypeError(`defineExtensionSettings ${host.id}: ${problem}`);
                }

                for (const tab of settings.tabs) {
                    if ('component' in tab) {
                        assertLazy(tab, `defineExtensionSettings ${host.id}, tab ${tab.id}`);
                    }
                }
            } else if (settings.fields === undefined && settings.groups === undefined) {
                assertLazy(settings, `defineExtensionSettings ${host.id}`);
            }

            assertFields(`defineExtensionSettings ${host.id}`, settings);

            const { section } = settings;

            if (section !== undefined && section.group !== 'workspace' && section.group !== 'ai') {
                throw new TypeError(`defineExtensionSettings ${host.id}: a section stands in the group workspace or ai`);
            }

            if (section !== undefined) {
                host.logs.push(
                    'defineExtensionSettings: a section of its own in the settings is for the extensions Ruimte ships; this page stays under Extensions'
                );
            }

            host.record('settings', settings);
        },
        defineProjectSettings(settings: PublicClient.ProjectSettingsSection): void {
            mayProvide('defineProjectSettings', settings.id);
            assertFields(`defineProjectSettings ${settings.id}`, settings);
            host.record('projectSettings', settings);
        },
        defineAction(action: {
            id: string;
            title: PublicClient.Text;
            icon?: string;
            shortcut?: string;
            slots?: Slots;
            run(context: never): void | Promise<void>;
        }) {
            const problem = action.shortcut === undefined ? null : shortcutProblem(action.shortcut);

            if (problem !== null) {
                throw new Error(problem);
            }

            host.record('action', action);
            entry(action, {
                id: fullId(action.id),
                kind: 'action',
                title: action.title,
                ...(action.icon === undefined ? {} : { icon: action.icon }),
                slots: action.slots ?? {},
                run: action.run as (context: object) => unknown
            });

            return actionHandle(fullId(action.id));
        },
        defineMenu(menu: { id: string; title: PublicClient.Text; icon?: string; slots: object; items: unknown }): void {
            host.record('menu', menu);
            entry(menu, {
                id: fullId(menu.id),
                kind: 'menu',
                title: menu.title,
                ...(menu.icon === undefined ? {} : { icon: menu.icon }),
                slots: menu.slots as Slots,
                items: menu.items
            });
        },
        defineWidget(widget: { id: string; slots: object; component: unknown }): void {
            assertLazy(widget, `defineWidget ${widget.id}`);
            host.record('widget', widget);
            entry(widget, { id: fullId(widget.id), kind: 'widget', title: widget.id, slots: widget.slots as Slots });
        },
        useServer: <Server>(options: { reloadOn?: readonly string[] } = {}): PublicClient.ServerClient<Server> => {
            // Drawn again when `reload` drops a kept answer, so `.use()` asks once more.
            useHost(host);

            const reloadOn = (options.reloadOn ?? []).join('\n');

            react().useEffect(() => {
                const stops = (reloadOn === '' ? [] : reloadOn.split('\n')).map((name) => host.listen(`server:${name}`, () => host.serverAnswers.drop()));

                return () => {
                    for (const stop of stops) {
                        stop();
                    }
                };
            }, [reloadOn]);

            const [reads] = react().useState(() => {
                let reader = host.serverAnswers.reader();

                return { methods: serverClient(host, () => reader), draw: () => (reader = host.serverAnswers.reader()) };
            });
            const reader = reads.draw();

            react().useEffect(() => reader.hold(), [reader]);

            return reads.methods as PublicClient.ServerClient<Server>;
        },
        getServer: <Server>(): PublicClient.ServerCalls<Server> => serverClient(host) as PublicClient.ServerCalls<Server>,
        useServerEvent,
        serverEvents: () => ({ useEvent: useServerEvent, on: onServerEvent }),
        onDispose(listener: () => void | Promise<void>): void {
            host.disposers.push(listener);
        },
        onServerEvent,
        useUsageLimits(): ReturnType<typeof PublicClient.useUsageLimits> {
            host.hookPermission('useUsageLimits');

            const limits = host.answerTo('usage.limits');

            // A test server scripts the call, which this hook does not make.
            return Array.isArray(limits) ? (limits as ReturnType<typeof PublicClient.useUsageLimits>) : [];
        },
        useNodeData<Data>(): [Data, (next: Data | ((last: Data) => Data)) => boolean] {
            const module = react();
            const nodeId = module.useContext<string | null>(nodeContextOf(module));

            useHost(host);

            if (nodeId === null) {
                throw new Error('useNodeData only works in a node');
            }

            const data = host.nodes.get(nodeId)?.data as Data;

            return [data, nodeDataSetter(host, nodeId, data)];
        },
        useStorage<Value>(key: string, initial: Value, scope: PublicClient.StorageScope): [Value, (next: Value | ((last: Value) => Value)) => void] {
            if (!Object.hasOwn(host.storage, scope)) {
                throw new TypeError(`useStorage ${key}: scope is computer, project or machine`);
            }

            assertStorageKey('useStorage', key);
            useHost(host);

            // Of the project it draws in, which a setter still writes to after the person went elsewhere.
            const projectId = host.project?.id ?? '';
            const read = (): Value => {
                const value = host.drawnValue(scope, projectId, key);

                return (value === undefined ? initial : value) as Value;
            };

            return [
                read(),
                (next) => {
                    // Undefined crosses as no value at all, so the key reads its initial value again.
                    host.writeShown({ scope, projectId, key, value: typeof next === 'function' ? (next as (last: Value) => Value)(read()) : next });
                }
            ];
        },
        useProject: () => {
            useHost(host);

            return host.baseContext().project;
        },
        currentProject: () => (host.project === null ? null : { ...host.project }),
        inProject: ({ id }: { id: string }) => projectAreas(host, () => host.assertInFront(id)) as unknown as PublicClient.ClientProjectApi,
        useActiveView: () => {
            useHost(host);

            return host.activeViewId === null ? null : { id: host.activeViewId };
        },
        useViews: () => {
            useHost(host);

            return host.views.map((view) => ({ ...view }));
        },
        useSelection: () => {
            useHost(host);

            return host.selection.map((id) => host.info(id));
        },
        useEditorSelection() {
            host.hookPermission('useEditorSelection');
            useHost(host);

            return host.selectionInFront();
        },
        useSetting<Value extends PublicClient.SettingValue>(key: string): Value {
            useHost(host);

            return settingValue(host, 'settings', key) as Value;
        },
        useProjectSetting<Value extends PublicClient.SettingValue>(key: string): Value {
            useHost(host);

            return settingValue(host, 'projectSettings', key) as Value;
        },
        useMachine: () => ({ id: host.machineId }),
        useTheme: () => ({ side: host.theme }),
        // Any chat of the machine, on a canvas or in a view of its own, as the client reads it from the chats it hears of.
        useChat({ id: chatId }: NodeRef): PublicClient.ChatSummary | null {
            host.hookPermission('useChat');
            useHost(host);

            const chat = host.chats.get(chatId);

            if (chat === undefined) {
                return null;
            }

            const agent = host.nodeAgent(chatId);
            const summary = {
                id: chatId,
                provider: agent?.provider ?? chat.provider,
                status: agent?.status ?? chat.status,
                model: null,
                cwd: agent?.cwd ?? host.project?.folder ?? ''
            };

            return extensionChatFor(summary, host.permissions.has('agents.status'));
        },
        // A chat as a test reads it: its thread as text under its title, or that the machine has no chat of that id.
        Chat({ chat: { id } }: { chat: NodeRef }) {
            host.hookPermission('Chat');
            useHost(host);

            const chat = host.chats.get(id);

            return react().createElement('section', { 'aria-label': chat?.title ?? id }, chat === undefined ? `No chat ${id}` : chat.text) as ReturnType<
                typeof PublicClient.Chat
            >;
        },
        /*
         * A file as a test reads it: the text `files.readText` answers for its path, in an article named after it, marked
         * `data-render-pending` until it is there, or why it could not be read. Ruimte draws the document; a test reads its text.
         */
        FileDocument({ path }: { path: string }) {
            host.hookPermission('FileDocument');

            const module = react();
            const [read, setRead] = module.useState<{ text: string } | null>(null);

            module.useEffect(() => {
                let live = true;
                const settle = (text: string) => live && setRead({ text });

                Promise.resolve()
                    .then(() => runTestCall(host, 'files.readText', [path]) as Promise<string>)
                    .then(settle, (e: unknown) => settle(e instanceof Error ? e.message : String(e)));

                return () => {
                    live = false;
                };
            }, [path]);

            return module.createElement(
                'article',
                { 'aria-label': path, ...(read === null ? { 'data-render-pending': `the file ${path}` } : {}) },
                read?.text ?? ''
            ) as ReturnType<typeof PublicClient.FileDocument>;
        },
        // As it was written: only Ruimte draws it, and a test reads its words.
        Markdown: ({ text }: { text: string }) => react().createElement('div', { 'data-markdown': '' }, text) as ReturnType<typeof PublicClient.Markdown>,
        // Only a node of the canvas the surface is on, the one in front unless it draws a node: any other reads as unknown.
        useNode: ({ id }: NodeRef) => {
            useHost(host);

            const canvas = useSurfaceCanvas(host);

            return host.nodes.get(id)?.viewId === canvas ? host.info(id) : host.unknownNode(id, canvas);
        },
        useNodes: (filter?: (node: PublicClient.NodeInfo) => boolean) => {
            useHost(host);

            const nodes = host.nodesInFront();

            return filter === undefined ? nodes : nodes.filter(filter);
        },
        useLocale() {
            useHost(host);

            const { words } = host;

            return {
                language: host.language,
                // The same formatters a surface reads in Ruimte, in the language of this host.
                get format(): Format {
                    const format = formatModule<Format & { setFormatSource(source: object): unknown; FORMAT_LANGUAGE: string }>();

                    format.setFormatSource({ language: () => host.language, region: () => format.FORMAT_LANGUAGE, subscribe: () => () => undefined });

                    return format;
                },
                t: (key: string, values?: Record<string, string | number>) => extensionWord(words, host.language, key, values)
            };
        },
        useEvent<Name extends keyof PublicClient.ClientEvents>(name: Name, listener: (event: PublicClient.ClientEvents[Name]) => void): void {
            const latest = useLatest(listener);

            react().useEffect(() => host.follow('useEvent', name, (event: PublicClient.ClientEvents[Name]) => latest.current(event)), [name, latest]);
        },
        onEvent: <Name extends keyof PublicClient.ClientEvents>(name: Name, listener: (event: PublicClient.ClientEvents[Name]) => void) =>
            host.follow('onEvent', name, listener as (payload: never) => void),
        useAgents() {
            host.hookPermission('useAgents');
            useHost(host);

            return host.agents();
        },
        useAgent(target: NodeRef | ViewRef) {
            host.hookPermission('useAgent');
            useHost(host);

            return host.agentOf(target.id, useSurfaceCanvas(host));
        },
        useSubagents(chat: NodeRef | ViewRef) {
            host.hookPermission('useSubagents');
            useHost(host);

            return host.subagentsOf(chat.id, useSurfaceCanvas(host));
        },
        useProviders() {
            useHost(host);

            return host.providers.map((provider) => ({ ...provider }));
        },
        // The scopes of `useStorage`, which a test reads and changes as `storage` and `setStorage`.
        storage: { computer: store(host, 'computer'), machine: store(host, 'machine'), project: store(host, 'project') },
        useCanvasView<Value>(select: (view: PublicClient.CanvasView) => Value): Value {
            useHost(host);

            return select(host.canvasView);
        },
        useInView(node: NodeRef): boolean {
            useHost(host);

            const canvas = useSurfaceCanvas(host);
            const found = host.nodes.get(node.id);

            return found !== undefined && found.viewId === canvas && overlaps(found.bounds, host.canvasView.visible);
        },
        nodeColorValue(color: PublicClient.NodeColor): string {
            const value = (NODE_ACCENT_COLORS as Partial<Record<string, string>>)[color];

            if (value === undefined) {
                throw new TypeError(`nodeColorValue: ${String(color)} is no accent of Ruimte`);
            }

            return value;
        },
        ExtensionError,
        unwrap: unwrapExtensionResult,
        host: {
            async busy<Value>(
                work: { title: PublicClient.Text; nodes?: NodeRef[]; toast?: boolean },
                run: (signal: AbortSignal, toast?: PublicClient.BusyToast) => Value | Promise<Value>
            ): Promise<Value> {
                const tracked = { actionId: null, nodeIds: (work.nodes ?? []).map((node) => node.id) };
                const toast = work.toast === true ? busyToast(host, work.title) : null;

                host.runs.push(tracked);
                host.changed();

                try {
                    const { signal } = new AbortController();

                    return await (toast === null ? run(signal) : run(signal, toast));
                } finally {
                    if (toast !== null) {
                        settleToast(host, toast, { state: 'closed' });
                    }

                    host.runs.splice(host.runs.indexOf(tracked), 1);
                    host.changed();
                }
            },
            notify(text: PublicClient.Text, options?: { tone?: 'neutral' | 'error'; action?: { title: PublicClient.Text; run(): void } }): void {
                host.notifications.push({
                    text: host.say(text),
                    tone: options?.tone ?? 'neutral',
                    ...(options?.action === undefined ? {} : { action: host.say(options.action.title) })
                });
            },
            pickFolder: (initial?: string) =>
                host.settle('host.pickFolder', [initial], () => {
                    if (host.answers.pickFolder === undefined) {
                        throw new Refused('unavailable', 'Picking a folder needs the desktop app');
                    }

                    return host.ask('folder', initial ?? '', host.answers.pickFolder);
                }),
            saveFile: (file: { name: string; bytes: Uint8Array; mime: string; announce?: PublicClient.BusyToast }) => {
                assertShape(saveFileProblem(file, (toast) => host.toastOf.has(toast as PublicClient.BusyToast)));

                return host.settle('host.saveFile', [file], () => {
                    if (file.bytes.length > EXTENSION_FILE_MAX_BYTES) {
                        throw new Refused('limit', fileTooLargeMessage(file.name));
                    }

                    const answer = host.answers.saveFile;

                    if (answer === undefined) {
                        throw new Refused('unavailable', 'Saving a file needs the desktop app');
                    }

                    // What the extension changes in its array after the call is not what was saved, as on disk.
                    const bytes = file.bytes.slice();
                    const path = host.ask(
                        'save',
                        file.name,
                        typeof answer === 'function' ? answer({ name: file.name, mime: file.mime, size: bytes.length }) : answer
                    );

                    if (path !== null) {
                        host.saved.push({ name: file.name, mime: file.mime, bytes, path });

                        if (file.announce !== undefined) {
                            // In English whatever the language of the test, since the words are Ruimte's own.
                            const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
                            settleToast(host, file.announce, { state: 'done', text: `Saved ${name}`, announced: true, reveal: true });
                        }
                    }

                    return path;
                });
            },
            pickFile: (options?: { extensions?: string[] }) => {
                assertShape(pickFileProblem(options));

                const extensions = [...(options?.extensions ?? [])];

                return host.settle('host.pickFile', options === undefined ? [] : [options], () => {
                    const answer = host.answers.pickFile;

                    if (answer === undefined) {
                        throw new Refused('unavailable', 'Picking a file needs the desktop app');
                    }

                    const picked = typeof answer === 'function' ? answer({ extensions }) : answer;

                    host.ask('file', extensions.join(', '), picked === null ? null : picked.name);

                    if (picked === null) {
                        return null;
                    }

                    if (picked.bytes.length > EXTENSION_FILE_MAX_BYTES) {
                        throw new Refused('limit', fileTooLargeMessage(picked.name));
                    }

                    return { name: picked.name, bytes: picked.bytes.slice(), ...(picked.path === undefined ? {} : { path: picked.path }) };
                });
            },
            render<Props = {}>(target: PublicClient.RenderTarget<Props>, options: PublicClient.RenderOptions) {
                assertShape(renderProblem(target, options));

                return host.settle('host.render', [target, options], async () => {
                    holdRender(host, target, options.format, 'render');

                    const answer = host.answers.render;

                    if (answer === undefined) {
                        // Ruimte draws an HTML document in a browser too, but only Ruimte draws it; a test says what it is.
                        throw options.format === 'html'
                            ? new Refused('unavailable', 'The test host draws no HTML document: answer render under answers')
                            : new Refused('unavailable', `Rendering to ${options.format.toUpperCase()} needs the desktop app`);
                    }

                    if ('file' in target) {
                        host.inProject(target.file);
                    }

                    const bytes: unknown = await untilAborted(options.signal, async () => answer(target as PublicClient.RenderTarget<unknown>, options));

                    if (!isUint8Array(bytes)) {
                        throw new Refused('failed', 'render under answers has to give a Uint8Array');
                    }

                    if (bytes.byteLength > EXTENSION_FILE_MAX_BYTES) {
                        throw new Refused('limit', fileTooLargeMessage('The document'));
                    }

                    return new Uint8Array(bytes);
                });
            },
            print<Props = {}>(target: PublicClient.RenderTarget<Props>, options?: PublicClient.PrintOptions) {
                assertShape(printProblem(target, options));

                return host.settle('host.print', options === undefined ? [target] : [target, options], async () => {
                    holdRender(host, target, 'pdf', 'print');

                    const answer = host.answers.print;

                    if (answer === undefined) {
                        throw new Refused('unavailable', 'Printing needs the desktop app');
                    }

                    if ('file' in target) {
                        host.inProject(target.file);
                    }

                    // A person who closed the dialog is an answer, not a failure.
                    return (await answer(target as PublicClient.RenderTarget<unknown>, options ?? {})) !== false;
                });
            },
            openSettings(): void {
                host.opened.push({ kind: 'settings' });
            },
            confirm: async (options: { title: PublicClient.Text; body: PublicClient.Text; danger?: boolean }) => {
                const title = host.say(options.title);
                const body = host.say(options.body);

                return host.ask('confirm', title, ask(host.answers.confirm, { ...options, title, body }, true), body);
            },
            prompt: async (options: { title: PublicClient.Text; placeholder?: PublicClient.Text; initial?: string; masked?: boolean }) => {
                const title = host.say(options.title);
                const placeholder = options.placeholder === undefined ? {} : { placeholder: host.say(options.placeholder) };

                return host.ask('prompt', title, ask(host.answers.prompt, { ...options, title, ...placeholder }, null));
            },
            async pick<Item>(options: { title: PublicClient.Text; items: readonly Item[]; label(item: Item): PublicClient.Text }): Promise<Item | null> {
                const title = host.say(options.title);
                const items = [...options.items];
                const labels = items.map((item) => host.say(options.label(item)));
                const answer = ask(host.answers.pick, { title, labels }, null);
                const at = typeof answer === 'string' ? labels.indexOf(answer) : (answer ?? -1);

                host.ask('pick', title, labels[at] ?? null);

                return items[at] ?? null;
            },
            openUrl(url: string): void {
                host.opened.push({ kind: 'url', id: url });
            },
            copy: (given: string | PublicClient.ClipboardContent) => {
                if (typeof given !== 'string') {
                    assertShape(copyContentProblem(given));
                }

                return host.settle('host.copy', [given], async () => {
                    if (typeof given === 'string') {
                        await host.answers.copy?.(given);
                        host.copied.push(given);

                        return;
                    }

                    const refusal = copyContentRefusal(given);

                    if (refusal !== null) {
                        throw new Refused(refusal.code, refusal.message);
                    }

                    // As it was handed over: Ruimte cleans the html and adds its text, which this host leaves to the client.
                    const entry: PublicClient.ClipboardContent = {
                        ...(given.text === undefined ? {} : { text: given.text }),
                        ...(given.html === undefined ? {} : { html: given.html }),
                        ...(given.png === undefined ? {} : { png: given.png.slice() })
                    };

                    await host.answers.copy?.({ ...entry, ...(entry.png === undefined ? {} : { png: entry.png.slice() }) });
                    host.clipboard.push(entry);
                });
            }
        },
        ...project
    } satisfies typeof PublicClient;

    return withKnownOptions('client', api);
}

export type ClientApi = ReturnType<typeof clientApi>;

/*
 * A scope of `useStorage` outside a component, over what the test host holds of it. The test host has one project, so
 * `project` needs it open and keeps its keys as they are.
 */
function store(host: TestHost, scope: PublicClient.StorageScope): PublicClient.KeyStore {
    const path = `storage.${scope}`;
    const projectId = (): string => (scope === 'project' ? host.projectId() : '');

    return {
        get: async <Value>(key: string) => {
            assertStorageKey(`${path}.get`, key);

            return host.settle(`${path}.get`, [key], () => {
                const kept = host.valuesIn(scope, projectId());

                return (Object.hasOwn(kept, key) ? kept[key] : undefined) as Value | undefined;
            });
        },
        set: async (key, value) => {
            assertStorageKey(`${path}.set`, key);

            return host.settle(`${path}.set`, [key, value], () => host.keep(scope, projectId(), key, value));
        },
        delete: async (key) => {
            assertStorageKey(`${path}.delete`, key);

            return host.settle(`${path}.delete`, [key], () => host.keep(scope, projectId(), key, undefined));
        },
        // What a setting keeps on the machine is no key of the extension, and this host keeps those of a project apart.
        keys: async () => host.settle(`${path}.keys`, [], () => extensionKeysIn(Object.keys(host.valuesIn(scope, projectId())), null)),
        watch(key: string, listener: () => void): () => void {
            assertStorageKey(`${path}.watch`, key);

            let text = JSON.stringify(host.storage[scope][key] ?? null);

            return host.subscribe(() => {
                const next = JSON.stringify(host.storage[scope][key] ?? null);

                if (next !== text) {
                    text = next;
                    host.runHeard(`${path}.watch`, listener);
                }
            });
        }
    };
}
