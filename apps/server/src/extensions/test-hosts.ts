/*
 * `createTestHost` and the `@ruimte/extension/client` a test imports itself: what a test host loaded speaks for that host,
 * and a file the test imports speaks for the host created last, or for one of the manifest alone before any.
 */
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ExtensionError } from '@ruimte/contracts/extension-client';
import { EXTENSION_PROJECT_CALL_NAMES } from '@ruimte/contracts/extension-project-calls';
import { decorationsWithin, definedLanguageOf, editorDecorationsOf } from '@ruimte/contracts/extension-providers';
import type * as PublicClient from '../../../../packages/extension/client';
import type * as PublicTesting from '../../../../packages/extension/testing';
import { chooseSetting, clientApi, settingField, settingsSet, type ClientApi } from './test-client.ts';
import { drawn, render } from './test-dom.ts';
import { TestHost } from './test-host.ts';
import { loadFresh } from './test-loader.ts';
import { settingsPage } from './test-settings.ts';

let current: { host: TestHost; api: ClientApi } | null = null;

function currentApi(): ClientApi {
    if (current === null) {
        const host = new TestHost({}, process.cwd());

        current = { host, api: clientApi(host) };
    }

    return current.api;
}

/* `base` with each member read from the object of the moment, so an import made once follows it. */
export function follows<Value extends object>(base: Value, target: () => object): Value {
    return new Proxy(base, {
        get: (_base, key) => {
            const now = target();
            const value: unknown = Reflect.get(now, key);

            return typeof value === 'function' ? value.bind(now) : value;
        }
    });
}

/* Each member of the client API, calling the host of the moment, so an import made once follows every test host. */
function forwarded(): typeof PublicClient {
    const template = clientApi(new TestHost({}, process.cwd()));

    const forward = (name: string, member: unknown): unknown => {
        // A class keeps its identity, so `new` and `instanceof` work on what a test imports.
        if (member === ExtensionError) {
            return member;
        }

        if (typeof member === 'function') {
            return (...args: unknown[]) => (currentApi()[name as keyof ClientApi] as (...values: unknown[]) => unknown)(...args);
        }

        return follows(member as object, () => currentApi()[name as keyof ClientApi] as object);
    };

    return Object.fromEntries(Object.entries(template).map(([name, member]) => [name, forward(name, member)])) as typeof PublicClient;
}

export const client = forwarded();

function entryIn(folder: string, entry: string | undefined): string | null {
    if (entry !== undefined) {
        return resolve(folder, entry);
    }

    return ['index.ts', 'index.tsx'].map((name) => join(folder, 'client', name)).find((path) => existsSync(path)) ?? null;
}

