import { describe, expect, it } from 'bun:test';
import { normalize } from 'node:path';
import {
    TextMirror,
    type Diagnostic,
    type PublishDiagnosticsParams,
    type RequestHandler,
    type ServerCapabilities,
    type ShowDocumentParams,
    type ShowMessageRequestParams
} from '@adecore/lsp';
import { KIND_PROFILES, type CatalogKind, type ProjectSqlSettings } from './profiles.ts';
import { INITIALIZE_TIMEOUT_MS, LanguageServer, STABLE_AFTER_MS, type LanguageServerHooks, type LanguageServerOptions, type SharedDocument } from './server.ts';
import { fakeSpawner, ManualClock, settle, type FakeSpawner } from './test-fakes.ts';

const runtime = { command: '/ruimte', env: { BUN_BE_BUN: '1' } };

function document(path: string, languageId: string, text: string): SharedDocument {
    return {
        absolutePath: path,
        uri: `file://${path}`,
        kinds: [],
        storedPath: path.replace('/work/', ''),
        languageId,
        mirror: new TextMirror(text),
        version: 1,
        clients: new Set(['client-1']),
        agents: new Set()
    };
}

interface Rig {
    server: LanguageServer;
    spawner: FakeSpawner;
    clock: ManualClock;
    states: string[];
    diagnostics: { path: string; component: string; params: PublishDiagnosticsParams }[];
    providers: string[];
    /* What the processes asked a person: the message and whether it was a request, and the document they asked to have shown. */
    messages: { params: ShowMessageRequestParams; request: boolean }[];
    shown: ShowDocumentParams[];
    install: { installed: boolean };
    /* The time the server reads, which moves only when a test says so. */
    time: { now: number };
}

function rig(kind: CatalogKind, spawner = fakeSpawner(), overrides: Partial<LanguageServerOptions> = {}): Rig {
    const clock = new ManualClock();
    const states: string[] = [];
    const diagnostics: Rig['diagnostics'] = [];
    const providers: string[] = [];
    const messages: Rig['messages'] = [];
    const shown: ShowDocumentParams[] = [];
    const install = { installed: true };
    const time = { now: 1_000 };
    const hooks: LanguageServerHooks = {
        message: async (_server, _profile, params, request) => {
            messages.push({ params, request });

            return request ? (params.actions?.[0] ?? null) : null;
        },
        workspaceReport: () => undefined,
        showDocument: async (_server, _profile, params) => {
            shown.push(params);

            return { success: true };
        },
        status: (server) => states.push(server.state),
        diagnostics: (doc, component, params) => diagnostics.push({ path: doc.storedPath, component, params }),
        providers: (doc) => providers.push(doc.storedPath),
        applyEdit: async () => ({ applied: false }),
        watching: () => undefined
    };
    const server = new LanguageServer({
        kind,
        profile: KIND_PROFILES[kind],
        projectId: 'p1',
        folder: '/work',
        installDirectory: () => `/home/language-servers/${kind}`,
        isInstalled: async () => install.installed,
        runtime,
        spawn: spawner.spawn,
        clock,
        now: () => time.now,
        exists: async () => false,
        readText: async () => null,
        realPath: async (path) => path,
        hooks,
        ...overrides
    });
    return { server, spawner, clock, states, diagnostics, providers, messages, shown, install, time };
}

