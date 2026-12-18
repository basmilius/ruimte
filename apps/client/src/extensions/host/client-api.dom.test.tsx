import { afterEach, describe, expect, test } from 'bun:test';
import type { ExtensionManifest, ProjectSummary } from '@ruimte/contracts';
import { act, createElement, type ComponentType } from 'react';
import { folderWatches } from '@/controllers/fs-watch';
import { clientApiFor, type LoadedExtension } from '@/extensions/host/client-api';
import { useHostDialog } from '@/extensions/host/host-dialog-state';
import { forgetExtension, registerExtension } from '@/extensions/host/runtime';
import { nodeInfoOf } from '@/extensions/slots';
import { defaultCanvases, focusedCanvas } from '@/state/canvas';
import type { CanvasNode } from '@/state/canvas-model';
import { currentEndpointId } from '@/state/current-endpoint';
import { useDocument } from '@/state/document';
import { LOCAL_ENDPOINT_ID, useEndpoints, type Endpoint } from '@/state/endpoints';
import { useContributions } from '@/state/extension-registry';
import { useProject } from '@/state/project';
import { useToasts } from '@/state/toasts';
import { useUi } from '@/state/ui';
import { TransportError } from '@/transport';
import { clickOn, mount, until, type Mounted } from '../../../testing/dom';
import { connectFakeMachine, FakeMachine } from '../../../testing/fake-machine';

const PROJECT: ProjectSummary = {
    projectId: 'project-a',
    name: 'A',
    color: '#000',
    folder: '/work/a',
    lastOpenedAt: 0,
    closedAt: null,
    available: true,
    icon: { kind: 'initial', value: 'A' },
    nameSource: 'chosen'
};

const SECOND: Endpoint = {
    id: 'second-machine',
    label: 'Second',
    httpBaseUrl: 'http://127.0.0.1:2',
    wsBaseUrl: 'ws://127.0.0.1:2',
    reachability: 'lan',
    daemonId: null,
    daemonPublicKey: null
};

let mounted: Mounted | null = null;
let disconnect: (() => void) | null = null;

/* This machine in front with `first`, and a second row behind `second` for the window to move to. */
function twoMachines(first: FakeMachine, second: FakeMachine): () => void {
    useEndpoints.getState().add(SECOND);

    const releaseFirst = connectFakeMachine(first);
    const releaseSecond = connectFakeMachine(second, SECOND.id);

    return () => {
        releaseSecond();
        releaseFirst();
        useEndpoints.getState().setActive(LOCAL_ENDPOINT_ID);
        useEndpoints.getState().remove(SECOND.id);
    };
}

function loaded(permissions: Record<string, string> = {}): { extension: LoadedExtension; api: ReturnType<typeof clientApiFor> } {
    const manifest: ExtensionManifest = { id: 'acme.probe', name: 'Probe', version: '0.1.0', api: '1.0', permissions };
    const extension: LoadedExtension = { manifest, base: '/', disposers: [], settings: null };

    registerExtension(extension);

    return { extension, api: clientApiFor(extension) };
}

afterEach(async () => {
    await mounted?.unmount();
    mounted = null;
    disconnect?.();
    disconnect = null;
    forgetExtension('acme.probe');
    useHostDialog.getState().request?.answer(null);
    useProject.setState({ current: null });
});