function publicHost(host: TestHost, api: ClientApi): PublicTesting.TestHost {
    const created = (): PublicClient.NodeInfo[] => host.createdIds.filter((id) => host.nodes.has(id)).map((id) => host.info(id));

    return {
        definitions: host.definitions,
        action: (id) => host.defined('action', id),
        menu: (id) => host.defined('menu', id),
        widget: (id) => host.defined('widget', id),
        panel: (id) => host.defined('panel', id),
        view: (id) => host.defined('view', id),
        node: (id) => host.defined('node', id),
        card: (id) => host.defined('sidebarCard', id),
        overlay: (id) => host.defined('overlay', id),
        languageOf(path) {
            const languages = host.definitions.flatMap(({ kind, definition }) =>
                kind === 'language'
                    ? [{ id: String(definition.id), extensions: definition.extensions as string[], filenames: (definition.filenames ?? []) as string[] }]
                    : []
            );

            return definedLanguageOf(languages, path)?.id ?? null;
        },
        fileIconOf(path) {
            const end = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
            // The last one to name an end wins, as in Ruimte.
            const icon = host.definitions.findLast(
                ({ kind, definition }) => kind === 'fileIcon' && (definition.extensions as string[]).some((each) => each.toLowerCase() === end)
            );

            return icon === undefined ? null : String(icon.definition.path);
        },
        openEditor(path) {
            const full = host.inProject(path);
            const name = full.slice(Math.max(full.lastIndexOf('/'), full.lastIndexOf('\\')) + 1);
            const dot = name.lastIndexOf('.');
            const file = { path: host.keyOf(path), absolutePath: full, name, extension: dot <= 0 ? '' : name.slice(dot + 1).toLowerCase() };
            const editor = host.enterEditor(path);
            // The marks of each source apart, so one that fails or takes its time holds up no other, as in the editor itself.
            const marks = new Map<string, PublicTesting.TestEditorDecoration[]>();
            const text = host.files?.[host.keyOf(path)];
            let asked = 0;
            let open = true;
            const draw = (turn: number, id: string, found: PublicTesting.TestEditorDecoration[]): void => {
                // An answer to an earlier ask, or for an editor that closed, draws nothing, as in the editor itself.
                if (open && turn === asked) {
                    marks.set(id, found);
                    host.changed();
                }
            };
            const marksOf = async (source: PublicTesting.TestDefinition): Promise<PublicTesting.TestEditorDecoration[]> => {
                const provide = source.provide as (file: PublicClient.FileInfo, context: PublicClient.BaseContext) => unknown;
                const found = editorDecorationsOf(await provide({ ...file }, host.baseContext()));

                // A test that gave the file no text says nothing of how long it is.
                return (typeof text === 'string' ? decorationsWithin(found, text) : found).map((mark) => ({ decoration: source.id, ...mark }));
            };
            const ask = (): void => {
                const turn = ++asked;

                for (const { kind, definition } of host.definitions) {
                    if (kind === 'editorDecoration') {
                        void marksOf(definition).then(
                            (found) => draw(turn, definition.id, found),
                            (e: unknown) => {
                                host.logs.push(`defineEditorDecoration ${definition.id}: ${e instanceof Error ? e.message : String(e)}`);
                                draw(turn, definition.id, []);
                            }
                        );
                    }
                }
            };

            host.editors.add(ask);
            ask();

            return {
                decorations: () => [...marks.values()].flat().map((mark) => ({ ...mark })),
                select: (selection) => drawn(() => editor.select(selection)),
                close() {
                    open = false;
                    editor.close();
                    host.editors.delete(ask);
                }
            };
        },
        context: (place, extra) => host.context(place, extra) as never,
        slot: (definition, place, extra) => host.slot(definition, place, extra),
        run: (definition, place, extra) => host.run(definition, place, extra),
        menuItems: (menu, place, extra) => host.menuItems(menu, place, extra),
        fire: (name, payload) => host.deliver(name, payload),
        showChat: (id) => host.deliver('agents.onShow', { id }),
        emit: (name, payload) => host.deliver(`server:${name}`, payload),
        select: (ids) => host.select(ids),
        setLanguage: (language) => host.setLanguage(language),
        say: (text) => host.say(text),
        setSetting: (key, value) => chooseSetting(host, 'settings', key, value),
        setProjectSetting: (key, value) => chooseSetting(host, 'projectSettings', key, value),
        openProject: (project) => host.openProject(project),
        setAgent: (id, agent) => host.setAgent(id, agent),
        setCanvasView(view) {
            host.canvasView = { ...host.canvasView, ...view, visible: { ...host.canvasView.visible, ...view.visible } };
            host.changed();
        },
        focused: host.focused,
        setStorage(scope, key, value) {
            host.keep(scope, host.project?.id ?? '', key, value);
        },
        holdStorage: () => host.holdStorage(),
        failStorage(error) {
            host.storageFailure = error;
        },
        changeFile: (path) => host.changeFile(path),
        reconnect() {
            host.serverAnswers.drop();
        },
        async dispose() {
            // As the window lets go of the extension: each listener once, and a throw only in the log.
            for (const listener of host.disposers.splice(0)) {
                try {
                    await listener();
                } catch (e) {
                    host.logs.push(`onDispose: ${e instanceof Error ? e.message : String(e)}`);
                }
            }
        },
        // A component of the test's own draws against the host it is drawn on.
        render: (drawable, options) => {
            current = { host, api };

            if (options?.node !== undefined) {
                host.migrateNode(drawable, options.node);
            }

            return render(drawable as object, withOwnNode(host, drawable, options), () => host.serverAnswers.isAsking());
        },
        async renderSettings(of = 'extension') {
            current = { host, api };

            return render(settingsPage(host, of === 'project' ? 'projectSettings' : 'settings'), {}, () => host.serverAnswers.isAsking());
        },
        canvas: {
            ...host.canvasShown(),
            // Of the project in front, whichever that is by then.
            notes: () => host.canvasShown().notes(),
            links: () => host.canvasShown().links(),
            nodes: () => host.nodesInFront(),
            created,
            selection: () => [...host.selection],
            revealed: () => [...host.revealed]
        },
        views: () => host.views.map((view) => ({ ...view, active: view.id === host.activeViewId })),
        notifications: host.notifications,
        toasts: host.toasts,
        dialogs: host.dialogs,
        opened: host.opened,
        panels: host.panels,
        copied: host.copied,
        clipboard: host.clipboard,
        saved: host.saved,
        server: {
            get calls() {
                return host.calls.filter((call) => call.method.startsWith('server '));
            }
        },
        agents: {
            get calls() {
                return host.calls.filter((call) => call.method.startsWith('agents.'));
            }
        },
        calls: host.calls,
        get terminals() {
            return host.terminals;
        },
        storage: host.storage,
        get settings() {
            return settingsSet(host);
        },
        logs: host.logs
    };
}