describe('a language server of one kind in one project', () => {
    it('gives the sidecar the pinned TypeScript in a folder another machine sent, never the one that came along', async () => {
        const own = normalize('/work/node_modules/typescript/lib/tsserver.js');
        const spawner = fakeSpawner({
            typescript: { textDocumentSync: 2, codeActionProvider: true },
            'typescript-actions': { textDocumentSync: 2, codeActionProvider: true }
        });
        const { server } = rig('typescript', spawner, { exists: async (path) => path === own, ownTypescript: false });
        const main = document('/work/src/a.ts', 'typescript', 'let a = 1;');
        server.attach(main);
        await settle();
        spawner.processes[0]!.server.handle('textDocument/codeAction', () => []);
        await server.request(main, 'textDocument/codeAction', {
            range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
            context: { diagnostics: [] }
        });
        const [sidecar] = spawner.of('typescript-actions');
        const { initializationOptions } = sidecar!.server.paramsOf('initialize')[0] as { initializationOptions: { tsserver: { path: string } } };
        expect(normalize(initializationOptions.tsserver.path)).toStartWith(normalize('/home/language-servers/typescript/node_modules/'));
        await server.stop();
    });

    it('starts on the first document, runs its script under the daemon runtime and opens what waited', async () => {
        const { server, spawner, states } = rig('vue');
        const main = document('/work/src/a.ts', 'typescript', 'let a = 1;');
        server.attach(main);
        await settle();
        expect(states).toEqual(['starting', 'ready']);
        expect(server.state).toBe('ready');
        const [process] = spawner.processes;
        expect(process.spec.command).toBe('/ruimte');
        expect(process.spec.env.BUN_BE_BUN).toBe('1');
        expect(process.spec.cwd).toBe('/work');
        expect(process.spec.args[0]).toBe('/home/language-servers/vue/node_modules/typescript-language-server/lib/cli.mjs');
        expect(process.spec.args.slice(1)).toEqual(['--stdio']);
        expect(process.server.documents.get('file:///work/src/a.ts')).toEqual({ languageId: 'typescript', text: 'let a = 1;', version: 1 });
    });

    it('negotiates snippet indentation, the completion defaults the client consumes, and edits that create, rename and delete files', async () => {
        const { server, spawner } = rig('typescript');
        server.attach(document('/work/src/a.ts', 'typescript', 'let a = 1;'));
        await settle();
        const initialize = spawner.processes[0]!.server.paramsOf('initialize')[0] as {
            capabilities: { textDocument: { completion: unknown }; workspace: { workspaceEdit: { resourceOperations: string[] } } };
        };
        expect(initialize.capabilities.textDocument.completion).toMatchObject({
            completionItem: { snippetSupport: true, insertTextModeSupport: { valueSet: [1, 2] } },
            completionList: { itemDefaults: ['commitCharacters', 'editRange', 'insertTextFormat', 'insertTextMode'] }
        });
        expect(initialize.capabilities.workspace.workspaceEdit.resourceOperations).toEqual(['create', 'rename', 'delete']);
        await server.stop();
    });

    it('runs the native TypeScript server as a program of its own, not under the daemon runtime', async () => {
        const { server, spawner } = rig('typescript');
        server.attach(document('/work/src/a.ts', 'typescript', 'let a = 1;'));
        await settle();
        const [process] = spawner.processes;
        expect(process.spec.command).toBe(
            normalize(
                `/home/language-servers/typescript/node_modules/@typescript/typescript-${globalThis.process.platform}-${globalThis.process.arch}/lib/${globalThis.process.platform === 'win32' ? 'tsc.exe' : 'tsc'}`
            )
        );
        expect(process.spec.args).toEqual(['--lsp', '--stdio']);
        expect(process.spec.env.BUN_BE_BUN).toBeUndefined();
    });

    it("runs the project's own TypeScript, but never that of a folder another machine sent", async () => {
        const own = normalize(
            `/work/node_modules/@typescript/typescript-${globalThis.process.platform}-${globalThis.process.arch}/lib/${globalThis.process.platform === 'win32' ? 'tsc.exe' : 'tsc'}`
        );
        const files: Partial<LanguageServerOptions> = {
            exists: async (path) => path === own,
            readText: async (path) => (path === normalize('/work/node_modules/typescript/package.json') ? JSON.stringify({ version: '7.0.2' }) : null)
        };
        const trusted = rig('typescript', fakeSpawner(), files);
        trusted.server.attach(document('/work/src/a.ts', 'typescript', 'let a = 1;'));
        await settle();
        expect(trusted.spawner.processes[0]!.spec.command).toBe(own);
        await trusted.server.stop();

        const sent = rig('typescript', fakeSpawner(), { ...files, ownTypescript: false });
        sent.server.attach(document('/work/src/a.ts', 'typescript', 'let a = 1;'));
        await settle();
        expect(sent.spawner.processes[0]!.spec.command).toStartWith(normalize('/home/language-servers/typescript/node_modules/'));
        await sent.server.stop();
    });

    it('gives the sidecar the pinned TypeScript in a folder another machine sent, never the one that came along', async () => {
        const own = normalize('/work/node_modules/typescript/lib/tsserver.js');
        const spawner = fakeSpawner({
            typescript: { textDocumentSync: 2, codeActionProvider: true },
            'typescript-actions': { textDocumentSync: 2, codeActionProvider: true }
        });
        const { server } = rig('typescript', spawner, { exists: async (path) => path === own, ownTypescript: false });
        const main = document('/work/src/a.ts', 'typescript', 'let a = 1;');
        server.attach(main);
        await settle();
        spawner.processes[0]!.server.handle('textDocument/codeAction', () => []);
        await server.request(main, 'textDocument/codeAction', {
            range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
            context: { diagnostics: [] }
        });
        const [sidecar] = spawner.of('typescript-actions');
        const { initializationOptions } = sidecar!.server.paramsOf('initialize')[0] as { initializationOptions: { tsserver: { path: string } } };
        expect(normalize(initializationOptions.tsserver.path)).toStartWith(normalize('/home/language-servers/typescript/node_modules/'));
        await server.stop();
    });

    it('starts nothing while the kind is not installed, and starts once it is', async () => {
        const { server, spawner, install, states } = rig('python');
        install.installed = false;
        server.attach(document('/work/a.py', 'python', 'import os'));
        await settle();
        expect(spawner.processes).toHaveLength(0);
        expect(server.state).toBe('stopped');
        install.installed = true;
        await server.ensureStarted();
        expect(spawner.processes).toHaveLength(1);
        expect(states.at(-1)).toBe('ready');
    });

    it('forwards changes to what the server holds, and the server sees the same text and version', async () => {
        const { server, spawner } = rig('typescript');
        const main = document('/work/a.ts', 'typescript', 'let a = 1;\n');
        server.attach(main);
        await settle();
        main.mirror.applyChanges([{ text: 'let a = 12;\n' }]);
        main.version = 2;
        await server.change(main, [{ range: { start: { line: 0, character: 9 }, end: { line: 0, character: 9 } }, text: '2' }]);
        await settle();
        expect(spawner.processes[0].server.documents.get('file:///work/a.ts')).toEqual({ languageId: 'typescript', text: 'let a = 12;\n', version: 2 });
    });

    it('answers a feature from the server, with the process that answered and the version', async () => {
        const { server, spawner } = rig('typescript');
        const main = document('/work/a.ts', 'typescript', 'x');
        server.attach(main);
        await settle();
        spawner.processes[0].server.handle('textDocument/hover', () => ({ contents: 'hover' }));
        expect(await server.request(main, 'textDocument/hover', { position: { line: 0, character: 0 } })).toEqual({
            result: { contents: 'hover' },
            server: 'typescript',
            version: 1
        });
        await expect(server.request(main, 'textDocument/definition', {})).rejects.toMatchObject({ code: -32601 });
    });

    it('refuses a request while it is not up', async () => {
        const { server, install } = rig('python');
        install.installed = false;
        const main = document('/work/a.py', 'python', '');
        server.attach(main);
        await settle();
        await expect(server.request(main, 'textDocument/hover', {})).rejects.toMatchObject({ code: -32002 });
    });

    it('hears diagnostics and passes them on with the process they came from', async () => {
        const { server, spawner, diagnostics } = rig('typescript');
        const main = document('/work/src/a.ts', 'typescript', 'x');
        server.attach(main);
        await settle();
        const diagnostic = { range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, message: 'nope' };
        await spawner.processes[0].server.publishDiagnostics('file:///work/src/a.ts', [diagnostic], 1);
        await settle();
        expect(diagnostics).toEqual([
            { path: 'src/a.ts', component: 'typescript', params: { uri: 'file:///work/src/a.ts', version: 1, diagnostics: [diagnostic] } }
        ]);
    });

    it('reads work in progress as indexing, and goes back to ready when it ends', async () => {
        const { server, spawner, states } = rig('typescript');
        server.attach(document('/work/a.ts', 'typescript', ''));
        await settle();
        const process = spawner.processes[0];
        await process.server.notify('$/progress', { token: 't', value: { kind: 'begin', title: 'Loading' } });
        await settle();
        expect(server.state).toBe('indexing');
        await process.server.notify('$/progress', { token: 't', value: { kind: 'end' } });
        await settle();
        expect(server.state).toBe('ready');
        expect(states.slice(-2)).toEqual(['indexing', 'ready']);
    });

    it('lists what each document may ask by the options its server gave', async () => {
        const { server } = rig('typescript');
        const main = document('/work/a.ts', 'typescript', '');
        server.attach(main);
        await settle();
        const providers = server.providers(main, ['textDocument/hover', 'textDocument/completion', 'textDocument/definition', 'textDocument/prepareRename']);
        expect(providers).toEqual({
            'textDocument/hover': {},
            'textDocument/completion': { resolveProvider: true, triggerCharacters: ['.'] },
            'textDocument/prepareRename': { prepareProvider: true }
        });
    });

    it('marks itself crashed when the process ends, says why, and stays crashed with its documents kept', async () => {
        const { server, spawner, states } = rig('typescript');
        const main = document('/work/a.ts', 'typescript', 'x');
        server.attach(main);
        await settle();
        spawner.processes[0].say('RangeError: out of memory');
        await spawner.processes[0].crash(137);
        await settle();
        expect(server.state).toBe('crashed');
        expect(server.message).toBe('The typescript language server exited with code 137: RangeError: out of memory');
        expect(states.at(-1)).toBe('crashed');
        expect(server.documentCount).toBe(1);
        await server.ensureStarted();
        expect(spawner.processes).toHaveLength(1);
        server.attach(document('/work/b.ts', 'typescript', ''));
        await settle();
        expect(server.state).toBe('crashed');
    });

    it('clears the diagnostics of every document a crashed server served, and reports again when it runs', async () => {
        const { server, spawner, diagnostics } = rig('typescript');
        server.attach(document('/work/a.ts', 'typescript', 'x'));
        server.attach(document('/work/b.ts', 'typescript', 'y'));
        await settle();
        const problem = { range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, message: 'nope' };
        await spawner.processes[0].server.publishDiagnostics('file:///work/a.ts', [problem], 1);
        await settle();
        diagnostics.length = 0;
        await spawner.processes[0].crash();
        await settle();
        expect(diagnostics.every((report) => report.component === 'typescript' && report.params.diagnostics.length === 0)).toBe(true);
        expect([...new Set(diagnostics.map((report) => report.path))].sort()).toEqual(['a.ts', 'b.ts']);
        diagnostics.length = 0;
        await server.restart();
        await spawner.processes[1].server.publishDiagnostics('file:///work/a.ts', [problem], 1);
        await settle();
        expect(diagnostics.filter((report) => report.params.diagnostics.length > 0).map((report) => report.path)).toEqual(['a.ts']);
    });

    it('clears what the other process of a pair reported when one of them crashes', async () => {
        const { server, spawner, diagnostics } = rig('vue');
        server.attach(document('/work/App.vue', 'vue', '<template />'));
        await settle();
        const problem = { range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, message: 'nope' };
        await spawner.of('typescript')[0].server.publishDiagnostics('file:///work/App.vue', [problem], 1);
        await settle();
        diagnostics.length = 0;
        await spawner.of('vue')[0].crash();
        await settle();
        expect(server.state).toBe('crashed');
        expect(diagnostics.filter((report) => report.component === 'typescript').map((report) => report.params.diagnostics)).toEqual([[]]);
    });

    it('clears the diagnostics of a server that is stopped', async () => {
        const { server, diagnostics } = rig('typescript');
        server.attach(document('/work/a.ts', 'typescript', 'x'));
        await settle();
        diagnostics.length = 0;
        await server.stop();
        expect(diagnostics.length).toBeGreaterThan(0);
        expect(diagnostics.every((report) => report.path === 'a.ts' && report.params.diagnostics.length === 0)).toBe(true);
    });

    it('starts a process again at once when it ends after it ran for a while, with the documents as they are now', async () => {
        const { server, spawner, states, time } = rig('typescript');
        const main = document('/work/a.ts', 'typescript', 'old');
        server.attach(main);
        await settle();
        time.now += STABLE_AFTER_MS;
        main.mirror.applyChanges([{ text: 'newer' }]);
        main.version = 3;
        states.length = 0;
        spawner.processes[0].say('RangeError: out of memory');
        await spawner.processes[0].crash(137);
        await settle();
        expect(server.state).toBe('ready');
        expect(server.message).toBeUndefined();
        expect(states).toEqual(['starting', 'ready']);
        expect(spawner.processes).toHaveLength(2);
        expect(spawner.processes[1].server.documents.get('file:///work/a.ts')).toEqual({ languageId: 'typescript', text: 'newer', version: 3 });
        expect(
            server.log.tail().some((line) => line.stream === 'host' && line.text.includes('exited with code 137') && line.text.includes('starting it again'))
        ).toBe(true);
    });

    it('stays crashed when the process it started again ends within the same time', async () => {
        const { server, spawner, time } = rig('typescript');
        server.attach(document('/work/a.ts', 'typescript', 'x'));
        await settle();
        time.now += STABLE_AFTER_MS;
        await spawner.processes[0].crash();
        await settle();
        expect(server.state).toBe('ready');
        time.now += STABLE_AFTER_MS - 1;
        await spawner.processes[1].crash(2);
        await settle();
        expect(server.state).toBe('crashed');
        expect(server.message).toBe('The typescript language server exited with code 2');
        expect(spawner.processes).toHaveLength(2);
    });

    it('starts a process again once more when the one it started ran for a while too', async () => {
        const { server, spawner, time } = rig('typescript');
        server.attach(document('/work/a.ts', 'typescript', 'x'));
        await settle();
        for (const index of [0, 1]) {
            time.now += STABLE_AFTER_MS;
            await spawner.processes[index].crash();
            await settle();
        }
        expect(server.state).toBe('ready');
        expect(spawner.processes).toHaveLength(3);
    });

    it('restarts both processes of a pair when one of them ends after it ran for a while', async () => {
        const { server, spawner, time } = rig('vue');
        server.attach(document('/work/App.vue', 'vue', '<template />'));
        await settle();
        time.now += STABLE_AFTER_MS;
        await spawner.of('vue')[0].crash();
        await settle();
        expect(server.state).toBe('ready');
        expect(spawner.of('typescript')).toHaveLength(2);
        expect(spawner.of('vue')).toHaveLength(2);
        expect(spawner.of('typescript')[0].kills).toEqual(['SIGTERM']);
    });

    it('marks itself crashed, and ends the process, when it never answers its handshake', async () => {
        const { server, spawner, clock } = rig('typescript', fakeSpawner({}, ['typescript']));
        server.attach(document('/work/a.ts', 'typescript', 'x'));
        await settle();
        expect(server.state).toBe('starting');
        clock.fire();
        await settle();
        expect(server.state).toBe('crashed');
        expect(server.message).toBe(
            `The typescript language server did not start: the typescript process did not answer within ${INITIALIZE_TIMEOUT_MS / 1000} seconds`
        );
        expect(spawner.processes[0].kills).toEqual(['SIGTERM']);
        expect(clock.pending).toBe(0);
    });

    it('kills a process that never answered its handshake and does not go when asked', async () => {
        const { server, spawner, clock } = rig('typescript', fakeSpawner({}, ['typescript']));
        server.attach(document('/work/a.ts', 'typescript', 'x'));
        await settle();
        spawner.processes[0]!.stubborn = true;
        clock.fire();
        await settle();
        expect(server.live).toBe(true);
        clock.fire();
        await settle();
        expect(spawner.processes[0]!.kills).toEqual(['SIGTERM', 'SIGKILL']);
        expect(server.live).toBe(false);
    });

    it('marks itself crashed when the process dies before the handshake is done', async () => {
        const spawner = fakeSpawner();
        const spawn = spawner.spawn;
        spawner.spawn = (spec) => {
            const child = spawn(spec);
            void spawner.processes.at(-1)?.crash(2);
            return child;
        };
        const { server } = rig('typescript', spawner);
        server.attach(document('/work/a.ts', 'typescript', ''));
        await settle();
        expect(server.state).toBe('crashed');
        expect(server.message).toContain('typescript language server');
    });

    it('starts again on a restart and opens the documents with the text and version they have now', async () => {
        const { server, spawner } = rig('typescript');
        const main = document('/work/a.ts', 'typescript', 'old');
        server.attach(main);
        await settle();
        await spawner.processes[0].crash();
        await settle();
        expect(server.state).toBe('crashed');
        main.mirror.applyChanges([{ text: 'newer' }]);
        main.version = 5;
        await server.restart();
        expect(server.state).toBe('ready');
        expect(server.message).toBeUndefined();
        expect(spawner.processes).toHaveLength(2);
        expect(spawner.processes[1].server.documents.get('file:///work/a.ts')).toEqual({ languageId: 'typescript', text: 'newer', version: 5 });
    });

    it('stops its processes with a polite shutdown and a kill after, and the clock decides the grace', async () => {
        const { server, spawner, clock } = rig('typescript');
        server.attach(document('/work/a.ts', 'typescript', ''));
        await settle();
        const process = spawner.processes[0];
        await server.stop();
        expect(process.server.shutdownRequested).toBe(true);
        expect(process.server.exited).toBe(true);
        expect(process.kills).toEqual(['SIGTERM']);
        expect(server.state).toBe('stopped');
        expect(clock.pending).toBe(0);
    });

    it('kills a process that does not go when the grace passes', async () => {
        const { server, spawner, clock } = rig('typescript');
        server.attach(document('/work/a.ts', 'typescript', ''));
        await settle();
        const process = spawner.processes[0];
        process.stubborn = true;
        const stopped = server.stop();
        await settle();
        expect(process.kills).toEqual(['SIGTERM']);
        expect(clock.pending).toBe(1);
        clock.fire();
        await stopped;
        expect(process.kills).toEqual(['SIGTERM', 'SIGKILL']);
        expect(server.state).toBe('stopped');
    });

    it('does not start when it was stopped while the install was being looked up', async () => {
        const { server, spawner } = rig('typescript');
        server.attach(document('/work/a.ts', 'typescript', ''));
        await server.stop();
        await settle();
        expect(spawner.processes).toHaveLength(0);
        expect(server.state).toBe('stopped');
    });
});