describe('the client API', () => {
    test('stops what onEvent listens to when the extension goes', async () => {
        const { api } = loaded();
        const heard: (string | null)[] = [];

        api.onEvent('view.changed', ({ view }) => heard.push(view?.id ?? null));
        useDocument.setState({ activeViewId: 'one' });
        forgetExtension('acme.probe');
        useDocument.setState({ activeViewId: 'two' });

        expect(heard).toEqual(['one']);
    });

    test('answers outside-project for a path that leaves the project with backslashes', async () => {
        const { api } = loaded({ 'files.read': 'Reads notes' });

        useProject.setState({ current: PROJECT });

        expect(await api.files.readText('sub\\..\\..\\x')).toEqual({
            ok: false,
            error: { code: 'outside-project', message: 'sub\\..\\..\\x is outside the project folder' }
        });
    });

    test('has the machine judge a read where it really leads, so a symlink in the project cannot lead out', async () => {
        const machine = new FakeMachine();
        const { api } = loaded({ 'files.read': 'Reads notes' });

        machine.answer('extension.fileRead', () => {
            throw new TransportError('outside-project', 'Outside');
        });
        machine.answer('fs.list', () => ({ path: '/work/a/src', entries: [], truncated: false }));
        disconnect = connectFakeMachine(machine);
        useProject.setState({ current: PROJECT });

        expect(await api.files.readText('link.md')).toMatchObject({ ok: false, error: { code: 'outside-project' } });
        expect(await api.files.list('src')).toMatchObject({ ok: true });
        expect(machine.requests('extension.fileRead')).toEqual([{ id: 'acme.probe', projectId: PROJECT.projectId, path: 'link.md', as: 'text' }]);
        expect(machine.requests('fs.read')).toEqual([]);
        expect(machine.requests('fs.list')).toEqual([{ path: '/work/a/src', within: '/work/a' }]);
    });

    test('lists no folder the machine holds to be the state of a repository or of Ruimte', async () => {
        const machine = new FakeMachine();
        const { api } = loaded({ 'files.read': 'Reads notes' });

        machine.answer('extension.fileCheck', ({ path }) => {
            if (path === '/work/a/repo') {
                throw new TransportError('refused', 'repo is the state of a repository or of Ruimte, which no extension reads or writes');
            }

            return { kind: 'directory' as const };
        });
        machine.answer('fs.list', () => ({ path: '/work/a/src', entries: [], truncated: false }));
        disconnect = connectFakeMachine(machine);
        useProject.setState({ current: PROJECT });

        expect(await api.files.list('repo')).toMatchObject({ ok: false, error: { code: 'refused' } });
        expect(await api.files.list('src')).toMatchObject({ ok: true });
        expect(machine.requests('fs.list')).toEqual([{ path: '/work/a/src', within: '/work/a' }]);
    });

    test('opens no file a symlink in the project leads out of, and none that is a folder, without reading it', async () => {
        const machine = new FakeMachine();
        const { api } = loaded();

        machine.answer('extension.fileCheck', ({ path }) => {
            if (path === '/work/a/link.md') {
                throw new TransportError('outside-project', 'Outside');
            }

            return { kind: 'directory' as const };
        });
        disconnect = connectFakeMachine(machine);
        useProject.setState({ current: PROJECT });

        expect(await api.files.open('link.md')).toMatchObject({ ok: false, error: { code: 'outside-project' } });
        expect(await api.files.open('src')).toMatchObject({ ok: false, error: { code: 'refused' } });
        expect(machine.requests('extension.fileCheck')).toEqual([
            { id: 'acme.probe', projectId: PROJECT.projectId, path: '/work/a/link.md' },
            { id: 'acme.probe', projectId: PROJECT.projectId, path: '/work/a/src' }
        ]);
        expect(machine.requests('fs.read')).toEqual([]);
        expect(machine.requests('fs.locate')).toEqual([]);
    });

    test('places a file node only for a path the machine holds to the project, by its path in the project', async () => {
        const machine = new FakeMachine();
        const { api } = loaded({ 'canvas.write': 'Places notes' });

        machine.answer('extension.fileCheck', ({ path }) => {
            if (path === '/work/a/link.md') {
                throw new TransportError('outside-project', 'Outside');
            }

            return { kind: 'file' as const };
        });
        disconnect = connectFakeMachine(machine);
        useProject.setState({ current: PROJECT });
        focusedCanvas().setState({ viewId: 'view-1', nodes: {}, selection: [] });

        expect(await api.canvas.createFile('/elsewhere/notes.md')).toMatchObject({ ok: false, error: { code: 'outside-project' } });
        expect(await api.canvas.createFile('link.md')).toMatchObject({ ok: false, error: { code: 'outside-project' } });

        const created = await api.canvas.createFile('/work/a/notes/today.md');

        expect(created.ok).toBe(true);
        expect(Object.values(focusedCanvas().getState().nodes).map((node) => (node as { path?: string }).path)).toEqual(['notes/today.md']);
    });

    test('runs git in a folder the machine holds to the project, and not on a machine that would not', async () => {
        const machine = new FakeMachine();
        const { api } = loaded({ 'git.read': 'Reads history' });

        disconnect = connectFakeMachine(machine);
        useProject.setState({ current: PROJECT });

        expect(await api.git.log({ repository: 'vendor/lib' })).toMatchObject({ ok: true });
        expect(await api.git.status()).toMatchObject({ ok: true });
        expect(machine.requests('git.log')).toEqual([{ cwd: '/work/a/vendor/lib', within: '/work/a', limit: 30 }]);
        expect(machine.requests('git.status')).toEqual([{ cwd: '/work/a', within: '/work/a' }]);

        machine.answersOnly(['git.status', 'git.log', 'git.diff', 'extension.fileRead']);

        expect(await api.git.status()).toMatchObject({ ok: false, error: { code: 'unavailable' } });
        expect(machine.requests('git.status')).toHaveLength(1);
    });

    test("shares a folder's watch with the files panel, and lets go of its own when the extension goes", async () => {
        const machine = new FakeMachine();
        const { api } = loaded({ 'files.read': 'Follows notes' });

        disconnect = connectFakeMachine(machine);
        useProject.setState({ current: PROJECT });

        machine.answer('extension.fileCheck', () => ({ kind: 'directory' as const }));

        const panel = folderWatches.watch(currentEndpointId(), '/work/a');
        const watched = await api.files.watch('.', () => undefined);

        expect(watched.ok).toBe(true);

        if (watched.ok) {
            watched.value();
        }

        expect(machine.requests('fs.unwatch')).toEqual([]);

        panel.release();
        await api.files.watch('src', () => undefined);
        forgetExtension('acme.probe');

        expect(machine.requests('fs.unwatch')).toEqual([{ path: '/work/a' }, { path: '/work/a/src' }]);
    });

    test('tells a watch of a file about a change a watcher of a folder above it could not name, and not about one it named elsewhere', async () => {
        const machine = new FakeMachine();
        const { api } = loaded({ 'files.read': 'Follows notes' });
        let heard = 0;

        disconnect = connectFakeMachine(machine);
        useProject.setState({ current: PROJECT });
        await api.files.watch('notes/today.md', () => {
            heard += 1;
        });
        machine.emit('fs.changed', { root: '/work/a', paths: ['/work/a/notes'], changedPaths: ['/work/a/src/main.ts'] });
        machine.emit('fs.changed', { root: '/work/a', paths: ['/work/a/notes'] });
        machine.emit('fs.changed', { root: '/work/b', paths: ['/work/b'] });

        expect(heard).toBe(1);
    });

    test('tells a watch of a folder which files under it changed, relative to the project folder', async () => {
        const machine = new FakeMachine();
        const { api } = loaded({ 'files.read': 'Follows notes' });
        const heard: (string[] | null)[] = [];

        machine.answer('extension.fileCheck', () => ({ kind: 'directory' as const }));
        disconnect = connectFakeMachine(machine);
        useProject.setState({ current: PROJECT });
        await api.files.watch('notes', (change) => heard.push(change.paths));
        machine.emit('fs.changed', { root: '/work/a', paths: ['/work/a'], changedPaths: ['/work/a/notes/today.md', '/work/a/src/main.ts'] });
        machine.emit('fs.changed', { root: '/work/a', paths: ['/work/a'] });

        expect(heard).toEqual([['notes/today.md'], null]);
    });

    test('reads, lists and writes no file on a machine that would leave out the project folder it is held to', async () => {
        const machine = new FakeMachine();
        const { api } = loaded({ 'files.read': 'Reads notes', 'files.write': 'Writes notes' });

        disconnect = connectFakeMachine(machine);
        machine.answersOnly(['fs.read', 'fs.list', 'fs.write', 'fs.create']);
        useProject.setState({ current: PROJECT });

        expect(await api.files.readText('link.md')).toMatchObject({ ok: false, error: { code: 'unavailable' } });
        expect(await api.files.list('.')).toMatchObject({ ok: false, error: { code: 'unavailable' } });
        expect(await api.files.write('notes.md', 'Hi')).toMatchObject({ ok: false, error: { code: 'unavailable' } });
        expect(machine.sent.filter((request) => request.type.startsWith('fs.'))).toEqual([]);
    });

    test('asks a machine from before the extension API nothing of it, and answers unavailable', async () => {
        const machine = new FakeMachine();
        const { api } = loaded({ 'launches.read': 'Lists launches', 'agents.run': 'Answers', 'context.read': 'Reads' });

        disconnect = connectFakeMachine(machine);
        machine.answersOnly(['chat.list', 'fs.read']);
        useProject.setState({ current: PROJECT });

        function Count() {
            const count = api.useServer<{ count(): Promise<number> }>().count.use();
            const [stored] = api.useStorage('count', 0, 'machine');

            return (
                <p>
                    {count.ok ? count.value : count.error.code} {stored}
                </p>
            );
        }

        api.defineSidebarCard({ id: 'count', title: 'Count', component: async () => ({ default: Count }) });

        const card = useContributions.getState().sidebarCards.find((each) => each.id === 'acme.probe/count');

        mounted = mount();
        await mounted.render(createElement(card?.component as ComponentType));
        await until(() => mounted?.host.textContent === 'unavailable 0');

        expect(await api.launches.list()).toMatchObject({ ok: false, error: { code: 'unavailable' } });
        expect(await api.agents.run({ prompt: 'Hi' })).toMatchObject({ ok: false, error: { code: 'unavailable' } });
        expect(await api.context.read({ nodes: [{ id: 'note-1' }] })).toMatchObject({ ok: false, error: { code: 'unavailable' } });
        expect(machine.sent.filter((request) => request.type.startsWith('extension.'))).toEqual([]);
    });

    test('answers no-canvas for a node with no canvas in front, and makes it once there is one', async () => {
        const { api } = loaded({ 'canvas.write': 'Writes notes' });

        expect(await api.canvas.createNote({ text: 'Hello' })).toMatchObject({ ok: false, error: { code: 'no-canvas' } });

        focusedCanvas().setState({ viewId: 'view-1' });

        const note = await api.canvas.createNote({ text: 'Hello' });

        expect(note.ok).toBe(true);
        expect(note.ok && focusedCanvas().getState().nodes[note.value.id]?.body).toBe('Hello');
    });

    test("hands on the machine's refusal under its code, says it in the dev terminal, and throws only for an argument of the wrong shape", async () => {
        const machine = new FakeMachine();
        const { extension, api } = loaded({ 'chats.send': 'Pokes a chat' });

        extension.dev = true;
        disconnect = connectFakeMachine(machine);
        machine.answer('chat.send', ({ text }) => {
            throw new TransportError(text === '' ? 'bad-request' : 'forbidden', 'No');
        });

        expect(await api.chats.send({ id: 'chat-1' }, 'Hello')).toEqual({ ok: false, error: { code: 'permission-denied', message: 'No' } });
        expect(machine.requests('extension.log').map(({ text }) => text)).toEqual(['[client] error: chats.send: permission-denied: No']);
        await expect(api.chats.send({ id: 'chat-1' }, '')).rejects.toThrow(TypeError);
    });

    test('stops the run behind a stream that a loop broke off, and only that once', async () => {
        const machine = new FakeMachine();
        const { api } = loaded({ 'agents.run': 'Answers' });
        let finish = (): void => undefined;

        machine.answer('extension.agentStream', ({ runId }) => {
            machine.emit('extension.agentChunk', { runId, text: 'First' });

            return new Promise((resolve) => {
                finish = () => resolve({});
            });
        });
        disconnect = connectFakeMachine(machine);
        useProject.setState({ current: PROJECT });

        const signal = new AbortController();
        const pieces: string[] = [];

        for await (const piece of api.agents.stream({ prompt: 'Hi', signal: signal.signal })) {
            pieces.push(piece.ok ? piece.value.text : piece.error.code);
            break;
        }

        const stopped = machine.requests('extension.agentStop');

        signal.abort();
        finish();

        expect(pieces).toEqual(['First']);
        expect(stopped).toEqual([{ runId: machine.requests('extension.agentStream')[0]?.runId ?? '' }]);
        expect(machine.requests('extension.agentStop')).toHaveLength(1);
    });

    test('reads and writes bytes and text through the machine, which holds a write to the version a read named', async () => {
        const machine = new FakeMachine();
        const { api } = loaded({ 'files.read': 'Reads', 'files.write': 'Writes' });

        machine.answer('extension.fileRead', ({ as }) =>
            as === 'bytes' ? { kind: 'bytes' as const, data: 'iVBORwD/', version: 'v1' } : { kind: 'text' as const, text: 'Old', version: 'v1' }
        );
        machine.answer('extension.fileWrite', ({ version }) => {
            if (version === 'v0') {
                throw new TransportError('stale', 'That file changed on disk since it was read');
            }

            return { version: 'v2' };
        });
        disconnect = connectFakeMachine(machine);
        useProject.setState({ current: PROJECT });

        expect(await api.files.readBytes('logo.png')).toEqual({ ok: true, value: new Uint8Array([137, 80, 78, 71, 0, 255]) });
        expect(await api.files.readText('notes.md', { version: true })).toEqual({ ok: true, value: { text: 'Old', version: 'v1' } });
        expect(await api.files.writeBytes('logo.png', new Uint8Array([1, 2]))).toEqual({ ok: true, value: 'v2' });
        expect(await api.files.write('notes.md', 'New', { version: 'v0' })).toEqual({
            ok: false,
            error: { code: 'changed', message: 'That file changed on disk since it was read' }
        });
        expect(machine.requests('extension.fileWrite')).toEqual([
            { id: 'acme.probe', projectId: PROJECT.projectId, path: 'logo.png', content: { kind: 'bytes', data: 'AQI=' } },
            { id: 'acme.probe', projectId: PROJECT.projectId, path: 'notes.md', content: { kind: 'text', text: 'New' }, version: 'v0' }
        ]);
    });

    test('finds files through the machine, and answers unavailable on a machine that does not', async () => {
        const machine = new FakeMachine();
        const { api } = loaded({ 'files.read': 'Reads' });

        machine.answer('extension.fileFind', () => ({ paths: ['src/app.ts'], truncated: false }));
        disconnect = connectFakeMachine(machine);
        useProject.setState({ current: PROJECT });

        expect(await api.files.find({ extensions: ['ts'] })).toEqual({ ok: true, value: { paths: ['src/app.ts'], truncated: false } });
        await expect(api.files.find({ extensions: ['.ts'] })).rejects.toThrow('files.find takes extensions without the dot, such as ts or md');
        // A key the options carry beyond the four never stands in for the extension or the project.
        expect(await api.files.find({ limit: 5, ...{ id: 'acme.other', projectId: 'project-b' } })).toMatchObject({ ok: true });
        expect(machine.requests('extension.fileFind')).toEqual([
            { id: 'acme.probe', projectId: PROJECT.projectId, extensions: ['ts'] },
            { id: 'acme.probe', projectId: PROJECT.projectId, limit: 5 }
        ]);
        expect(await api.files.find({ folder: '../elsewhere' })).toMatchObject({ ok: false, error: { code: 'outside-project' } });

        machine.answersOnly(['fs.read']);

        expect(await api.files.find()).toMatchObject({ ok: false, error: { code: 'unavailable' } });
    });

    test('keeps a stream on the machine it began on: its chunks still come and its stop goes there after a switch', async () => {
        const first = new FakeMachine();
        const second = new FakeMachine();
        const { api } = loaded({ 'agents.run': 'Answers' });

        first.answer('extension.agentStream', () => new Promise(() => undefined));
        disconnect = twoMachines(first, second);
        useProject.setState({ current: PROJECT });

        const signal = new AbortController();
        const stream = api.agents.stream({ prompt: 'Hi', signal: signal.signal });
        const next = stream.next();

        await until(() => first.requests('extension.agentStream').length === 1);

        const runId = first.requests('extension.agentStream')[0]?.runId ?? '';

        useEndpoints.getState().setActive(SECOND.id);
        first.emit('extension.agentChunk', { runId, text: 'From the first' });

        expect(await next).toEqual({ done: false, value: { ok: true, value: { text: 'From the first' } } });

        signal.abort();

        expect(first.requests('extension.agentStop')).toEqual([{ runId }]);
        expect(second.requests('extension.agentStop')).toEqual([]);
        await stream.return(undefined);
    });

    test("hears a watched file's changes from the machine that holds the watch, not from a path of the same name on another", async () => {
        const first = new FakeMachine();
        const second = new FakeMachine();
        const { api } = loaded({ 'files.read': 'Follows notes' });
        let heard = 0;

        disconnect = twoMachines(first, second);
        useProject.setState({ current: PROJECT });
        await api.files.watch('notes.md', () => {
            heard += 1;
        });
        useEndpoints.getState().setActive(SECOND.id);
        second.emit('fs.changed', { root: '/work/a/notes.md', paths: ['/work/a/notes.md'] });

        const fromSecond = heard;

        first.emit('fs.changed', { root: '/work/a/notes.md', paths: ['/work/a/notes.md'] });

        expect(fromSecond).toBe(0);
        expect(heard).toBe(1);
        // The folder of the file, bound to the project once and then counted with every other reader of it.
        expect(first.requests('fs.watch')).toEqual([{ path: '/work/a', within: '/work/a' }, { path: '/work/a' }]);
        expect(second.requests('fs.watch')).toEqual([]);
    });

    test('lets a callback of a load that was taken down read, change and stream nothing', async () => {
        const machine = new FakeMachine();
        const manifest: ExtensionManifest = {
            id: 'acme.probe',
            name: 'Probe',
            version: '0.1.0',
            api: '1.0',
            permissions: { 'files.read': 'Reads', 'agents.run': 'Answers' }
        };
        const extension: LoadedExtension = { manifest, base: '/', disposers: [], settings: null };
        const api = clientApiFor(extension, registerExtension(extension));
        let answerRead = (): void => undefined;

        machine.answer('extension.fileRead', () => new Promise((resolve) => (answerRead = () => resolve({ kind: 'text', text: 'Secret', version: '1' }))));
        machine.answer('extension.agentStream', () => new Promise(() => undefined));
        disconnect = connectFakeMachine(machine);
        useProject.setState({ current: PROJECT });

        const panel = api.definePanel({ id: 'side', title: 'Side', component: async () => ({ default: () => null }) });
        const read = api.files.readText('notes.md');
        const stream = api.agents.stream({ prompt: 'Hi' });
        const next = stream.next();

        await until(() => machine.requests('extension.fileRead').length === 1 && machine.requests('extension.agentStream').length === 1);
        forgetExtension('acme.probe');
        answerRead();
        panel.open();
        api.host.notify('Late');

        expect(await read).toMatchObject({ ok: false, error: { code: 'unavailable' } });
        expect(await next).toEqual({ done: true, value: undefined });
        expect(machine.requests('extension.agentStop')).toHaveLength(1);
        expect(useUi.getState().panel.kind).not.toBe('extension:acme.probe/side');
        expect(useToasts.getState().toasts.map((toast) => toast.title)).not.toContain('Late');
        expect(await api.files.list('.')).toMatchObject({ ok: false, error: { code: 'unavailable' } });
    });

    test('changes nothing after an await, and runs no handle, of a load that was taken down', async () => {
        const machine = new FakeMachine();
        const manifest: ExtensionManifest = {
            id: 'acme.probe',
            name: 'Probe',
            version: '0.1.0',
            api: '1.0',
            permissions: { 'files.read': 'Reads', 'files.write': 'Writes', 'canvas.write': 'Tidies up' }
        };
        const extension: LoadedExtension = { manifest, base: '/', disposers: [], settings: null };
        const api = clientApiFor(extension, registerExtension(extension));
        const node = { id: 'one', kind: 'note', title: 'One', x: 0, y: 0, w: 200, h: 120 } as CanvasNode;
        let answerRead = (): void => undefined;
        let runs = 0;

        machine.answer('extension.fileRead', () => new Promise((resolve) => (answerRead = () => resolve({ kind: 'text', text: 'Old', version: '1' }))));
        disconnect = connectFakeMachine(machine);
        useProject.setState({ current: PROJECT });
        focusedCanvas().setState({ viewId: 'view-1', nodes: { one: node }, selection: [] });

        const action = api.defineAction({ id: 'tidy', title: 'Tidy', run: () => void (runs += 1) });
        const read = api.files.readText('notes.md');
        const removing = api.canvas.remove([{ id: 'one' }]);

        await until(() => machine.requests('extension.fileRead').length === 1 && useHostDialog.getState().request !== null);
        forgetExtension('acme.probe');
        answerRead();
        useHostDialog.getState().request?.answer('');
        await action.run();
        api.canvas.select([{ id: 'one' }]);

        expect(await read).toMatchObject({ ok: false, error: { code: 'unavailable' } });
        expect(await removing).toMatchObject({ ok: false, error: { code: 'unavailable' } });
        expect(focusedCanvas().getState().nodes.one).toBeDefined();
        expect(focusedCanvas().getState().selection).toEqual([]);
        expect(runs).toBe(0);
        await expect(api.host.busy({ title: 'Late' }, () => 'done')).rejects.toThrow('turned off or replaced');
    });

    test('asks a person in their own words before it removes nodes, and answers refused when they keep them', async () => {
        const { api } = loaded({ 'canvas.write': 'Tidies up' });

        focusedCanvas().setState({ viewId: 'view-1' });

        const removing = api.canvas.remove([{ id: 'one' }]);

        await until(() => useHostDialog.getState().request !== null);

        expect(useHostDialog.getState().request?.title).toBe('Remove 1 node?');
        expect(useHostDialog.getState().request?.body).toBe('Probe asks to remove it.');

        useHostDialog.getState().request?.answer(null);

        expect(await removing).toMatchObject({ ok: false, error: { code: 'refused' } });
    });

    test('moves what an older version of a node stored up before it draws, and saves it with the version it is now', async () => {
        const { api } = loaded();

        function Counter() {
            const [data] = api.useNodeData<{ count: number }>();

            return <p>count {data.count}</p>;
        }

        api.defineNode<{ count: number }>({
            id: 'counter',
            title: 'Counter',
            dataVersion: 2,
            migrate: (stored) => ({ count: typeof stored === 'number' ? stored : 0 }),
            component: async () => ({ default: Counter })
        });

        const raw = { kind: 'extension', id: 'node-1', extension: 'acme.probe', type: 'counter', data: 5 };
        const node = { id: 'node-1', kind: 'unknown', title: 'Counter', x: 0, y: 0, w: 280, h: 160, raw } as CanvasNode;

        focusedCanvas().setState({ nodes: { 'node-1': node } });

        const contribution = useContributions.getState().extensionNodes.find((each) => each.id === 'acme.probe/counter');

        mounted = mount();
        await mounted.render(createElement(contribution?.component as ComponentType<{ nodeId: string }>, { nodeId: 'node-1' }));
        await until(() => mounted?.host.textContent === 'count 5');

        expect(focusedCanvas().getState().nodes['node-1']?.raw).toMatchObject({ data: { count: 5 }, dataVersion: 2 });
    });

    test('draws a surface that reads one node again only when that node changes, not when another moves', async () => {
        const { api } = loaded();
        const renders = { one: 0, two: 0 };
        const at = (x: number, id: string): CanvasNode => ({ id, kind: 'note', title: id, x, y: 0, w: 320, h: 200 }) as CanvasNode;
        const Reader = ({ id }: { id: 'one' | 'two' }) => {
            renders[id] += 1;

            return createElement('p', null, `${id} ${api.useNode({ id }).bounds.x}`);
        };
        const Both = () => createElement('div', null, createElement(Reader, { id: 'one' }), createElement(Reader, { id: 'two' }));

        focusedCanvas().setState({ nodes: { one: at(0, 'one'), two: at(400, 'two') } });
        mounted = mount();
        await mounted.render(createElement(Both));

        const before = { ...renders };

        await act(async () => focusedCanvas().setState(({ nodes }) => ({ nodes: { ...nodes, two: at(800, 'two') } })));

        expect(mounted.host.textContent).toBe('one 0two 800');
        expect(renders.one).toBe(before.one);
        expect(renders.two).toBe(before.two + 1);
    });

    test('hands out the same info for a node that did not change, so a list of nodes keeps what it holds', () => {
        focusedCanvas().setState({ nodes: { one: { id: 'one', kind: 'note', title: 'One', x: 0, y: 0, w: 320, h: 200 } as CanvasNode }, edges: [] });

        const first = nodeInfoOf('one');

        focusedCanvas().setState({ selection: ['one'] });

        expect(nodeInfoOf('one')).toBe(first);
    });

    test('renames a node of an extension, whose title lives in what the extension stored', async () => {
        const { api } = loaded({ 'canvas.write': 'Renames' });
        const raw = { kind: 'extension', id: 'node-1', extension: 'acme.probe', type: 'counter', title: 'Counter' };

        const canvas = defaultCanvases.of('view-rename');

        canvas.setState({
            viewId: 'view-rename',
            nodes: { 'node-1': { id: 'node-1', kind: 'unknown', title: 'Counter', x: 0, y: 0, w: 280, h: 160, raw } as CanvasNode }
        });

        try {
            expect(await api.canvas.update({ id: 'node-1' }, { title: 'Tally' })).toEqual({ ok: true, value: undefined });
            expect(canvas.getState().nodes['node-1']).toMatchObject({ title: 'Tally', raw: { title: 'Tally' } });
        } finally {
            defaultCanvases.release('view-rename');
        }
    });

    test('names the open group a node sits in, the innermost one, and each linked agent once', () => {
        const node = (id: string, kind: string, x: number, y: number, w: number, h: number) => ({ id, kind, title: id, x, y, w, h }) as CanvasNode;

        focusedCanvas().setState({
            nodes: {
                outer: node('outer', 'group', 0, 0, 1000, 1000),
                inner: node('inner', 'group', 100, 100, 400, 400),
                one: node('one', 'chat', 150, 150, 100, 100),
                two: node('two', 'chat', 700, 700, 100, 100)
            },
            edges: [
                { id: 'e1', from: 'one', to: 'two' },
                { id: 'e2', from: 'two', to: 'one' }
            ] as never
        });

        try {
            expect(nodeInfoOf('one')).toMatchObject({ groupId: 'inner', linkedTo: ['two'] });
            expect(nodeInfoOf('two')).toMatchObject({ groupId: 'outer', linkedTo: ['one'] });
        } finally {
            focusedCanvas().setState({ nodes: {}, edges: [] });
        }
    });

    test.each(['project', 'machine'] as const)('a write to %s storage shows in every surface already drawn that reads the key', async (scope) => {
        const machine = new FakeMachine();
        const { api } = loaded();

        machine.answer('extension.storageGet', () => ({ value: 1 }));
        disconnect = connectFakeMachine(machine);
        useProject.setState({ current: PROJECT });

        function Writer() {
            const [count, setCount] = api.useStorage('count', 0, scope);

            return <button onClick={() => setCount(count + 1)}>writer {count}</button>;
        }

        function Reader() {
            const [count] = api.useStorage('count', 0, scope);

            return <p>reader {count}</p>;
        }

        api.defineSidebarCard({ id: 'writer', title: 'Writer', component: async () => ({ default: Writer }) });
        api.defineSidebarCard({ id: 'reader', title: 'Reader', component: async () => ({ default: Reader }) });

        const cards = useContributions.getState().sidebarCards.filter((each) => each.id.startsWith('acme.probe/'));

        mounted = mount();
        await mounted.render(<>{cards.map((card) => createElement(card.component, { key: card.id }))}</>);
        await until(() => mounted?.host.textContent === 'writer 1reader 1');
        await clickOn(mounted.host.querySelector('button'));

        expect(mounted.host.textContent).toBe('writer 2reader 2');
        expect(machine.requests('extension.storageSet')).toEqual([
            { id: 'acme.probe', key: scope === 'project' ? 'project:project-a:count' : 'count', value: 2 }
        ]);
    });

    test("a project's storage starts over in another project that has none", async () => {
        const machine = new FakeMachine();
        const { api } = loaded();

        machine.answer('extension.storageGet', ({ key }) => ({ value: key === 'project:project-a:count' ? 5 : undefined }));
        disconnect = connectFakeMachine(machine);
        useProject.setState({ current: PROJECT });

        function Count() {
            const [count] = api.useStorage('count', 0, 'project');

            return <p>count {count}</p>;
        }

        api.defineSidebarCard({ id: 'count', title: 'Count', component: async () => ({ default: Count }) });

        const card = useContributions.getState().sidebarCards.find((each) => each.id === 'acme.probe/count');

        mounted = mount();
        await mounted.render(createElement(card?.component as ComponentType));
        await until(() => mounted?.host.textContent === 'count 5');
        await act(async () => useProject.setState({ current: { ...PROJECT, projectId: 'project-b' } }));
        await until(() => machine.requests('extension.storageGet').length === 2);
        await act(async () => undefined);

        expect(mounted.host.textContent).toBe('count 0');
    });

    test("reads a machine's storage again once the connection opens, after a first read that failed", async () => {
        const machine = new FakeMachine();
        const { api } = loaded();

        machine.answer('extension.storageGet', () => ({ value: 7 }));
        disconnect = connectFakeMachine(machine);
        machine.drop();

        function Count() {
            const [count] = api.useStorage('count', 0, 'machine');

            return <p>count {count}</p>;
        }

        api.defineSidebarCard({ id: 'count', title: 'Count', component: async () => ({ default: Count }) });

        const card = useContributions.getState().sidebarCards.find((each) => each.id === 'acme.probe/count');

        mounted = mount();
        await mounted.render(createElement(card?.component as ComponentType));

        expect(mounted.host.textContent).toBe('count 0');

        await act(async () => machine.reopen());
        await until(() => mounted?.host.textContent === 'count 7');
    });

    test("shows what another client or server/ wrote to a machine's storage, and writes over it no older value", async () => {
        const machine = new FakeMachine();
        const { api } = loaded();

        machine.answer('extension.storageGet', () => ({ value: 1 }));
        disconnect = connectFakeMachine(machine);

        function Count() {
            const [count] = api.useStorage('count', 0, 'machine');

            return <p>count {count}</p>;
        }

        api.defineSidebarCard({ id: 'count', title: 'Count', component: async () => ({ default: Count }) });

        const card = useContributions.getState().sidebarCards.find((each) => each.id === 'acme.probe/count');

        mounted = mount();
        await mounted.render(createElement(card?.component as ComponentType));
        await until(() => mounted?.host.textContent === 'count 1');
        await act(async () => machine.emit('extension.storageChanged', { id: 'acme.probe', key: 'count', value: 5 }));

        expect(mounted.host.textContent).toBe('count 5');

        await act(async () => machine.emit('extension.storageChanged', { id: 'acme.probe', key: 'count' }));

        expect(mounted.host.textContent).toBe('count 0');

        await act(async () => machine.emit('extension.storageChanged', { id: 'acme.other', key: 'count', value: 9 }));

        expect(mounted.host.textContent).toBe('count 0');
    });

    test('goes back to what the machine holds when it refuses a write, and says so', async () => {
        const machine = new FakeMachine();
        const { api } = loaded();

        machine.answer('extension.storageGet', () => ({ value: 1 }));
        machine.answer('extension.storageSet', () => {
            throw new TransportError('internal', 'The disk is full');
        });
        disconnect = connectFakeMachine(machine);

        function Count() {
            const [count, setCount] = api.useStorage('count', 0, 'machine');

            return <button onClick={() => setCount(2)}>count {count}</button>;
        }

        api.defineSidebarCard({ id: 'count', title: 'Count', component: async () => ({ default: Count }) });

        const card = useContributions.getState().sidebarCards.find((each) => each.id === 'acme.probe/count');

        mounted = mount();
        await mounted.render(createElement(card?.component as ComponentType));
        await until(() => mounted?.host.textContent === 'count 1');
        await clickOn(mounted.host.querySelector('button'));
        await until(() => mounted?.host.textContent === 'count 1');

        expect(useToasts.getState().toasts.map((toast) => [toast.title, toast.description])).toContainEqual([
            'Probe could not save its data',
            'storage count: The disk is full'
        ]);
    });

    test('says when it could not read what the machine answered for a key, rather than show it as never written', async () => {
        const machine = new FakeMachine();
        const { api } = loaded();

        machine.answer('extension.storageGet', () => {
            throw new TransportError('bad-reply', 'The reply did not fit');
        });
        disconnect = connectFakeMachine(machine);

        function Count() {
            const [count] = api.useStorage('count', 0, 'machine');

            return <p>count {count}</p>;
        }

        api.defineSidebarCard({ id: 'count', title: 'Count', component: async () => ({ default: Count }) });

        const card = useContributions.getState().sidebarCards.find((each) => each.id === 'acme.probe/count');

        mounted = mount();
        await mounted.render(createElement(card?.component as ComponentType));
        await until(() => useToasts.getState().toasts.some((toast) => toast.description === 'storage count: The reply did not fit'));
    });

    test('asks server/ again for what .use() kept once reload drops it, also after a failure', async () => {
        const machine = new FakeMachine();
        const { api } = loaded();
        let key: string | null = null;

        machine.answer('extension.call', ({ method, args }) => {
            if (method === 'saveKey') {
                key = String(args[0]);

                return { result: null };
            }

            if (key === null) {
                throw new TransportError('failed', 'Add your tracker key');
            }

            return { result: ['FOO-1'] };
        });
        disconnect = connectFakeMachine(machine);

        function Tickets() {
            const tickets = api.useServer<{ tickets(): Promise<string[]> }>().tickets.use();

            return <p>{tickets.ok ? tickets.value.join(', ') : tickets.error.message}</p>;
        }

        function Settings() {
            const server = api.useServer<{ saveKey(key: string): Promise<void>; tickets(): Promise<string[]> }>();
            const save = async () => {
                await server.saveKey('secret');
                server.tickets.reload();
            };

            return <button onClick={() => void save()}>Save</button>;
        }

        api.defineSidebarCard({ id: 'tickets', title: 'Tickets', component: async () => ({ default: Tickets }) });
        api.defineSidebarCard({ id: 'settings', title: 'Settings', component: async () => ({ default: Settings }) });

        const cards = useContributions.getState().sidebarCards.filter((each) => each.id.startsWith('acme.probe/'));

        mounted = mount();
        await mounted.render(<>{cards.map((card) => createElement(card.component, { key: card.id }))}</>);
        await until(() => mounted?.host.textContent === 'Add your tracker keySave');
        await clickOn(mounted.host.querySelector('button'));
        await until(() => mounted?.host.textContent === 'FOO-1Save');

        expect(machine.requests('extension.call').map(({ method }) => method)).toEqual(['tickets', 'saveKey', 'tickets']);
    });
});
