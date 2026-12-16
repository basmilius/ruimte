import { parseExtensionActionInput, type ExtensionActionName } from '@ruimte/contracts/extension-actions';
/*
 * `@ruimte/extension/client` under `ruimte extension test`, over one test host: each `define*` is recorded, a call answers
 * what the host holds or what the test scripted, and a hook reads the host as React draws. Held to the public types, so a
 * member the API gains and the fake lacks breaks the check rather than an author's test.
 */
import {
    EXTENSION_FILE_MAX_BYTES,
    EXTENSION_PICK_MAX_BYTES,
    extensionActionInputToWire,
    extensionActionOutputGap,
    extensionActionOutputOf,
    extensionActionOutputToWire,
    extensionWord,
    fileExtensionsProblem,
    isCopyContent,
    lazyComponentProblem,
    missingPermissionMessage,
    shortcutProblem,
    unwrapExtensionResult
} from '@ruimte/contracts/extension-client';
import { contextSelection } from '@ruimte/contracts/extension-context';
import {
    extensionPointOf,
    extensionPointRefusal,
    languageProblem,
    projectSettingKey,
    proposedSlotRefusal,
    settingsTabsProblem
} from '@ruimte/contracts/extension-providers';
import { extensionChatFor } from '@ruimte/contracts/extension-results';
import { NODE_ACCENT_COLORS } from '@ruimte/contracts/node-accents';
import type * as PublicClient from '../../../../packages/extension/client';
import { terminalProfileRefusal, terminalWriteRefusal } from './policy.ts';
import { callHandler, MissingHandler } from './server-api.ts';
import { NEW_NODE, Refused, wire, type Entry, type TestHost } from './test-host.ts';
import { formatModule, nodeContextOf, react } from './test-react.ts';

type Result<Value> = PublicClient.Result<Value>;
type NodeRef = PublicClient.NodeRef;
type ViewRef = PublicClient.ViewRef;
type Format = ReturnType<typeof PublicClient.useLocale>['format'];
type Slots = Record<string, unknown>;
type Lazy = { component?: unknown; frame?: unknown };

const ARRANGE_GAP = 40;
const RUN_STOPPED = 'The run was stopped';

function assertLazy(surface: Lazy, what: string): void {
    const problem = lazyComponentProblem(surface, what);

    if (problem !== null) {
        throw new TypeError(problem);
    }
}

/* A list of `extensions` the API takes, or a throw that says how to write one, as Ruimte throws it. */
function assertFileExtensions(call: string, extensions: unknown): void {
    const problem = fileExtensionsProblem(call, extensions);

    if (problem !== null) {
        throw new TypeError(problem);
    }
}