describe('a server that is asked for its diagnostics', () => {
    const PULLING: Partial<Record<string, ServerCapabilities>> = {
        css: { textDocumentSync: 2, diagnosticProvider: { interFileDependencies: false, workspaceDiagnostics: false } }
    };

    it('is asked when a document opens, and again when typing pauses after a change', async () => {
        const { server, spawner, diagnostics, clock } = rig('css', fakeSpawner(PULLING));
        const sheet = document('/work/a.css', 'css', 'a { colr: red }');
        server.attach(sheet);
        await settle();
        const item: Diagnostic = { range: { start: { line: 0, character: 4 }, end: { line: 0, character: 8 } }, message: 'Unknown property', severity: 2 };
        let answered = 0;
        spawner.processes[0].server.handle('textDocument/diagnostic', () => {
            answered++;
            return { kind: 'full', items: [item] };
        });
        sheet.version = 2;
        await server.change(sheet, [{ text: 'a { color: red }' }]);
        expect(answered).toBe(0);
        expect(clock.pending).toBe(1);
        clock.fire();
        await settle();
        expect(answered).toBe(1);
        expect(diagnostics.at(-1)).toEqual({ path: 'a.css', component: 'css', params: { uri: 'file:///work/a.css', version: 2, diagnostics: [item] } });
    });

    it('is not asked once the document is gone', async () => {
        const { server, spawner, clock, diagnostics } = rig('css', fakeSpawner(PULLING));
        const sheet = document('/work/a.css', 'css', 'a {}');
        server.attach(sheet);
        await settle();
        spawner.processes[0].server.handle('textDocument/diagnostic', () => ({ kind: 'full', items: [] }));
        await server.change(sheet, [{ text: 'b {}' }]);
        await server.detach(sheet);
        expect(clock.pending).toBe(0);
        clock.fire();
        await settle();
        expect(diagnostics).toEqual([]);
    });

    it('leaves a server that pushes alone', async () => {
        const { server, spawner, clock } = rig('vue', fakeSpawner({ typescript: PULLING.css }));
        const script = document('/work/a.ts', 'typescript', 'x');
        server.attach(script);
        await settle();
        await server.change(script, [{ text: 'y' }]);
        expect(clock.pending).toBe(0);
        expect(spawner.processes[0].server.received.some((message) => message.method === 'textDocument/diagnostic')).toBe(false);
    });
});