const OPTIONS = Object.keys({
    manifest: true,
    provenance: true,
    entry: true,
    project: true,
    files: true,
    selection: true,
    machine: true,
    theme: true,
    language: true,
    settings: true,
    storage: true,
    providers: true,
    canvas: true,
    answers: true
} satisfies Record<keyof PublicTesting.TestHostOptions, true>);

const PERSON_ANSWERS = Object.keys({
    confirm: true,
    prompt: true,
    pick: true,
    pickFolder: true,
    saveFile: true,
    pickFile: true,
    render: true,
    copy: true,
    print: true,
    overlays: true,
    server: true,
    'agents.stream': true
} satisfies Record<Exclude<keyof PublicTesting.TestHostAnswers, keyof PublicTesting.TestProjectAnswers>, true>);

// A watch answers with a listener of the extension, so `changeFile` drives it.
const ANSWERS = [...PERSON_ANSWERS, ...EXTENSION_PROJECT_CALL_NAMES.filter((call) => call !== 'files.watch')];

/* What a node of the extension is drawn with: the ref of its own node, as on a canvas. */
function withOwnNode(
    host: TestHost,
    drawable: unknown,
    options: Parameters<PublicTesting.TestHost['render']>[1] = {}
): Parameters<PublicTesting.TestHost['render']>[1] {
    const definition = host.definitions.find((each) => each.kind === 'node' && each.definition === drawable)?.definition;

    if (definition === undefined) {
        return options;
    }

    if (options.node === undefined) {
        throw new TypeError(`render draws the node ${definition.id} for a node on the canvas: name its id under node`);
    }

    return { ...options, props: { node: { id: options.node }, ...options.props } };
}

/* A key the test host would never read fails the test at once, rather than leave it on answers nobody gave. */
function assertKnownOptions(options: PublicTesting.TestHostOptions): void {
    const unknown = Object.keys(options).filter((key) => !OPTIONS.includes(key));

    for (const key of unknown) {
        if (ANSWERS.includes(key)) {
            throw new TypeError(`createTestHost takes ${key} under answers, not beside it`);
        }
    }

    if (unknown.length > 0) {
        throw new TypeError(`createTestHost has no option ${unknown.join(', ')}. It takes ${OPTIONS.join(', ')}`);
    }

    const unanswered = Object.keys(options.answers ?? {}).filter((key) => !ANSWERS.includes(key));

    if (unanswered.length > 0) {
        throw new TypeError(`createTestHost answers nothing under ${unanswered.join(', ')}. It answers ${ANSWERS.join(', ')}`);
    }
}

export async function createTestHost(options: PublicTesting.TestHostOptions = {}): Promise<PublicTesting.TestHost> {
    assertKnownOptions(options);

    const folder = process.cwd();
    const host = new TestHost(options, folder);
    const api = clientApi(host);
    const entry = entryIn(folder, options.entry);

    current = { host, api };

    if (host.notLoaded !== null) {
        throw new Error(host.notLoaded);
    }

    if (entry !== null) {
        await loadFresh(entry, { '@ruimte/extension/client': api });
    }

    // Only now is it known which of the settings a test gave the machine keeps.
    for (const [key, value] of Object.entries(options.settings ?? {})) {
        if (settingField(host, 'settings', key)?.scope === 'machine') {
            delete host.settings[key];
            chooseSetting(host, 'settings', key, value);
        }
    }

    return publicHost(host, api);
}