function useHost(host: TestHost): void {
    react().useSyncExternalStore(
        (listener) => host.subscribe(listener),
        () => host.snapshot()
    );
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

function removeTitle(count: number): string {
    return count === 1 ? 'Remove 1 node?' : `Remove ${count} nodes?`;
}

function removeBody(count: number, name: string): string {
    return count === 1 ? `${name} asks to remove it.` : `${name} asks to remove them.`;
}

/* A method of `server/` answers as `useServer` reads it: the value as JSON, `failed` for a throw, `not-found` for none. */
async function serverCall(host: TestHost, method: string, args: unknown[]): Promise<Result<unknown>> {
    const server = host.answers.server;

    if (server !== undefined && typeof (server as { call?: unknown }).call === 'function' && 'asked' in server) {
        const result = (await (server as { call(method: string, ...args: unknown[]): Promise<Result<unknown>> }).call(method, ...args)) as Result<unknown>;

        host.calls.push({ method: `server ${method}`, args, result });

        if (!result.ok) {
            host.logs.push(`server ${method}: ${result.error.code}: ${result.error.message}`);
        }

        return result;
    }

    return host.settle(`server ${method}`, args, async () => {
        try {
            return wire(await callHandler((server ?? {}) as Record<string, unknown>, method, wire<unknown[]>(args))) ?? null;
        } catch (e) {
            if (e instanceof MissingHandler) {
                throw new Refused('not-found', e.message);
            }

            // Any throw of `server/` answers `failed` on the machine, a TypeError too.
            throw e instanceof TypeError ? new Error(e.message) : e;
        }
    });
}

function serverClient(host: TestHost): unknown {
    return new Proxy(
        {},
        {
            get(_target, method) {
                if (typeof method !== 'string') {
                    return undefined;
                }

                return Object.assign((...args: unknown[]) => serverCall(host, method, args), {
                    use(...args: unknown[]) {
                        const key = JSON.stringify([method, args]);
                        let pending = host.serverCache.get(key);

                        if (pending === undefined) {
                            pending = serverCall(host, method, args);
                            host.serverCache.set(key, pending);
                        }

                        return react().use(pending);
                    },
                    reload(...args: unknown[]) {
                        if (host.serverCache.delete(JSON.stringify([method, args]))) {
                            host.changed();
                        }
                    }
                });
            }
        }
    );
}

/* `launches.start` for `launch.start`, each behind the permission of its action and checked by the machine's own schema. */
function machineCalls<Name extends ExtensionActionName>(
    host: TestHost,
    area: string,
    names: readonly Name[]
): Record<string, (input?: object) => Promise<Result<unknown>>> {
    return Object.fromEntries(
        names.map((action) => {
            const verb = action.slice(action.indexOf('.') + 1);
            const path = `${area}.${verb}`;

            return [
                verb,
                (input: object = {}) =>
                    host.settle(path, [input], async () => {
                        const project = host.projectId();
                        const parsed = parseExtensionActionInput(action, wire(extensionActionInputToWire(action, input)));

                        if (!parsed.ok) {
                            throw new TypeError(`${path}: ${parsed.message}`);
                        }

                        const run = (host.answers['machine.run'] as Record<string, ((input: unknown, project: NodeRef) => unknown) | undefined> | undefined)?.[
                            action
                        ];

                        if (run === undefined) {
                            throw new Refused('unavailable', `Nothing answers ${action} in this test. Give it under answers['machine.run']`);
                        }

                        const output = wire(extensionActionOutputToWire(action, await run(parsed.input, { id: project })));
                        const gap = extensionActionOutputGap(action, output);

                        if (gap !== null) {
                            throw new Refused('unsupported', gap);
                        }

                        return extensionActionOutputOf(action, output);
                    })
            ];
        })
    );
}

/* What an agent reads of a node of this kind: its `text`, which a test seeds. Each kind takes its own permission, so another kind reads nothing. */
function nodeText(host: TestHost, id: string, kind: 'terminal' | 'chat'): string {
    host.projectId();

    // A chat is the machine's, with or without a node, so one in a view of its own reads too.
    const chat = kind === 'chat' ? host.chats.get(id) : undefined;

    if (chat !== undefined) {
        return chat.text;
    }

    const node = host.nodes.get(id);

    if (node?.kind !== kind) {
        throw new Refused('not-found', `No ${kind} ${id} in this project`);
    }

    return node.text;
}

function settingDefault(host: TestHost, of: 'settings' | 'projectSettings', key: string): unknown {
    for (const { kind, definition } of host.definitions) {
        if (kind !== of) {
            continue;
        }

        const settings = definition as { fields?: PublicClient.SettingField[]; groups?: PublicClient.SettingGroup[]; tabs?: PublicClient.SettingsTab[] };
        const pages = [settings, ...(settings.tabs ?? [])] as { fields?: PublicClient.SettingField[]; groups?: PublicClient.SettingGroup[] }[];
        const field = pages.flatMap((page) => page.fields ?? page.groups?.flatMap((group) => group.fields) ?? []).find((each) => each.key === key);

        if (field !== undefined) {
            return field.default;
        }
    }

    return undefined;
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

export function clientApi(host: TestHost) {
    const fullId = (id: string): string => `${host.id}/${id}`;
    // A call that reads under a folder of the project, which the client host checks before it asks the machine.
    const inFolder = <Value>(what: string, path: string, args: unknown[]): Promise<Result<Value>> =>
        host.settle(what, args, () => {
            host.inProject(path);

            return host.scripted<Value>(what, args);
        });
    // Bytes do not survive the JSON a scripted answer otherwise goes through, so a read or a render answers them as they came.
    const readBytes = async (path: string): Promise<Uint8Array> => {
        const answer = host.answers['files.readBytes'];

        if (answer === undefined) {
            throw new Refused('unavailable', 'Nothing answers files.readBytes in this test. Give it under answers');
        }

        return new Uint8Array(await answer(path));
    };
    const rendered = async (what: 'render.file' | 'render.component', args: unknown[], signal: AbortSignal | undefined): Promise<PublicClient.Rendered> => {
        const answer = host.answers[what] as ((...values: unknown[]) => Uint8Array | Promise<Uint8Array>) | undefined;
        const stop = (): never => {
            throw new Refused('cancelled', 'The render was stopped');
        };

        if (signal?.aborted === true) {
            stop();
        }

        if (answer === undefined) {
            throw new Refused('unsupported', `Nothing answers ${what} in this test, as in a browser. Give it under answers`);
        }

        const bytes = new Uint8Array(await answer(...wire<unknown[]>(args)));

        if (signal?.aborted === true) {
            stop();
        }

        return { data: bytes, mime: 'application/pdf' };
    };
    // A write answers the version it wrote, `2` when the test's answer names none.
    const written = async (what: 'files.write' | 'files.writeBytes', path: string, contents: string | Uint8Array, options?: PublicClient.WriteOptions) => {
        host.inProject(path);

        const answer = host.answers[what] as ((...values: unknown[]) => unknown) | undefined;

        if (answer === undefined) {
            throw new Refused('unavailable', `Nothing answers ${what} in this test. Give it under answers`);
        }

        const version = await answer(
            path,
            typeof contents === 'string' ? contents : new Uint8Array(contents),
            ...(options === undefined ? [] : [wire(options)])
        );

        return typeof version === 'string' ? version : '2';
    };
    const renderOptions = (what: string, options: PublicClient.RenderOptions): Omit<PublicClient.RenderOptions, 'signal'> => {
        if (options?.format !== 'pdf') {
            throw new TypeError(`${what} renders only format 'pdf'`);
        }

        if (options.signal !== undefined && !(options.signal instanceof AbortSignal)) {
            throw new TypeError(`${what} takes signal as an AbortSignal`);
        }

        const { signal: _signal, ...rest } = options;

        return rest;
    };
    const entry = (definition: object, details: Omit<Entry, 'slots'> & { slots?: Slots }): void => {
        const slots = details.slots ?? {};
        const refused = proposedSlotRefusal(host.manifest, slots, host.proposedAllowed);

        if (refused !== null) {
            throw new Error(refused);
        }

        host.addEntry(definition, { ...details, slots });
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
        react().useEffect(() => host.listen(`server:${name}`, listener as (payload: never) => void), [name, listener]);
    };
    const onServerEvent = <Payload>(name: string, listener: (payload: Payload) => void): (() => void) =>
        host.listen(`server:${name}`, listener as (payload: never) => void);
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

    return {
        definePanel<Params>(panel: { id: string; title: string } & Lazy): PublicClient.PanelHandle<Params> {
            assertLazy(panel, `definePanel ${panel.id}`);
            host.record('panel', panel);
            host.panels[panel.id] = { title: panel.title, badge: null, open: false, params: undefined };

            const state = () => host.panels[panel.id] as (typeof host.panels)[string];

            return {
                open: (params?: Params) => {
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
                setTitle: (title: string) => {
                    state().title = title;
                    host.changed();
                }
            };
        },
        defineSidebarCard(card: { id: string; title: string; component: unknown }): void {
            assertLazy(card, `defineSidebarCard ${card.id}`);
            host.record('sidebarCard', card);
        },
        defineView<Params>(view: { id: string; title: string } & Lazy): { open(params?: Params): void } {
            assertLazy(view, `defineView ${view.id}`);
            host.record('view', view);

            return {
                open: (params?: Params) => {
                    // Kept as a view of a kind Ruimte does not know, as the client's project keeps it, and so `useViews` reads it.
                    const { id } = host.addView('unknown', view.title);

                    host.opened.push({ kind: 'view', id: view.id, params });
                    host.openView(id);
                }
            };
        },
        defineNode(node: {
            id: string;
            title: string;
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
                        (context as { at?: { x: number; y: number } }).at ?? { x: 0, y: 0 },
                        {
                            title: node.title,
                            extension: { id: host.id, type: node.id },
                            data: wire(node.initialData ?? {}),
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
        defineEditorDecoration(decoration: { id: string; provide(file: PublicClient.FileInfo): unknown }): { refresh(): void } {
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
        defineTemplate(template: { id: string; title: string; icon?: string; create(context: never): void | Promise<void> }): void {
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
        defineProjectSettings(settings: PublicClient.ProjectSettings): void {
            mayProvide('defineProjectSettings', settings.id);
            host.record('projectSettings', settings);
        },
        defineAction(action: { id: string; title: string; icon?: string; shortcut?: string; slots?: Slots; run(context: never): void | Promise<void> }) {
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
        defineMenu(menu: { id: string; title: string; icon?: string; slots: object; items: unknown }): void {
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
                const stops = (reloadOn === '' ? [] : reloadOn.split('\n')).map((name) =>
                    host.listen(`server:${name}`, () => {
                        if (host.serverCache.size > 0) {
                            host.serverCache.clear();
                            host.changed();
                        }
                    })
                );

                return () => {
                    for (const stop of stops) {
                        stop();
                    }
                };
            }, [reloadOn]);

            return serverClient(host) as PublicClient.ServerClient<Server>;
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

            return host.answers['usage.limits'] ?? [];
        },
        useNodeData<Data>(): [Data, (next: Data) => void] {
            const module = react();
            const nodeId = module.useContext<string | null>(nodeContextOf(module));

            useHost(host);

            if (nodeId === null) {
                throw new Error('useNodeData only works in a node');
            }

            return [host.nodes.get(nodeId)?.data as Data, (next) => host.changeNode(nodeId, { data: wire(next) })];
        },
        useStorage<Value>(key: string, initial: Value, scope: PublicClient.StorageScope): [Value, (next: Value) => void] {
            if (!Object.hasOwn(host.storage, scope)) {
                throw new TypeError(`useStorage ${key}: scope is computer, project or machine`);
            }

            useHost(host);

            const values = host.storage[scope];

            return [
                (Object.hasOwn(values, key) ? values[key] : initial) as Value,
                (next) => {
                    // Undefined crosses as no value at all, so the key reads its initial value again.
                    if (next === undefined) {
                        delete values[key];
                    } else {
                        values[key] = wire(next);
                    }

                    host.changed();
                }
            ];
        },
        useProject: () => {
            useHost(host);

            return { id: host.project?.id ?? '', name: host.project?.name ?? '' };
        },
        useActiveView: () => {
            useHost(host);

            return { id: host.activeViewId ?? '' };
        },
        useViews: () => {
            useHost(host);

            return host.views.map((view) => ({ ...view }));
        },
        useSelection: () => {
            useHost(host);

            return host.selection.map((id) => host.info(id));
        },
        useSetting<Value extends boolean | string>(key: string): Value {
            useHost(host);

            return (Object.hasOwn(host.settings, key) ? host.settings[key] : settingDefault(host, 'settings', key)) as Value;
        },
        useProjectSetting<Value extends boolean | string>(key: string): Value {
            useHost(host);

            // On the machine, as the client keeps it, so a test server handed to this host reads the same value.
            const kept = projectSettingKey(host.project?.id ?? '', key);

            return (Object.hasOwn(host.storage.machine, kept) ? host.storage.machine[kept] : settingDefault(host, 'projectSettings', key)) as Value;
        },
        useMachine: () => ({ id: host.machineId }),
        useTheme: () => ({ side: host.theme }),
        // A test host draws no render, so there is nothing to hold.
        useRenderReady: () => () => undefined,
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
            react().useEffect(() => host.follow('useEvent', name, listener as (payload: never) => void), [name, listener]);
        },
        onEvent: <Name extends keyof PublicClient.ClientEvents>(name: Name, listener: (event: PublicClient.ClientEvents[Name]) => void) =>
            host.follow('onEvent', name, listener as (payload: never) => void),
        useAgents() {
            host.hookPermission('useAgents');
            useHost(host);

            return host
                .nodesInFront()
                .filter((node) => node.kind === 'chat' || node.kind === 'terminal')
                .map((node) => ({ id: node.id, title: node.title, status: node.agent?.status ?? 'idle' }));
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
        unwrap: unwrapExtensionResult,
        host: {
            async busy<Value>(work: { title: string; nodes?: NodeRef[] }, run: (signal: AbortSignal) => Value | Promise<Value>): Promise<Value> {
                const tracked = { actionId: null, nodeIds: (work.nodes ?? []).map((node) => node.id) };

                host.runs.push(tracked);
                host.changed();

                try {
                    return await run(new AbortController().signal);
                } finally {
                    host.runs.splice(host.runs.indexOf(tracked), 1);
                    host.changed();
                }
            },
            notify(text: string, options?: { tone?: 'neutral' | 'error'; action?: { title: string; run(): void } }): void {
                host.notifications.push({ text, tone: options?.tone ?? 'neutral', ...(options?.action === undefined ? {} : { action: options.action.title }) });
            },
            pickFolder: (initial?: string) =>
                host.settle('host.pickFolder', [initial], () => host.ask('folder', initial ?? '', host.answers.pickFolder ?? null)),
            openSettings(): void {
                host.opened.push({ kind: 'settings' });
            },
            confirm: async (options: { title: string; body: string; danger?: boolean }) =>
                host.ask('confirm', options.title, ask(host.answers.confirm, options, true), options.body),
            prompt: async (options: { title: string; placeholder?: string; initial?: string; masked?: boolean }) =>
                host.ask('prompt', options.title, ask(host.answers.prompt, options, null)),
            async pick<Item>(options: { title: string; items: readonly Item[]; label(item: Item): string }): Promise<Item | null> {
                const labels = options.items.map(options.label);
                const answer = host.ask('pick', options.title, ask(host.answers.pick, { title: options.title, labels }, null));

                return answer === null ? null : (options.items[labels.indexOf(answer)] ?? null);
            },
            openUrl(url: string): void {
                host.opened.push({ kind: 'url', id: url });
            },
            copy: (content: string | PublicClient.CopyContent) =>
                host.settle('host.copy', [content], async () => {
                    if (typeof content !== 'string' && !isCopyContent(content)) {
                        throw new TypeError('host.copy takes a string, or text, html or png');
                    }

                    host.copied.push(content);
                }),
            saveFile: (options: { name: string; data: Uint8Array | string; mime: string }) =>
                host.settle('host.saveFile', [options], async () => {
                    if (typeof options?.name !== 'string' || options.name === '' || typeof options.mime !== 'string') {
                        throw new TypeError('host.saveFile takes a name and a mime');
                    }

                    if (typeof options.data !== 'string' && !(options.data instanceof Uint8Array)) {
                        throw new TypeError('host.saveFile takes data as a string or a Uint8Array');
                    }

                    const name = host.ask('save', options.name, host.answers.saveFile ?? null);

                    if (name === null) {
                        return null;
                    }

                    host.saved.push({ name, mime: options.mime, data: options.data });

                    return { name, finished: true };
                }),
            pickFile: (options?: { extensions?: string[]; maxBytes?: number }) =>
                host.settle('host.pickFile', [options], async () => {
                    const maxBytes = options?.maxBytes ?? EXTENSION_PICK_MAX_BYTES;

                    if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
                        throw new TypeError('host.pickFile takes maxBytes as a whole number above 0');
                    }

                    if (options?.extensions !== undefined) {
                        assertFileExtensions('host.pickFile', options.extensions);
                    }

                    const picked = host.ask('file', (options?.extensions ?? []).join(', '), host.answers.pickFile ?? null);

                    if (picked !== null && picked.bytes.length > maxBytes) {
                        throw new Refused('limit', `${picked.name} has ${picked.bytes.length} bytes, over the ${maxBytes} this call takes`);
                    }

                    return picked;
                })
        },
        render: {
            file: (path: string, options: PublicClient.RenderOptions) =>
                host.settle('render.file', [path, options], async () => {
                    const plain = renderOptions('render.file', options);

                    host.inProject(path);

                    if (!/\.(md|markdown|mdx)$/i.test(path)) {
                        throw new Refused('unsupported', `${path} has no document view to render, only a markdown file has one`);
                    }

                    return rendered('render.file', [path, plain], options.signal);
                }),
            component: <Props extends object>(component: PublicClient.LazyComponent<Props>, options: PublicClient.RenderOptions & { props?: Props }) =>
                host.settle('render.component', [options], async () => {
                    const plain = renderOptions('render.component', options);

                    if (typeof component !== 'function') {
                        throw new TypeError('render.component takes a function that imports a component');
                    }

                    return rendered('render.component', [plain], options.signal);
                })
        },
        files: {
            readText: ((path: string, options?: { version: true }) =>
                host.settle('files.readText', [path], async () => {
                    host.readableInProject(path);

                    const read = await host.scripted<string | PublicClient.VersionedText>('files.readText', options === undefined ? [path] : [path, options]);
                    const versioned = typeof read === 'string' ? { text: read, version: '1' } : read;

                    return options?.version === true ? versioned : versioned.text;
                })) as typeof PublicClient.files.readText,
            readBytes: ((path: string, options?: { version: true }) =>
                host.settle('files.readBytes', [path], async () => {
                    host.readableInProject(path);

                    const bytes = await readBytes(path);

                    return options?.version === true ? { bytes, version: '1' } : bytes;
                })) as typeof PublicClient.files.readBytes,
            write: (path: string, text: string, options?: PublicClient.WriteOptions) =>
                host.settle('files.write', [path, text], () => written('files.write', path, text, options)),
            writeBytes: (path: string, bytes: Uint8Array, options?: PublicClient.WriteOptions) =>
                host.settle('files.writeBytes', [path], () => {
                    if (!(bytes instanceof Uint8Array)) {
                        throw new TypeError('files.writeBytes takes a Uint8Array');
                    }

                    if (bytes.byteLength > EXTENSION_FILE_MAX_BYTES) {
                        throw new Refused('limit', `One write carries at most ${EXTENSION_FILE_MAX_BYTES} bytes`);
                    }

                    return written('files.writeBytes', path, bytes, options);
                }),
            list: (folder: string) =>
                host.settle('files.list', [folder], () => {
                    host.readableInProject(folder);

                    return host.scripted<PublicClient.FileEntry[]>('files.list', [folder]);
                }),
            find: async (options: PublicClient.FindFiles = {}) => {
                if (options.extensions !== undefined) {
                    assertFileExtensions('files.find', options.extensions);
                }

                return inFolder<PublicClient.FoundFiles>('files.find', options.folder ?? '.', [options]);
            },
            // Called back by `changeFile` of the test host, for this path or anything under it.
            watch: (path: string, listener: (change: PublicClient.FileChange) => void) =>
                host.settle('files.watch', [path], () => {
                    const watch = { path: host.readableInProject(path), listener };

                    host.watches.add(watch);

                    return () => {
                        host.watches.delete(watch);
                    };
                }),
            open: (path: string) =>
                host.settle('files.open', [path], async () => {
                    host.readableInProject(path);
                    host.opened.push({ kind: 'file', id: path });
                })
        },
        git: {
            status: (options: { repository?: string } = {}) => inFolder<PublicClient.GitStatus>('git.status', options.repository ?? '.', [options]),
            diff: (options: { path: string; repository?: string; staged?: boolean }) =>
                inFolder<PublicClient.GitFileDiff>('git.diff', options.repository ?? '.', [options]),
            log: (options: { repository?: string; limit?: number } = {}) => inFolder<PublicClient.GitCommit[]>('git.log', options.repository ?? '.', [options])
        },
        launches: machineCalls(host, 'launches', [
            'launch.list',
            'launch.read',
            'launch.start',
            'launch.restart',
            'launch.stop',
            'launch.create',
            'launch.edit'
        ]) as unknown as typeof PublicClient.launches,
        routines: machineCalls(host, 'routines', ['routine.list', 'routine.run', 'routine.pause', 'routine.resume']) as unknown as typeof PublicClient.routines,
        artifacts: machineCalls(host, 'artifacts', ['artifact.list', 'artifact.read', 'artifact.publish']) as unknown as typeof PublicClient.artifacts,
        browser: machineCalls(host, 'browser', [
            'browser.inspect',
            'browser.navigate',
            'browser.back',
            'browser.forward',
            'browser.reload',
            'browser.screenshot'
        ]) as unknown as typeof PublicClient.browser,
        devices: machineCalls(host, 'devices', [
            'device.list',
            'device.inspect',
            'device.screenshot',
            'device.tap',
            'device.launch'
        ]) as unknown as typeof PublicClient.devices,
        terminals: {
            read: (terminal: NodeRef) =>
                host.settle('terminals.read', [terminal], () => host.scripted('terminals.read', [terminal], () => nodeText(host, terminal.id, 'terminal'))),
            open: (options: { profile?: string; title?: string; cwd?: string; near?: NodeRef[] } = {}) =>
                host.settle('terminals.open', [options], () => {
                    const { profile, title, cwd } = options;
                    const refused = profile === undefined ? null : terminalProfileRefusal(host.manifest, profile, host.proposedAllowed);

                    if (refused !== null) {
                        throw new Refused(refused.code, refused.message);
                    }

                    const opened = host.addNode('terminal', host.beside(options.near), {
                        ...(title === undefined ? {} : { title }),
                        ...(cwd === undefined ? {} : { path: cwd })
                    });

                    host.terminals.push({
                        id: opened.id,
                        openedBy: 'extension',
                        needsYou: false,
                        written: [],
                        ...(profile === undefined ? {} : { profile }),
                        ...(title === undefined ? {} : { title }),
                        ...(cwd === undefined ? {} : { cwd })
                    });

                    return opened;
                }),
            write: (terminal: NodeRef, text: string) =>
                host.settle('terminals.write', [terminal, text], () => {
                    const opened = host.terminals.find((candidate) => candidate.id === terminal.id);
                    const record = opened === undefined ? null : { openedBy: opened.openedBy === 'extension' ? host.id : undefined };
                    const refused = terminalWriteRefusal(host.id, terminal.id, record, opened?.needsYou === true);

                    if (refused !== null) {
                        throw new Refused(refused.code, refused.message);
                    }

                    opened?.written.push(text);

                    return undefined;
                })
        },
        database: {
            connections: () => host.settle('database.connections', [], () => host.scripted<{ id: string; name: string }[]>('database.connections', [])),
            query: (connection: PublicClient.DatabaseConnectionRef, sql: string) =>
                host.settle('database.query', [connection, sql], () => {
                    host.projectId();

                    return host.scripted<{ columns: string[]; rows: PublicClient.DatabaseValue[][]; hasMore: boolean }>('database.query', [connection, sql]);
                })
        },
        chats: {
            list: () =>
                host.settle('chats.list', [], async () => {
                    const seesStatus = host.permissions.has('agents.status');

                    return (await host.scripted<PublicClient.ChatSummary[]>('chats.list', [])).map((chat) => extensionChatFor(chat, seesStatus));
                }),
            // A test host keeps no seq of a chat, so it reads the whole thread, as a machine does for a `since` it cannot answer.
            read: (chat: NodeRef, options: { since?: number } = {}) =>
                host.settle('chats.read', options.since === undefined ? [chat] : [chat, options], () =>
                    host.scripted<PublicClient.ChatThread>('chats.read', [chat, options], () => ({
                        text: nodeText(host, chat.id, 'chat'),
                        seq: 0,
                        whole: true
                    }))
                ),
            send: (chat: NodeRef, text: string) =>
                host.settle('chats.send', [chat, text], async () => {
                    await host.scripted<void>('chats.send', [chat, text]);
                }),
            ...(machineCalls(host, 'chats', ['chat.inspect']) as unknown as Pick<typeof PublicClient.chats, 'inspect'>)
        },
        views: {
            open(view: { id: string }): void {
                host.openView(view.id);
            },
            focus(view: { id: string }): void {
                host.focused.push(view.id);
            },
            createCanvas: (name: string) =>
                host.settle('views.createCanvas', [name], () => {
                    host.projectId();

                    // Opened as it is made, as a person's new canvas is, so a node made next lands on it.
                    const view = host.addView('canvas', name);

                    host.openView(view.id);

                    return view;
                }),
            rename: (view: { id: string }, name: string) =>
                host.settle('views.rename', [view, name], () => {
                    const found = host.views.find((each) => each.id === view.id);

                    if (found === undefined) {
                        throw new Refused('not-found', `No view ${view.id} in this project`);
                    }

                    found.name = name;
                    host.changed();
                })
        },
        context: {
            read: (of: { nodes?: NodeRef[]; view?: { id: string } }) =>
                host.settle('context.read', [of], () => {
                    host.projectId();

                    return host.scripted<PublicClient.ContextSource[]>('context.read', [of], () => {
                        const selects = contextSelection({ nodeIds: of.nodes?.map((node) => node.id), viewId: of.view?.id });

                        return [...host.nodes.values()]
                            .filter((node) => selects(node.id, node.viewId))
                            .map((node) => ({ id: node.id, kind: node.kind, title: node.title, text: node.text }));
                    });
                })
        },
        agents: {
            async run(options: { prompt: string; context?: string[]; provider?: string; signal?: AbortSignal }) {
                const { signal, ...asked } = options;
                const stop = new AbortController();
                const answered = host.settle('agents.run', [asked], () => {
                    if (signal?.aborted === true) {
                        throw new Refused('cancelled', RUN_STOPPED);
                    }

                    host.projectId();

                    const answer = host.answers['agents.run'];

                    if (answer === undefined) {
                        return host.scripted<{ text: string }>('agents.run', [asked]);
                    }

                    // The signal crosses as it is, which the JSON of a scripted answer would drop.
                    return Promise.resolve(answer({ ...wire<typeof asked>(asked), signal: stop.signal })).then((value) => wire<{ text: string }>(value));
                });

                if (signal === undefined) {
                    return answered;
                }

                // As on the machine: the call answers `cancelled`, and the answer's own signal aborts, as the CLI stops.
                const { promise: aborted, resolve } = Promise.withResolvers<Result<{ text: string }>>();
                const abort = (): void => {
                    stop.abort(signal.reason);
                    resolve(cancelledRun());
                };

                signal.addEventListener('abort', abort, { once: true });

                try {
                    return await Promise.race([answered, aborted]);
                } finally {
                    signal.removeEventListener('abort', abort);
                }
            },
            async *stream(options: { prompt: string; context?: string[]; provider?: string; signal?: AbortSignal }): AsyncGenerator<Result<{ text: string }>> {
                const { signal, ...asked } = options;

                const refused = (): boolean => {
                    try {
                        host.permitCall('agents.stream');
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
                const answer = (host.answers as Record<string, unknown>)['agents.stream'];
                const close = (iterator: AsyncIterator<string> | Iterator<string>): void => {
                    void Promise.resolve(iterator.return?.()).catch(() => undefined);
                };
                let source: AsyncIterator<string> | Iterator<string> | null = null;

                signal?.addEventListener('abort', stopRun);

                try {
                    const starting = host.settle('agents.stream', [asked], () => {
                        host.projectId();

                        if (typeof answer !== 'function') {
                            return host.scripted<string[] | AsyncIterable<string>>('agents.stream', [asked]);
                        }

                        // An iterable is read as it goes, so a fixture can give some pieces and then fail.
                        return (answer as (options: object) => unknown)({ ...wire<object>(asked), signal: stop.signal }) as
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
                            yield host.failure('agents.stream', [asked], e);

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
            },
            // Not a client event, so `fire` cannot reach it; `showChat` does.
            onShow: (listener: (chat: NodeRef) => void) => host.listen('agents.onShow', listener as (payload: never) => void),
            // A chat a person can see, unless the test answers otherwise: beside the node it is about on the canvas in front, or a view of its own with none there.
            // With a `folder`, as the machine does: a view of the project there, which in a test is only the open one.
            start: (options: { prompt?: string; provider?: string; title?: string; near?: NodeRef[]; folder?: string; hidden?: boolean }) =>
                host.settle('agents.start', [options], () => {
                    host.projectId();

                    return host.scripted<NodeRef>('agents.start', [options], () => {
                        const title = options.title ?? 'Chat';

                        const provider = options.provider ?? 'claude';
                        const hidden = options.hidden === true;

                        if (options.folder !== undefined) {
                            if (options.folder !== host.project?.folder) {
                                throw new Refused('not-found', `No project in ${options.folder} on this machine`);
                            }

                            return host.addChatView(title, provider, hidden);
                        }

                        if (hidden) {
                            return host.addChatView(title, provider, true);
                        }

                        if (host.views.find((view) => view.id === host.activeViewId)?.kind !== 'canvas') {
                            return host.addChatView(title, provider);
                        }

                        const created = host.addNode('chat', host.beside(options.near), { title, agent: { provider, status: 'running' } });

                        host.chats.set(created.id, { id: created.id, title, text: '', provider, status: 'running' });

                        return created;
                    });
                })
        },
        canvas: {
            createNote: (note: { title?: string; text: string; near?: NodeRef[]; color?: PublicClient.NodeColor }) =>
                host.settle('canvas.createNote', [note], () => {
                    const created = host.addNode('note', host.beside(note.near), {
                        ...(note.title === undefined ? {} : { title: note.title }),
                        text: note.text,
                        color: note.color ?? null
                    });

                    host.notes.push(created.id);

                    return created;
                }),
            createFile: (path: string, options: { near?: NodeRef[] } = {}) =>
                host.settle('canvas.createFile', [path, options], () => {
                    host.readableInProject(path);

                    return host.addNode('file', host.beside(options.near), { path });
                }),
            createBrowser: (url: string, options: { near?: NodeRef[] } = {}) =>
                host.settle('canvas.createBrowser', [url, options], () => host.addNode('browser', host.beside(options.near), { url })),
            createNode: <Data>(type: string, options: { data?: Data; title?: string; near?: NodeRef[] } = {}) => {
                const node = host.definitions.find((each) => each.kind === 'node' && (each.definition as { id: string }).id === type);

                // A type the extension never defined is its own mistake, as a wrong argument is.
                if (node === undefined) {
                    throw new TypeError(`${host.name} has no node ${type}`);
                }

                const defined = node.definition as { title: string; size?: { width: number; height: number }; initialData?: unknown; dataVersion?: number };

                return host.settle('canvas.createNode', [type, options], () =>
                    host.addNode(
                        'extension',
                        options.near === undefined ? { x: 0, y: 0 } : host.beside(options.near),
                        {
                            title: options.title ?? defined.title,
                            extension: { id: host.id, type },
                            data: wire(options.data ?? defined.initialData ?? {}),
                            ...(defined.dataVersion === undefined ? {} : { dataVersion: defined.dataVersion })
                        },
                        defined.size ?? NEW_NODE
                    )
                );
            },
            update: (node: NodeRef, patch: { title?: string; x?: number; y?: number; width?: number; height?: number }) =>
                host.settle('canvas.update', [node, patch], () => {
                    const { bounds, title } = host.nodeOnCanvas(node);

                    host.changeNode(node.id, {
                        title: patch.title ?? title,
                        bounds: { x: patch.x ?? bounds.x, y: patch.y ?? bounds.y, width: patch.width ?? bounds.width, height: patch.height ?? bounds.height }
                    });
                }),
            writeNote: (node: NodeRef, text: string) =>
                host.settle('canvas.writeNote', [node, text], () => {
                    host.nodeOnCanvas(node);
                    host.changeNode(node.id, { text });
                }),
            arrange: (nodes: NodeRef[], layout: 'row' | 'column' | 'grid') =>
                host.settle('canvas.arrange', [nodes, layout], () => {
                    const viewId = host.canvasInFront();
                    const placed = nodes.flatMap((node) => {
                        const found = host.nodes.get(node.id);

                        return found?.viewId === viewId ? [found] : [];
                    });
                    const first = placed[0];

                    if (first === undefined) {
                        throw new Refused('not-found', 'None of these nodes is on the canvas in front');
                    }

                    const columns = layout === 'row' ? placed.length : layout === 'column' ? 1 : Math.ceil(Math.sqrt(placed.length));
                    const width = Math.max(...placed.map((node) => node.bounds.width));
                    const height = Math.max(...placed.map((node) => node.bounds.height));
                    const { x, y } = first.bounds;

                    placed.forEach((node, index) => {
                        host.changeNode(node.id, {
                            bounds: {
                                ...node.bounds,
                                x: x + (index % columns) * (width + ARRANGE_GAP),
                                y: y + Math.floor(index / columns) * (height + ARRANGE_GAP)
                            }
                        });
                    });
                }),
            // A person confirms, as anywhere a node goes away.
            remove: (nodes: NodeRef[]) =>
                host.settle('canvas.remove', [nodes], () => {
                    host.canvasInFront();

                    const title = removeTitle(nodes.length);
                    const body = removeBody(nodes.length, host.name);

                    if (!host.ask('confirm', title, ask(host.answers.confirm, { title, body }, true), body)) {
                        throw new Refused('refused', 'The person kept them');
                    }

                    host.remove(nodes.map((node) => node.id));
                }),
            group: (nodes: NodeRef[]) =>
                host.settle('canvas.group', [nodes], () => {
                    const group = host.addGroup(nodes.map((node) => node.id));

                    if (group === null) {
                        throw new Refused('refused', 'These nodes make no group on the canvas in front');
                    }

                    return group;
                }),
            link: (from: NodeRef, to: NodeRef) =>
                host.settle('canvas.link', [from, to], () => {
                    host.nodeOnCanvas(from);
                    host.addEdge(from.id, to.id);
                    host.changed();
                }),
            unlink: (from: NodeRef, to: NodeRef) =>
                host.settle('canvas.unlink', [from, to], () => {
                    host.nodeOnCanvas(from);

                    const at = host.edges.findIndex((edge) => (edge.from === from.id && edge.to === to.id) || (edge.from === to.id && edge.to === from.id));

                    if (at >= 0) {
                        host.edges.splice(at, 1);
                        host.changed();
                    }
                }),
            select(nodes: NodeRef[]): void {
                host.select(nodes.map((node) => node.id));
            },
            reveal(target: NodeRef): void {
                host.revealed.push(target.id);
            }
        }
    } satisfies typeof PublicClient;
}

export type ClientApi = ReturnType<typeof clientApi>;

/*
 * A scope of `useStorage` outside a component, over what the test host holds of it. The test host has one project, so
 * `project` needs it open and keeps its keys as they are.
 */
function store(host: TestHost, scope: PublicClient.StorageScope) {
    const values = (): Record<string, PublicClient.Json> => {
        if (scope === 'project') {
            host.projectId();
        }

        return host.storage[scope];
    };

    return {
        get: <Value extends PublicClient.Json>(key: string) =>
            host.settle(`storage.${scope}.get`, [key], () => {
                const kept = values();

                return (Object.hasOwn(kept, key) ? kept[key] : undefined) as Value | undefined;
            }),
        set: (key: string, value: PublicClient.Json) =>
            host.settle(`storage.${scope}.set`, [key, value], () => {
                values()[key] = wire(value);
                host.changed();
            }),
        delete: (key: string) =>
            host.settle(`storage.${scope}.delete`, [key], () => {
                delete values()[key];
                host.changed();
            }),
        watch(key: string, listener: () => void): () => void {
            let text = JSON.stringify(host.storage[scope][key] ?? null);

            return host.subscribe(() => {
                const next = JSON.stringify(host.storage[scope][key] ?? null);

                if (next !== text) {
                    text = next;
                    listener();
                }
            });
        }
    };
}