describe('the native TypeScript server and its diagnostics', () => {
    const NATIVE: Partial<Record<string, ServerCapabilities>> = {
        typescript: { textDocumentSync: 2, diagnosticProvider: { identifier: 'typescript', interFileDependencies: true, workspaceDiagnostics: false } }
    };
    const item: Diagnostic = { range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, message: 'Cannot find name', severity: 1 };

    it('asks again for every open document when one changes, since a document depends on the others', async () => {
        const { server, spawner, clock, diagnostics } = rig('typescript', fakeSpawner(NATIVE));
        const first = document('/work/src/a.ts', 'typescript', 'a');
        const second = document('/work/src/b.ts', 'typescript', 'b');
        server.attach(first);
        server.attach(second);
        await settle();
        const asked: string[] = [];
        spawner.processes[0].server.handle('textDocument/diagnostic', (params) => {
            asked.push((params as { textDocument: { uri: string } }).textDocument.uri);
            return { kind: 'full', items: [item] };
        });
        first.version = 2;
        await server.change(first, [{ text: 'a2' }]);
        expect(clock.pending).toBe(2);
        clock.fire();
        await settle();
        expect(asked.sort()).toEqual(['file:///work/src/a.ts', 'file:///work/src/b.ts']);
        expect(diagnostics.map((report) => report.path).sort()).toEqual(['src/a.ts', 'src/b.ts']);
    });

    it('asks for every open document when the server refreshes its diagnostics', async () => {
        const { server, spawner, clock } = rig('typescript', fakeSpawner(NATIVE));
        server.attach(document('/work/src/a.ts', 'typescript', 'a'));
        server.attach(document('/work/src/b.ts', 'typescript', 'b'));
        await settle();
        await spawner.processes[0].server.connection.request('workspace/diagnostic/refresh');
        await settle();
        expect(clock.pending).toBe(2);
    });

    it('reports the documents a report carries along, when the server has them open', async () => {
        const { server, spawner, clock, diagnostics } = rig('typescript', fakeSpawner(NATIVE));
        const first = document('/work/src/a.ts', 'typescript', 'a');
        server.attach(first);
        server.attach(document('/work/src/b.ts', 'typescript', 'b'));
        await settle();
        spawner.processes[0].server.handle('textDocument/diagnostic', (params) =>
            (params as { textDocument: { uri: string } }).textDocument.uri === 'file:///work/src/a.ts'
                ? {
                      kind: 'full',
                      items: [],
                      relatedDocuments: {
                          'file:///work/src/b.ts': { kind: 'full', items: [item] },
                          'file:///work/src/closed.ts': { kind: 'full', items: [item] }
                      }
                  }
                : { kind: 'full', items: [] }
        );
        first.version = 2;
        await server.change(first, [{ text: 'a2' }]);
        clock.fire();
        await settle();
        expect(diagnostics.filter((report) => report.params.diagnostics.length > 0)).toEqual([
            { path: 'src/b.ts', component: 'typescript', params: { uri: 'file:///work/src/b.ts', version: 1, diagnostics: [item] } }
        ]);
    });

    it('knows an open document by the uri a server writes on Windows, whatever its drive letter looks like', async () => {
        const { server, spawner } = rig(
            'typescript',
            fakeSpawner({ typescript: { ...NATIVE.typescript, diagnosticProvider: { interFileDependencies: true, workspaceDiagnostics: true } } })
        );
        const main = { ...document('C:\\work\\a.ts', 'typescript', 'a'), uri: 'file:///C:/work/a.ts', storedPath: 'a.ts' };
        server.attach(main);
        await settle();
        spawner.processes[0].server.handle('workspace/diagnostic', () => ({
            items: [
                { kind: 'full', uri: 'file:///c%3A/work/a.ts', version: null, items: [item] },
                { kind: 'full', uri: 'file:///c%3A/work/b.ts', version: null, items: [item] }
            ]
        }));
        expect((await server.workspaceProblems()).reports.map((report) => report.uri)).toEqual(['file:///c%3A/work/b.ts']);
    });
});

describe('the Vue pair', () => {
    it('starts the TypeScript server first with the plugin, then Vue, and opens a .vue document in both', async () => {
        const { server, spawner } = rig('vue');
        const sfc = document('/work/App.vue', 'vue', '<template><p>{{ n }}</p></template>\n<script setup lang="ts">\nconst n = 1;\n</script>\n');
        server.attach(sfc);
        await settle();
        expect(spawner.processes.map((process) => process.name)).toEqual(['typescript', 'vue']);
        expect(spawner.processes[1].spec.args.at(-1)).toBe(`--tsdk=${normalize('/home/language-servers/vue/node_modules/typescript/lib')}`);
        for (const process of spawner.processes) {
            expect(process.server.documents.get('file:///work/App.vue')?.languageId).toBe('vue');
        }
        expect(Object.keys(server.capabilities ?? {})).toEqual(['typescript', 'vue']);
    });

    it('opens a script in the TypeScript server only, which loads the plugin, so one tsserver serves the whole project', async () => {
        const { server, spawner } = rig('vue');
        const script = document('/work/src/main.ts', 'typescript', "import App from './App.vue';\n");
        server.attach(script);
        await settle();
        const [typescript, vue] = spawner.processes;
        expect(typescript.server.documents.get('file:///work/src/main.ts')?.languageId).toBe('typescript');
        expect(vue.server.documents.has('file:///work/src/main.ts')).toBe(false);
        expect(spawner.processes.filter((process) => process.name === 'typescript')).toHaveLength(1);
        typescript.server.handle('textDocument/hover', () => ({ contents: 'from typescript' }));
        expect((await server.request(script, 'textDocument/hover', { position: { line: 0, character: 3 } })).server).toBe('typescript');
    });

    it('relays the tsserver requests of Vue to the TypeScript server and answers Vue', async () => {
        const { server, spawner } = rig(
            'vue',
            fakeSpawner({ typescript: { textDocumentSync: 2, executeCommandProvider: { commands: ['typescript.tsserverRequest'] } } })
        );
        server.attach(document('/work/App.vue', 'vue', ''));
        await settle();
        const [typescript, vue] = spawner.processes;
        typescript.server.handle('workspace/executeCommand', () => ({ body: { configFileName: '/work/tsconfig.json' } }));
        const answered: unknown[] = [];
        vue.server.connection.onNotification('tsserver/response', (params) => {
            answered.push(params);
        });
        await vue.server.notify('tsserver/request', [[3, '_vue:projectInfo', { file: '/work/App.vue' }]]);
        await settle();
        expect(answered).toEqual([[[3, { configFileName: '/work/tsconfig.json' }]]]);
    });

    it('asks TypeScript inside a script and an expression, Vue elsewhere, and the other when one does not support it', async () => {
        const { server, spawner } = rig('vue');
        const text = '<template>\n  <p>{{ count }}</p>\n</template>\n<script setup lang="ts">\nconst count = 1;\n</script>\n';
        const sfc = document('/work/App.vue', 'vue', text);
        server.attach(sfc);
        await settle();
        const [typescript, vue] = spawner.processes;
        typescript.server.handle('textDocument/hover', () => ({ contents: 'from typescript' }));
        vue.server.handle('textDocument/hover', () => ({ contents: 'from vue' }));
        const at = (line: number, character: number) => ({ position: { line, character } });
        expect((await server.request(sfc, 'textDocument/hover', at(1, 3))).server).toBe('vue');
        expect((await server.request(sfc, 'textDocument/hover', at(1, 9))).server).toBe('typescript');
        expect((await server.request(sfc, 'textDocument/hover', at(4, 8))).server).toBe('typescript');
        vue.server.handle('textDocument/completion', () => []);
        expect((await server.request(sfc, 'textDocument/completion', at(1, 3))).server).toBe('vue');
        const only = fakeSpawner({ vue: { textDocumentSync: 2 }, typescript: { textDocumentSync: 2, hoverProvider: true } });
        const second = rig('vue', only);
        const copy = document('/work/B.vue', 'vue', text);
        second.server.attach(copy);
        await settle();
        only.processes[0].server.handle('textDocument/hover', () => ({ contents: 'fallback' }));
        expect(await second.server.request(copy, 'textDocument/hover', at(1, 3))).toMatchObject({ server: 'typescript', result: { contents: 'fallback' } });
    });

    it('resolves an item with the process that produced it', async () => {
        const { server, spawner } = rig('vue');
        const sfc = document('/work/App.vue', 'vue', '<template></template>');
        server.attach(sfc);
        await settle();
        const [typescript, vue] = spawner.processes;
        typescript.server.handle('completionItem/resolve', (item) => ({ ...(item as object), detail: 'ts' }));
        vue.server.handle('completionItem/resolve', (item) => ({ ...(item as object), detail: 'vue' }));
        expect((await server.request(sfc, 'completionItem/resolve', { label: 'a' }, 'typescript')).result).toEqual({ label: 'a', detail: 'ts' });
        expect((await server.request(sfc, 'completionItem/resolve', { label: 'a' }, 'vue')).result).toEqual({ label: 'a', detail: 'vue' });
    });

    it('is crashed as a whole when either process goes, and the other is killed', async () => {
        const { server, spawner } = rig('vue');
        server.attach(document('/work/App.vue', 'vue', ''));
        await settle();
        await spawner.processes[0].crash();
        await settle();
        expect(server.state).toBe('crashed');
        expect(server.message).toContain('typescript language server exited');
        expect(spawner.processes[1].kills).toEqual(['SIGTERM']);
    });
});

describe('the sidecar of code actions beside the native TypeScript server', () => {
    const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } };
    const capabilities: Partial<Record<string, ServerCapabilities>> = {
        typescript: {
            textDocumentSync: 2,
            codeActionProvider: { resolveProvider: false },
            executeCommandProvider: { commands: ['native.fix'] },
            hoverProvider: true
        },
        'typescript-actions': {
            textDocumentSync: 2,
            codeActionProvider: { resolveProvider: true },
            executeCommandProvider: { commands: ['_typescript.applyRefactoring'] },
            documentFormattingProvider: true
        }
    };
    const params = { range, context: { diagnostics: [] } };
    type Handlers = Record<string, RequestHandler>;

    /* A kind with one document open, whose two processes answer with the handlers they are given. */
    async function started(native: Handlers = {}, sidecar: Handlers = {}) {
        const result = rig('typescript', fakeSpawner(capabilities, [], { typescript: native, 'typescript-actions': sidecar }));
        const main = document('/work/src/a.ts', 'typescript', 'let a = 1;\n');
        result.server.attach(main);
        await settle();
        return { ...result, main };
    }

    it('does not start with the kind, only with the first code action asked for', async () => {
        const { server, spawner, main } = await started({ 'textDocument/codeAction': () => [], 'textDocument/hover': () => ({ contents: 'native' }) });
        expect(spawner.processes.map((process) => process.name)).toEqual(['typescript']);
        expect(server.sidecars).toEqual([{ name: 'typescript-actions', title: 'TypeScript 6', state: 'idle' }]);
        await server.request(main, 'textDocument/hover', { position: range.start });
        expect(spawner.processes).toHaveLength(1);

        await server.request(main, 'textDocument/codeAction', params);
        expect(spawner.processes.map((process) => process.name)).toEqual(['typescript', 'typescript-actions']);
        const [sidecar] = spawner.of('typescript-actions');
        expect(sidecar!.spec.args.slice(1)).toEqual(['--stdio']);
        expect(sidecar!.spec.args[0]).toBe('/home/language-servers/typescript/node_modules/typescript-language-server/lib/cli.mjs');
        expect(sidecar!.server.documents.get('file:///work/src/a.ts')).toEqual({ languageId: 'typescript', text: 'let a = 1;\n', version: 1 });
        expect(server.state).toBe('ready');
        expect(server.sidecars[0]!.state).toBe('ready');
    });

    it('merges its actions with the native ones, the native first, and drops one with the same title and kind', async () => {
        const native = [
            { title: 'Add missing import', kind: 'quickfix' },
            { title: 'Organize Imports', kind: 'source.organizeImports' }
        ];
        const extra = [
            { title: 'Add missing import', kind: 'quickfix' },
            { title: 'Remove unused declaration', kind: 'quickfix' },
            { title: 'Extract to function in module scope', kind: 'refactor.extract.function' },
            { title: 'Organize imports', kind: 'source.organizeImports' }
        ];
        const { server, main } = await started({ 'textDocument/codeAction': () => native }, { 'textDocument/codeAction': () => extra });
        const answer = await server.request(main, 'textDocument/codeAction', params);
        expect(answer.result).toEqual([...native, extra[1], extra[2]]);
        expect(answer.itemServers).toEqual(['typescript', 'typescript', 'typescript-actions', 'typescript-actions']);
        expect(answer.server).toBe('typescript');
    });

    it('serves the actions of the sidecar alone when the native server fails', async () => {
        const { server, main } = await started(
            {
                'textDocument/codeAction': () => {
                    throw new Error('broke');
                }
            },
            { 'textDocument/codeAction': () => [{ title: 'Extract', kind: 'refactor.extract' }] }
        );
        const answer = await server.request(main, 'textDocument/codeAction', params);
        expect(answer).toMatchObject({ result: [{ title: 'Extract', kind: 'refactor.extract' }], server: 'typescript-actions' });
    });

    it('resolves and runs commands on the process that made the action, and nowhere else', async () => {
        const { server, spawner, main } = await started(
            { 'textDocument/codeAction': () => [], 'codeAction/resolve': () => ({ title: 'native' }), 'workspace/executeCommand': () => 'native ran' },
            {
                'textDocument/codeAction': () => [],
                'codeAction/resolve': (item) => ({ ...(item as object), edit: { changes: {} } }),
                'workspace/executeCommand': () => 'sidecar ran'
            }
        );
        await server.request(main, 'textDocument/codeAction', params);
        const [sidecar] = spawner.of('typescript-actions');
        const resolved = await server.request(main, 'codeAction/resolve', { title: 'Extract' }, 'typescript-actions');
        expect(resolved).toMatchObject({ result: { title: 'Extract', edit: { changes: {} } }, server: 'typescript-actions' });
        expect(await server.executeCommand(main, '_typescript.applyRefactoring', [], 'typescript-actions')).toEqual({
            result: 'sidecar ran',
            server: 'typescript-actions'
        });
        expect(await server.executeCommand(main, 'native.fix', [], 'typescript')).toEqual({ result: 'native ran', server: 'typescript' });
        expect(sidecar!.server.paramsOf('workspace/executeCommand')).toHaveLength(1);
        // Nothing but code actions goes to it unless it is asked by name.
        await expect(server.request(main, 'textDocument/formatting', {})).rejects.toMatchObject({ code: -32601 });
        expect(sidecar!.server.paramsOf('textDocument/formatting')).toEqual([]);
    });

    it('keeps it in step with the documents after it started, and shows none of its diagnostics', async () => {
        const { server, spawner, main, diagnostics } = await started({ 'textDocument/codeAction': () => [] }, { 'textDocument/codeAction': () => [] });
        await server.request(main, 'textDocument/codeAction', params);
        const [sidecar] = spawner.of('typescript-actions');
        main.mirror.applyChanges([{ text: 'let a = 12;\n' }]);
        main.version = 2;
        await server.change(main, [{ range: { start: { line: 0, character: 9 }, end: { line: 0, character: 9 } }, text: '2' }]);
        const second = document('/work/src/b.ts', 'typescript', 'let b = 1;\n');
        server.attach(second);
        await settle();
        expect(sidecar!.server.documents.get('file:///work/src/a.ts')).toEqual({ languageId: 'typescript', text: 'let a = 12;\n', version: 2 });
        expect(sidecar!.server.documents.get('file:///work/src/b.ts')?.text).toBe('let b = 1;\n');
        diagnostics.length = 0;
        await sidecar!.server.publishDiagnostics('file:///work/src/a.ts', [{ range, message: 'from the sidecar' }], 2);
        await settle();
        expect(diagnostics).toEqual([]);
        await server.detach(second);
        expect(sidecar!.server.documents.has('file:///work/src/b.ts')).toBe(false);
    });

    it("is not started for organize imports, which are the native server's own", async () => {
        const { server, spawner, main } = await started(
            { 'textDocument/codeAction': () => [{ title: 'Organize Imports', kind: 'source.organizeImports' }] },
            { 'textDocument/codeAction': () => [] }
        );
        await server.request(main, 'textDocument/codeAction', { ...params, context: { diagnostics: [], only: ['source.organizeImports'] } });
        expect(spawner.processes).toHaveLength(1);
        await server.request(main, 'textDocument/codeAction', { ...params, context: { diagnostics: [], only: ['refactor.extract'] } });
        expect(spawner.processes).toHaveLength(2);
    });

    it('offers resolving and the refactor kinds before it has started', async () => {
        const { server, main } = await started();
        const providers = server.providers(main, ['textDocument/codeAction']);
        expect(providers['textDocument/codeAction']).toMatchObject({
            resolveProvider: true,
            codeActionKinds: expect.arrayContaining(['quickfix', 'refactor.extract'])
        });
        expect(server.canAnswer(main, 'textDocument/codeAction', params)).toBe(true);
        expect(server.providers(document('/work/a.py', 'python', ''), ['textDocument/codeAction'])).toEqual({});
    });

    it('is left out when it does not answer in time, even the first call that waited for its start, and its late answer is dropped', async () => {
        const { server, main, clock } = await started(
            { 'textDocument/codeAction': () => [{ title: 'Native', kind: 'quickfix' }] },
            { 'textDocument/codeAction': () => new Promise(() => undefined) }
        );
        const asked = server.request(main, 'textDocument/codeAction', params);
        await settle();
        clock.fire();
        const answer = await asked;
        expect(answer.result).toEqual([{ title: 'Native', kind: 'quickfix' }]);
        expect(answer.itemServers).toBeUndefined();
        expect(server.log.tail().some((line) => line.text.includes('did not answer textDocument/codeAction'))).toBe(true);
    });

    it('does not crash the kind when it ends, and stays away until the kind starts again', async () => {
        const { server, spawner, main } = await started(
            { 'textDocument/codeAction': () => [{ title: 'Native', kind: 'quickfix' }] },
            { 'textDocument/codeAction': () => [] }
        );
        await server.request(main, 'textDocument/codeAction', params);
        spawner.of('typescript-actions')[0]!.say('out of memory');
        await spawner.of('typescript-actions')[0]!.crash(137);
        await settle();
        expect(server.state).toBe('ready');
        expect(server.sidecars[0]).toMatchObject({ state: 'crashed', message: 'The TypeScript 6 language server exited with code 137: out of memory' });
        const answer = await server.request(main, 'textDocument/codeAction', params);
        expect(answer.result).toEqual([{ title: 'Native', kind: 'quickfix' }]);
        expect(spawner.of('typescript-actions')).toHaveLength(1);
        expect(server.providers(main, ['textDocument/codeAction'])['textDocument/codeAction']).toEqual({ resolveProvider: false });
        await server.restart();
        expect(server.sidecars[0]!.state).toBe('idle');
    });

    it('is ended with the kind', async () => {
        const { server, spawner, main } = await started({ 'textDocument/codeAction': () => [] }, { 'textDocument/codeAction': () => [] });
        await server.request(main, 'textDocument/codeAction', params);
        await server.stop();
        const [sidecar] = spawner.of('typescript-actions');
        expect(sidecar!.kills).toEqual(['SIGTERM']);
        expect(sidecar!.server.shutdownRequested).toBe(true);
    });
});

describe('the settings of a project the SQL servers read', () => {
    const settings = {
        sql: { dialect: 'mysql', schema: '/home/snapshots/shop.json', overrides: [{ path: '/work/db/report.sql', dialect: 'sqlite' }] },
        unbound: ['/work/db/loose.sql']
    };

    function sqlServer(kind: 'sql-native' | 'php-native', current: { value: ProjectSqlSettings | null }) {
        return rig(kind, fakeSpawner(), {
            native: () => ({ executable: `/home/bin/${kind === 'sql-native' ? 'sql' : 'php'}-language-server`, stubsCommit: 'c'.repeat(40) }),
            sqlSettings: async () => current.value
        });
    }

    it('starts the SQL server with them, and answers each document with its own', async () => {
        const { server, spawner } = sqlServer('sql-native', { value: settings });
        server.attach(document('/work/db/a.sql', 'sql', 'SELECT 1;'));
        await settle();
        const [process] = spawner.processes;
        expect(process!.spec.command).toBe('/home/bin/sql-language-server');
        expect((process!.server.paramsOf('initialize')[0] as { initializationOptions: unknown }).initializationOptions).toEqual({
            sqlLanguageServer: settings.sql
        });
        expect(process!.server.paramsOf('workspace/didChangeConfiguration')).toEqual([{ settings: { sqlLanguageServer: settings.sql } }]);
        const answers = await process!.server.request<unknown[]>('workspace/configuration', {
            items: [
                { scopeUri: 'file:///work/db/a.sql', section: 'sqlLanguageServer' },
                { scopeUri: 'file:///work/db/loose.sql', section: 'sqlLanguageServer' }
            ]
        });
        expect(answers).toEqual([settings.sql, { dialect: 'generic' }]);
    });

    it('tells a running server the new settings at once, and the next start takes them too', async () => {
        const current: { value: ProjectSqlSettings | null } = { value: settings };
        const { server, spawner } = sqlServer('sql-native', current);
        server.attach(document('/work/db/a.sql', 'sql', 'SELECT 1;'));
        await settle();
        const next: ProjectSqlSettings = { ...settings, sql: { dialect: 'mariadb', version: '11.4.2-MariaDB' } };
        current.value = next;
        await server.reconfigure(next);
        await settle();
        expect(spawner.processes[0]!.server.paramsOf('workspace/didChangeConfiguration').at(-1)).toEqual({ settings: { sqlLanguageServer: next.sql } });
        await server.restart();
        await settle();
        expect((spawner.processes[1]!.server.paramsOf('initialize')[0] as { initializationOptions: unknown }).initializationOptions).toEqual({
            sqlLanguageServer: next.sql
        });
    });

    it('gives the PHP server its storage and stubs, with the SQL of its strings beside them', async () => {
        const { server, spawner } = sqlServer('php-native', { value: settings });
        server.attach(document('/work/a.php', 'php', '<?php'));
        await settle();
        const process = spawner.processes[0]!;
        expect((process.server.paramsOf('initialize')[0] as { initializationOptions: unknown }).initializationOptions).toEqual({
            storagePath: normalize('/home/language-servers/php-native/storage'),
            stubsPath: normalize(`/home/language-servers/php-native/storage/stubs/${'c'.repeat(40)}`),
            sql: settings.sql
        });
        const [answer] = await process.server.request<unknown[]>('workspace/configuration', {
            items: [{ scopeUri: 'file:///work/a.php', section: 'phpLanguageServer' }]
        });
        expect(answer).toEqual({ sql: settings.sql });
    });

    it('gives the PHP server only its storage and stubs when the project has no SQL to give', async () => {
        const { server, spawner } = sqlServer('php-native', { value: null });
        server.attach(document('/work/a.php', 'php', '<?php'));
        await settle();
        const process = spawner.processes[0]!;
        expect((process.server.paramsOf('initialize')[0] as { initializationOptions: unknown }).initializationOptions).toEqual({
            storagePath: normalize('/home/language-servers/php-native/storage'),
            stubsPath: normalize(`/home/language-servers/php-native/storage/stubs/${'c'.repeat(40)}`)
        });
        expect(process.server.paramsOf('workspace/didChangeConfiguration')).toEqual([]);
    });
});

describe('the hold on build code', () => {
    it('starts with the hold a person set while the first start still read its configuration', async () => {
        const reading = Promise.withResolvers<void>();
        const gate = Promise.withResolvers<null>();
        const rust = KIND_PROFILES.rust;
        let held = false;
        const { server, spawner } = rig('rust', fakeSpawner(), {
            // rust-analyzer reads no settings of the project; one that does gives the start a read to hold up.
            profile: { ...rust, components: rust.components.map((component) => ({ ...component, settings: () => ({}) })) },
            native: () => ({ executable: '/home/bin/rust-analyzer' }),
            buildHeld: () => held,
            sqlSettings: () => {
                reading.resolve();

                return gate.promise;
            }
        });

        server.attach(document('/work/src/main.rs', 'rust', 'fn main() {}'));
        await reading.promise;
        held = true;
        gate.resolve(null);
        await server.ensureStarted();
        await settle();

        const [process] = spawner.processes;

        expect(spawner.processes).toHaveLength(1);
        expect(process!.server.paramsOf('initialize')[0]).toMatchObject({
            initializationOptions: { cargo: { buildScripts: { enable: false } }, procMacro: { enable: false }, checkOnSave: false }
        });
        expect(process!.spec.env).toMatchObject({ RUSTC_WRAPPER: '', RUSTC_WORKSPACE_WRAPPER: '' });
        expect(server.appliedBuildHeld).toBe(true);
    });

    it.each([
        ['swift', 'swift', '/work/Sources/App/main.swift', 'sourcekit-lsp'],
        ['zig', 'zig', '/work/src/main.zig', 'zls']
    ] as const)('does not start %s when a person set the hold while the first start still read its configuration', async (kind, languageId, path, program) => {
        const reading = Promise.withResolvers<void>();
        const gate = Promise.withResolvers<null>();
        const profile = KIND_PROFILES[kind];
        let held = false;
        const { server, spawner } = rig(kind, fakeSpawner(), {
            profile: { ...profile, components: profile.components.map((component) => ({ ...component, settings: () => ({}) })) },
            native: () => ({ executable: `/home/bin/${program}` }),
            buildHeld: () => held,
            sqlSettings: () => {
                reading.resolve();

                return gate.promise;
            }
        });

        server.attach(document(path, languageId, ''));
        await reading.promise;
        held = true;
        gate.resolve(null);
        await server.ensureStarted();
        await settle();

        expect(spawner.processes).toHaveLength(0);
        expect(server.state).toBe('stopped');
    });
});

describe('the features a server answers beyond the first ones', () => {
    const position = { line: 0, character: 1 };
    const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } };
    const item = { name: 'Base', kind: 5, uri: 'file:///work/a.css', range, selectionRange: range };

    async function started(capabilities: ServerCapabilities) {
        const { server, spawner } = rig('css', fakeSpawner({ css: capabilities }));
        const main = document('/work/a.css', 'css', 'a {}');
        server.attach(main);
        await settle();

        return { server, main, fake: spawner.processes[0]!.server };
    }

    it.each([
        ['textDocument/prepareTypeHierarchy', { typeHierarchyProvider: true }, { position }, { textDocument: { uri: 'file:///work/a.css' }, position }],
        [
            'textDocument/rangesFormatting',
            { documentRangeFormattingProvider: { rangesSupport: true } },
            { ranges: [range], options: { tabSize: 4, insertSpaces: true } },
            { textDocument: { uri: 'file:///work/a.css' }, ranges: [range], options: { tabSize: 4, insertSpaces: true } }
        ]
    ] as const)('sends %s with the params the server expects', async (method, capabilities, params, expected) => {
        const { server, main, fake } = await started({ textDocumentSync: 2, ...capabilities } as ServerCapabilities);
        fake.handle(method, () => null);

        await server.request(main, method, params);

        expect(fake.paramsOf(method)).toEqual([expected]);
    });

    it('sends a type hierarchy follow-up with the item and no textDocument', async () => {
        const { server, main, fake } = await started({ textDocumentSync: 2, typeHierarchyProvider: true });
        fake.handle('typeHierarchy/supertypes', () => []);
        fake.handle('typeHierarchy/subtypes', () => []);

        await server.request(main, 'typeHierarchy/supertypes', { item });
        await server.request(main, 'typeHierarchy/subtypes', { item });

        expect(fake.paramsOf('typeHierarchy/supertypes')).toEqual([{ item }]);
        expect(fake.paramsOf('typeHierarchy/subtypes')).toEqual([{ item }]);
    });

    it('asks willSaveWaitUntil only of a server that set it, with the reason', async () => {
        const wanting = await started({ textDocumentSync: { change: 2, willSaveWaitUntil: true } });
        wanting.fake.handle('textDocument/willSaveWaitUntil', () => []);

        await wanting.server.request(wanting.main, 'textDocument/willSaveWaitUntil', { reason: 2 });

        expect(wanting.fake.paramsOf('textDocument/willSaveWaitUntil')).toEqual([{ textDocument: { uri: 'file:///work/a.css' }, reason: 2 }]);

        const plain = await started({ textDocumentSync: 2 });

        await expect(plain.server.request(plain.main, 'textDocument/willSaveWaitUntil', { reason: 1 })).rejects.toMatchObject({ code: -32601 });
    });
});

describe('a save of a document', () => {
    async function started(textDocumentSync: ServerCapabilities['textDocumentSync']) {
        const { server, spawner } = rig('css', fakeSpawner({ css: { textDocumentSync } }));
        const main = document('/work/a.css', 'css', 'a {}');
        server.attach(main);
        await settle();

        return { server, main, fake: spawner.processes[0]!.server };
    }

    it('tells a server that asked about willSave with the reason, and one that did not nothing', async () => {
        const asking = await started({ change: 2, willSave: true });
        await asking.server.willSave(asking.main, 2);
        await settle();

        expect(asking.fake.paramsOf('textDocument/willSave')).toEqual([{ textDocument: { uri: 'file:///work/a.css' }, reason: 2 }]);

        const plain = await started(2);
        await plain.server.willSave(plain.main, 1);
        await settle();

        expect(plain.fake.paramsOf('textDocument/willSave')).toEqual([]);
    });

    it('sends didSave with the text only to a server that asked for it', async () => {
        const withText = await started({ change: 2, save: { includeText: true } });
        await withText.server.saved(withText.main);
        await settle();

        expect(withText.fake.paramsOf('textDocument/didSave')).toEqual([{ textDocument: { uri: 'file:///work/a.css' }, text: 'a {}' }]);

        const plain = await started(2);
        await plain.server.saved(plain.main);
        await settle();

        expect(plain.fake.paramsOf('textDocument/didSave')).toEqual([]);
    });

    it('sends nothing while the server is not up', async () => {
        const { server } = rig('css');
        const main = document('/work/a.css', 'css', 'a {}');

        await expect(server.willSave(main, 1)).resolves.toBeUndefined();
        await expect(server.saved(main)).resolves.toBeUndefined();
    });
});

describe('what a server says to a person', () => {
    async function started() {
        const made = rig('css');
        made.server.attach(document('/work/a.css', 'css', 'a {}'));
        await settle();

        return { ...made, fake: made.spawner.processes[0]!.server };
    }

    it('writes its log lines with where they came from and how serious they are', async () => {
        const { server, fake, spawner } = await started();

        await fake.notify('window/logMessage', { type: 2, message: 'careful' });
        await fake.notify('$/logTrace', { message: 'Sending request', verbose: 'params' });
        spawner.processes[0]!.say('boom');
        await settle();

        expect(server.log.tail().map((line) => [line.text, line.source, line.level])).toEqual([
            ['careful', 'log', 'warning'],
            ['Sending request', 'trace', undefined],
            ['params', 'trace', undefined],
            ['boom', 'stderr', undefined]
        ]);
    });

    it('starts at trace off, sends the value with initialize and $/setTrace, and keeps it across a restart', async () => {
        const { server, fake, spawner } = await started();

        expect(server.traceValue).toBe('off');
        expect((fake.paramsOf('initialize')[0] as { trace: string }).trace).toBe('off');

        await server.setTrace('verbose');
        await settle();

        expect(fake.paramsOf('$/setTrace')).toEqual([{ value: 'verbose' }]);

        await server.restart();
        await settle();

        expect((spawner.processes.at(-1)!.server.paramsOf('initialize')[0] as { trace: string }).trace).toBe('verbose');
    });

    it('hands a message and a message request to the host, and answers the request with the action it chose', async () => {
        const { fake, messages } = await started();

        await fake.notify('window/showMessage', { type: 1, message: 'broken' });
        const chosen = await fake.request('window/showMessageRequest', { type: 3, message: 'update?', actions: [{ title: 'Yes' }, { title: 'No' }] });

        expect(messages).toEqual([
            { params: { type: 1, message: 'broken' }, request: false },
            { params: { type: 3, message: 'update?', actions: [{ title: 'Yes' }, { title: 'No' }] }, request: true }
        ]);
        expect(chosen).toEqual({ title: 'Yes' });
    });

    it('hands a request to show a document to the host and answers with its verdict', async () => {
        const { fake, shown } = await started();

        const answer = await fake.request('window/showDocument', { uri: 'file:///work/b.css' });

        expect(shown).toEqual([{ uri: 'file:///work/b.css' }]);
        expect(answer).toEqual({ success: true });
    });

    it('drops telemetry', async () => {
        const { server, fake } = await started();

        await fake.notify('telemetry/event', { secret: 'x' });
        await settle();

        expect(server.log.tail().some((line) => line.text.includes('secret'))).toBe(false);
    });
});

describe('the storage a server may read', () => {
    it('waits for beforeSpawn before it spawns anything, and is live meanwhile', async () => {
        const gate = Promise.withResolvers<void>();
        const { server, spawner } = rig('css', fakeSpawner(), { beforeSpawn: () => gate.promise });

        expect(server.live).toBe(false);

        server.attach(document('/work/a.css', 'css', 'a {}'));
        await settle();

        expect(server.live).toBe(true);
        expect(spawner.processes).toHaveLength(0);

        gate.resolve();
        await settle();

        expect(spawner.processes).toHaveLength(1);
        expect(server.state).toBe('ready');
    });

    it('is live until the process exited, and not before it ended', async () => {
        const { server, spawner } = rig('css');
        server.attach(document('/work/a.css', 'css', 'a {}'));
        await settle();

        expect(server.live).toBe(true);

        await spawner.processes[0].crash();
        await settle();

        expect(server.live).toBe(false);
    });
});
