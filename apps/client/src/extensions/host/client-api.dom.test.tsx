import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { ThemeScope } from '@adecore/ui';
import { BYTES_CHUNK_MAX, EMPTY_DIAGRAM, EXTENSION_FILE_MAX_BYTES, type ExtensionManifest } from '@ruimte/contracts';
import { base64Of } from '@ruimte/contracts/base64';
import type { PrintDocumentRequest, PrintDocumentResult, RenderDocumentRequest, RenderDocumentResult } from '@ruimte/desktop-bridge';
import { act, createElement, type ComponentType } from 'react';
import { folderWatches } from '@/controllers/fs-watch';
import type { OpenedFile } from '@/desktop/bridge';
import { clientApiFor, type LoadedExtension } from '@/extensions/host/client-api';
import { useHostDialog } from '@/extensions/host/host-dialog-state';
import { HostDialogs } from '@/extensions/host/host-dialogs';
import { forgetExtension, registerExtension } from '@/extensions/host/runtime';
import { nodeInfoOf } from '@/extensions/slots';
import { conflictsDialog } from '@/registry/conflicts-dialog';
import { provideRender } from '@/render-port/render-port';
import { exportDocument } from '@/render/export';
import { RenderStage } from '@/render/stage';
import { defaultCanvases, focusedCanvas } from '@/state/canvas';
import type { CanvasNode } from '@/state/canvas-model';
import { currentEndpointId } from '@/state/current-endpoint';
import { defaultDiagrams } from '@/state/diagram';
import { useDocument } from '@/state/document';
import { LOCAL_ENDPOINT_ID, useEndpoints } from '@/state/endpoints';
import { useContributions } from '@/state/extension-registry';
import { useFiles } from '@/state/files';
import { endpointKey } from '@/state/keys';
import { useProject } from '@/state/project';
import { useTextDrafts } from '@/state/text-drafts';
import { useTheme } from '@/state/theme';
import { useToasts } from '@/state/toasts';
import { useUi } from '@/state/ui';
import { TransportError } from '@/transport';
import type { Connection } from '@/workspace/connections';
import { useWindow } from '@/workspace/window';
import type { ClipboardContent } from '../../../../../packages/extension/client';
import { Caught } from '../../../testing/caught';
import { clickOn, mount, until, type Mounted } from '../../../testing/dom';
import { installDesktop, removeDesktop } from '../../../testing/dom-helpers';
import { fakeClipboard } from '../../../testing/fake-clipboard';
import { remoteEndpoint } from '../../../testing/fake-link';
import { connectFakeMachine, FakeMachine } from '../../../testing/fake-machine';
import { emptyCanvas, projectSummary } from '../../../testing/project-fixtures';
import { fetchableBlobs, loadsOf, outsideAct, pngOf, TurnClock } from '../../../testing/render-stage';

const PROJECT = projectSummary('project-a', 'A', '/work/a');

const SECOND = remoteEndpoint('second-machine', 'Second');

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
    const extension: LoadedExtension = { manifest, base: '/', disposers: [] };

    return { extension, api: clientApiFor(extension, registerExtension(extension)) };
}

/* Defines `Card` as the extension's sidebar card and draws it. */
async function drawCard(api: ReturnType<typeof clientApiFor>, Card: ComponentType): Promise<Mounted> {
    api.defineSidebarCard({ id: 'card', title: 'Card', component: async () => ({ default: Card }) });

    const card = useContributions.getState().sidebarCards.find((each) => each.id === 'acme.probe/card');

    mounted = mount();
    await mounted.render(createElement(card?.component as ComponentType));

    return mounted;
}

/* Draws `count <what is stored>`, and stores 2 on a click. */
function drawCount(api: ReturnType<typeof clientApiFor>, scope: 'project' | 'machine' = 'machine'): Promise<Mounted> {
    return drawCard(api, function Count() {
        const [count, setCount] = api.useStorage('count', 0, scope);

        return <button onClick={() => setCount(2)}>count {count}</button>;
    });
}

afterEach(async () => {
    await mounted?.unmount();
    mounted = null;
    disconnect?.();
    disconnect = null;
    forgetExtension('acme.probe');
    removeDesktop();
    useHostDialog.getState().request?.answer(null);
    useProject.setState({ current: null });
    useWindow.getState().show({ kind: 'start' });
    useTheme.setState(useTheme.getInitialState(), true);
});

describe('the client API', () => {
    test('stops what onEvent listens to when the extension goes', async () => {
        const { api } = loaded();
        const heard: (string | null)[] = [];

        api.onEvent('view.opened', ({ view }) => heard.push(view?.id ?? null));
        useDocument.setState({ activeViewId: 'one' });
        forgetExtension('acme.probe');
        useDocument.setState({ activeViewId: 'two' });

        expect(heard).toEqual(['one']);
    });

    test('says a listener that throws or refuses in the dev terminal', async () => {
        const machine = new FakeMachine();
        const { extension, api } = loaded();
        const quiet = spyOn(console, 'error').mockImplementation(() => undefined);

        extension.dev = true;
        disconnect = connectFakeMachine(machine);
        useDocument.setState({ activeViewId: 'one' });
        api.onEvent('view.opened', () => {
            throw new Error('Threw');
        });
        api.onEvent('view.opened', async () => {
            throw new Error('Refused');
        });
        useDocument.setState({ activeViewId: 'two' });
        await Promise.resolve();
        quiet.mockRestore();

        expect(machine.requests('extension.log').map(({ text }) => text)).toEqual([
            '[client] error: onEvent view.opened: Threw',
            '[client] error: onEvent view.opened: Refused'
        ]);
    });

    test('answers outside-project for a path that leaves the project with backslashes', async () => {
        const { api } = loaded({ 'files.read': 'Reads notes' });

        useProject.setState({ current: PROJECT });

        expect(await api.files.readText('sub\\..\\..\\x')).toEqual({
            ok: false,
            error: { code: 'outside-project', message: 'sub\\..\\..\\x is outside the project folder' }
        });
    });

    test('sends no command to a chat of a machine that holds no call of an extension itself', async () => {
        const machine = new FakeMachine();
        const { api } = loaded({ 'chats.send': 'Reports' });

        machine.answer('chat.send', () => ({ turnId: 'turn-1', queued: false }) as never);
        machine.answersOnly(['chat.send']);
        disconnect = connectFakeMachine(machine);
        useProject.setState({ current: PROJECT });
        useDocument.setState({ views: [{ kind: 'chat', id: 'chat-1', name: 'Chat', node: {} }] });

        expect(await api.chats.send({ id: 'chat-1' }, '/clear')).toMatchObject({ ok: false, error: { code: 'refused' } });
        expect(await api.chats.send({ id: 'chat-of-another-project' }, 'Go on')).toMatchObject({ ok: false, error: { code: 'not-found' } });
        expect(await api.chats.send({ id: 'chat-1' }, 'Go on')).toEqual({ ok: true, value: { turn: { id: 'turn-1' }, queued: false } });
        expect(machine.requests('chat.send')).toMatchObject([{ text: 'Go on' }]);
    });

    test('reads a chat and a terminal through the machine that holds them to the project, also in a view of their own', async () => {
        const machine = new FakeMachine();
        const { api } = loaded({ 'chats.read': 'Reports', 'terminals.read': 'Reports' });

        machine.answer('extension.projectCall', ({ call }) => ({ value: call === 'chats.read' ? { text: 'Hi', seq: 4, whole: true } : '$ ls' }));
        disconnect = connectFakeMachine(machine);
        useProject.setState({ current: PROJECT });

        expect(await api.chats.read({ id: 'chat-1' }, { since: 2 })).toEqual({ ok: true, value: { text: 'Hi', seq: 4, whole: true } });
        expect(await api.terminals.read({ id: 'shell-1' })).toEqual({ ok: true, value: '$ ls' });
        expect(machine.requests('extension.projectCall')).toMatchObject([
            { projectId: 'project-a', call: 'chats.read', args: [{ id: 'chat-1' }, { since: 2 }] },
            { projectId: 'project-a', call: 'terminals.read', args: [{ id: 'shell-1' }] }
        ]);
        expect([machine.requests('extension.chatRead'), machine.requests('extension.contextRead')]).toEqual([[], []]);
    });

    test('reads on an older machine only a chat of the project in front, whatever else that machine runs', async () => {
        const machine = new FakeMachine();
        const { api } = loaded({ 'chats.read': 'Reports' });

        machine.answer('extension.chatRead', () => ({ text: 'Hi', seq: 1, whole: true }));
        machine.answersOnly(['extension.chatRead']);
        disconnect = connectFakeMachine(machine);
        useProject.setState({ current: PROJECT });
        useDocument.setState({ views: [{ kind: 'chat', id: 'chat-1', name: 'Chat', node: {} }] });

        expect(await api.chats.read({ id: 'chat-of-another-project' })).toMatchObject({ ok: false, error: { code: 'not-found' } });
        expect(machine.requests('extension.chatRead')).toEqual([]);
        expect(await api.chats.read({ id: 'chat-1' })).toEqual({ ok: true, value: { text: 'Hi', seq: 1, whole: true } });
    });

    test('names no connection a person turned off for agents, also on a machine that lists them all', async () => {
        const machine = new FakeMachine();
        const { api } = loaded({ 'database.read': 'Counts' });
        const connection = (id: string) => ({ id, name: id, config: { engine: 'sqlite' as const, path: `/work/a/${id}.db` }, shared: false });

        machine.answer('extension.projectCall', () => ({ value: [{ id: 'shop', name: 'shop' }] }));
        machine.answer('database.connections', () => ({ rev: 1, connections: [connection('shop'), connection('payroll')] }) as never);
        machine.answer('database.agentAccess', () => ({ access: { payroll: 'off' as const } }));
        disconnect = connectFakeMachine(machine);
        useProject.setState({ current: PROJECT });

        expect(await api.database.connections()).toEqual({ ok: true, value: [{ id: 'shop', name: 'shop' }] });
        expect(machine.requests('extension.projectCall')).toMatchObject([{ call: 'database.connections' }]);
        expect(machine.requests('database.connections')).toEqual([]);

        machine.answersOnly(['database.connections', 'database.agentAccess']);

        expect(await api.database.connections()).toEqual({ ok: true, value: [{ id: 'shop', name: 'shop' }] });
        expect(machine.requests('extension.projectCall')).toHaveLength(1);
    });

    test('removes the view a person read about, and none once it changed or the window went to another project', async () => {
        const { api } = loaded({ 'views.write': 'Tidies up' });
        const ids = (): string[] => useDocument.getState().views.map((view) => view.id);
        const start = (view: { id: string }) => {
            useProject.setState({ current: PROJECT });
            useDocument.setState({ views: [emptyCanvas('main', 'Main'), emptyCanvas('plan', 'Plan'), emptyCanvas('notes', 'Notes')], activeViewId: 'main' });

            return api.views.remove(view);
        };
        const say = (): void => useHostDialog.getState().request?.answer('');
        const asked = () => until(() => useHostDialog.getState().request !== null);
        const view = { id: 'plan' };
        const swapped = start(view);

        await asked();
        expect(useHostDialog.getState().request?.confirm).toBe('Remove');
        view.id = 'notes';
        say();

        expect(await swapped).toEqual({ ok: true, value: true });
        expect(ids()).toEqual(['main', 'notes']);

        const renamed = start({ id: 'plan' });

        await asked();
        useDocument.setState({ views: [emptyCanvas('main', 'Main'), emptyCanvas('plan', 'Budget'), emptyCanvas('notes', 'Notes')] });
        say();

        expect(await renamed).toMatchObject({ ok: false, error: { code: 'conflict' } });

        const moved = start({ id: 'plan' });

        await asked();
        useProject.setState({ current: { ...PROJECT, projectId: 'project-b' } });
        say();

        expect(await moved).toMatchObject({ ok: false, error: { code: 'unavailable' } });
        expect(ids()).toEqual(['main', 'plan', 'notes']);
    });

    test('removes no nodes from another canvas or in another project than the person was asked about', async () => {
        const { api } = loaded({ 'canvas.write': 'Tidies up' });
        const node = { id: 'one', kind: 'note', title: 'One', x: 0, y: 0, w: 200, h: 120 } as CanvasNode;
        const asking = async (meanwhile: () => void) => {
            useProject.setState({ current: PROJECT });
            focusedCanvas().setState({ viewId: 'view-1', nodes: { one: node }, selection: [] });

            const removing = api.canvas.remove([{ id: 'one' }]);

            await until(() => useHostDialog.getState().request !== null);
            meanwhile();
            useHostDialog.getState().request?.answer('');

            return removing;
        };

        expect(await asking(() => focusedCanvas().setState({ viewId: 'view-2' }))).toMatchObject({ ok: false, error: { code: 'conflict' } });
        expect(await asking(() => useProject.setState({ current: { ...PROJECT, projectId: 'project-b' } }))).toMatchObject({
            ok: false,
            error: { code: 'unavailable' }
        });
        expect(focusedCanvas().getState().nodes.one).toBeDefined();
    });

    test('sends a call the arguments it was made with, whatever the extension changes in them after', async () => {
        const machine = new FakeMachine();
        const { api } = loaded({ 'chats.send': 'Reports' });
        const value = { open: ['one'] };
        const chat = { id: 'chat-1' };

        disconnect = connectFakeMachine(machine);
        machine.answer('extension.projectCall', () => ({ value: { turn: { id: 'turn-1' }, queued: false } }));
        useProject.setState({ current: PROJECT });

        const stored = api.storage.machine.set('filter', value);
        const sent = api.chats.send(chat, 'Go on');

        value.open.push('two');
        chat.id = 'chat-2';
        await Promise.all([stored, sent]);

        expect(machine.requests('extension.storageSet')).toMatchObject([{ value: { open: ['one'] } }]);
        expect(machine.requests('extension.projectCall')).toMatchObject([{ args: [{ id: 'chat-1' }, 'Go on'] }]);
    });

    test('asks the person before a file goes to the trash, and only about one the machine lets go', async () => {
        const machine = new FakeMachine();
        const { api } = loaded({ 'files.write': 'Tidies up' });

        machine.answer('extension.fileCheck', ({ path }) => ({ kind: path === '/work/a/old.md' ? ('file' as const) : ('missing' as const) }));
        machine.answer('extension.projectCall', () => ({ value: true }));
        disconnect = connectFakeMachine(machine);
        useProject.setState({ current: PROJECT });

        expect(await api.files.remove('gone.md')).toMatchObject({ ok: false, error: { code: 'not-found' } });
        expect(useHostDialog.getState().request).toBeNull();

        const kept = api.files.remove('old.md');

        await until(() => useHostDialog.getState().request !== null);

        expect(useHostDialog.getState().request).toMatchObject({ title: 'Move old.md to trash?', confirm: 'Move to trash' });

        useHostDialog.getState().request?.answer(null);

        expect(await kept).toEqual({ ok: true, value: false });
        expect(machine.requests('extension.projectCall')).toEqual([]);

        const removed = api.files.remove('old.md');

        await until(() => useHostDialog.getState().request !== null);
        useHostDialog.getState().request?.answer('');

        expect(await removed).toEqual({ ok: true, value: true });
        expect(machine.requests('extension.projectCall')).toMatchObject([{ call: 'files.remove', args: ['old.md'] }]);
    });

    test('has the machine judge a read where it really leads, so a symlink in the project cannot lead out', async () => {
        const machine = new FakeMachine();
        const { api } = loaded({ 'files.read': 'Reads notes' });

        machine.answer('extension.fileRead', () => {
            throw new TransportError('outside-project', 'Outside');
        });
        machine.answer('fs.list', () => ({ path: '/work/a/src', entries: [], truncated: true }));
        disconnect = connectFakeMachine(machine);
        useProject.setState({ current: PROJECT });

        expect(await api.files.readText('link.md')).toMatchObject({ ok: false, error: { code: 'outside-project' } });
        // The machine cut the folder off, which an extension has to hear.
        expect(await api.files.list('src')).toEqual({ ok: true, value: { entries: [], truncated: true } });
        expect(machine.requests('extension.fileRead')).toEqual([{ id: 'acme.probe', projectId: PROJECT.projectId, path: 'link.md' }]);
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

        const { host } = await drawCard(api, Count);

        await until(() => host.textContent === 'unavailable 0');

        expect(await api.launches.list()).toMatchObject({ ok: false, error: { code: 'unavailable' } });
        expect(await api.agents.run('Hi')).toMatchObject({ ok: false, error: { code: 'unavailable' } });
        expect(await api.context.read({ nodes: [{ id: 'note-1' }] })).toMatchObject({ ok: false, error: { code: 'unavailable' } });
        expect(machine.sent.filter((request) => request.type.startsWith('extension.'))).toEqual([]);
    });

    test('answers no-canvas for a node with no canvas in front, and makes it once there is one', async () => {
        const { api } = loaded({ 'canvas.write': 'Writes notes' });

        useProject.setState({ current: PROJECT });

        expect(await api.canvas.createNote('Hello')).toMatchObject({ ok: false, error: { code: 'no-canvas' } });

        focusedCanvas().setState({ viewId: 'view-1' });

        const note = await api.canvas.createNote('Hello');

        expect(note.ok).toBe(true);
        expect(note.ok && focusedCanvas().getState().nodes[note.value.id]?.body).toBe('Hello');
    });

    test("hands on the machine's refusal under its code, says it in the dev terminal, and throws only for an argument of the wrong shape", async () => {
        const machine = new FakeMachine();
        const { extension, api } = loaded({ 'chats.send': 'Pokes a chat' });

        extension.dev = true;
        disconnect = connectFakeMachine(machine);
        useProject.setState({ current: PROJECT });
        machine.answer('extension.projectCall', ({ args }) => {
            throw new TransportError(args[1] === '' ? 'bad-request' : 'forbidden', 'No');
        });

        expect(await api.chats.send({ id: 'chat-1' }, 'Hello')).toEqual({ ok: false, error: { code: 'permission-denied', message: 'No' } });
        expect(machine.requests('extension.log').map(({ text }) => text)).toEqual(['[client] error: chats.send: permission-denied: No']);
        await expect(api.chats.send({ id: 'chat-1' }, '')).rejects.toThrow(TypeError);
    });

    test('never answers an empty list for database connections that could not be read', async () => {
        const machine = new FakeMachine();
        const { api } = loaded({ 'database.read': 'Counts rows' });
        const damaged = (): never => {
            throw new TransportError('internal', 'The file is damaged');
        };

        machine.answer('extension.projectCall', damaged);
        machine.answer('database.connections', damaged);
        machine.answer('database.agentAccess', () => ({ access: {} }));
        disconnect = connectFakeMachine(machine);
        useProject.setState({ current: PROJECT });

        expect(await api.database.connections()).toMatchObject({ ok: false, error: { message: 'The file is damaged' } });

        machine.answersOnly(['database.connections', 'database.agentAccess']);

        expect(await api.database.connections()).toMatchObject({ ok: false, error: { message: 'The file is damaged' } });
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

        for await (const piece of api.agents.stream('Hi', { signal: signal.signal })) {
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

    test('reads and writes text through the machine, which holds a write to the version a read named', async () => {
        const machine = new FakeMachine();
        const { api } = loaded({ 'files.read': 'Reads', 'files.write': 'Writes' });

        machine.answer('extension.fileRead', () => ({ text: 'Old', version: 'v1' }));
        machine.answer('extension.fileWrite', ({ version }) => {
            if (version === 'v0') {
                throw new TransportError('stale', 'That file changed on disk since it was read');
            }

            return { version: 'v2' };
        });
        disconnect = connectFakeMachine(machine);
        useProject.setState({ current: PROJECT });

        expect(await api.files.readText('notes.md', { version: true })).toEqual({ ok: true, value: { text: 'Old', version: 'v1' } });
        expect(await api.files.write('notes.md', 'New', { version: 'v1' })).toEqual({ ok: true, value: 'v2' });
        expect(await api.files.write('notes.md', 'New', { version: 'v0' })).toEqual({
            ok: false,
            error: { code: 'conflict', message: 'That file changed on disk since it was read' }
        });
        expect(machine.requests('extension.fileWrite')).toEqual([
            { id: 'acme.probe', projectId: PROJECT.projectId, path: 'notes.md', text: 'New', version: 'v1' },
            { id: 'acme.probe', projectId: PROJECT.projectId, path: 'notes.md', text: 'New', version: 'v0' }
        ]);
    });

    test('opens the diff the machine found for a file, and the conflict of one in a conflict', async () => {
        const machine = new FakeMachine();
        const { api } = loaded();

        machine.answer('extension.diffCheck', ({ path }) => ({ root: '/work/a/lib', path: path.slice(4), conflicted: path.endsWith('both.ts') }));
        disconnect = connectFakeMachine(machine);
        useProject.setState({ current: PROJECT });

        expect(await api.git.openDiff('lib/main.ts', { repository: 'lib', staged: true })).toEqual({ ok: true, value: undefined });
        expect(useFiles.getState().tabs.at(-1)).toMatchObject({
            path: '/work/a/lib/main.ts',
            view: { kind: 'diff', cwd: '/work/a/lib', scope: 'worktree', staged: true }
        });

        const tabs = useFiles.getState().tabs.length;

        expect(await api.git.openDiff('lib/both.ts', { repository: 'lib' })).toEqual({ ok: true, value: undefined });
        expect(conflictsDialog.store.getState().request).toEqual({ cwd: '/work/a/lib', path: 'both.ts' });
        expect(useFiles.getState().tabs).toHaveLength(tabs);
        conflictsDialog.set(null);

        machine.answersOnly(['fs.read']);

        expect(await api.git.openDiff('lib/main.ts')).toMatchObject({ ok: false, error: { code: 'unavailable' } });
    });

    test('answers each call of a frame under its own id with a Result, and one of another shape with what is wrong', async () => {
        const machine = new FakeMachine();
        const { api } = loaded();
        const answers = new Map<string, () => void>();

        machine.answer(
            'extension.call',
            ({ method, args }) =>
                new Promise((resolve, reject) =>
                    answers.set(method, () =>
                        method === 'fails' ? reject(new TransportError('conflict', 'It changed')) : resolve({ result: `${method} ${args.join()}` })
                    )
                )
        );
        disconnect = connectFakeMachine(machine);
        useProject.setState({ current: PROJECT });
        api.defineView({ id: 'report', title: 'Report', frame: 'views/report.html' });

        const view = useContributions.getState().extensionViews.find((each) => each.id === 'acme.probe/report')!;

        mounted = mount();
        await mounted.render(createElement(view.component, { params: undefined }));

        const posted: unknown[] = [];
        const frame = { postMessage: (message: unknown) => posted.push(message) };
        const ask = (data: unknown, source: unknown = frame): void => void window.dispatchEvent(new MessageEvent('message', { source: source as never, data }));

        Object.defineProperty(mounted.host.querySelector('iframe')!, 'contentWindow', { value: frame });
        ask({ ruimte: 1, id: 'a', method: 'slow', args: [1, 2] });
        ask({ ruimte: 1, id: 7, method: 'fails' });
        ask({ ruimte: 2, id: 'b', method: 'slow' });
        ask({ ruimte: 1, method: 'nobody' });
        ask({ ruimte: 1, id: 'c', method: 'elsewhere' }, window);
        await until(() => answers.size === 2);
        answers.get('fails')!();
        await until(() => posted.length === 2);
        answers.get('slow')!();
        await until(() => posted.length === 3);

        expect(posted).toEqual([
            { ruimte: 1, id: 'b', ok: false, error: { code: 'failed', message: 'A frame asks with ruimte: 1' } },
            { ruimte: 1, id: 7, ok: false, error: { code: 'conflict', message: 'It changed' } },
            { ruimte: 1, id: 'a', ok: true, value: 'slow 1,2' }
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
        // The options never name another extension or project.
        expect(() => api.files.find({ limit: 5, ...{ projectId: 'project-b' } })).toThrow('files.find has no option "projectId"');
        expect(machine.requests('extension.fileFind')).toEqual([{ id: 'acme.probe', projectId: PROJECT.projectId, extensions: ['ts'] }]);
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
        const stream = api.agents.stream('Hi', { signal: signal.signal })[Symbol.asyncIterator]();
        const next = stream.next();

        await until(() => first.requests('extension.agentStream').length === 1);

        const runId = first.requests('extension.agentStream')[0]?.runId ?? '';

        useEndpoints.getState().setActive(SECOND.id);
        first.emit('extension.agentChunk', { runId, text: 'From the first' });

        expect(await next).toEqual({ done: false, value: { ok: true, value: { text: 'From the first' } } });

        signal.abort();

        expect(first.requests('extension.agentStop')).toEqual([{ runId }]);
        expect(second.requests('extension.agentStop')).toEqual([]);
        await stream.return?.();
    });

    test('ends a watch on the machine that holds it once the window goes to another, where a path of the same name wakes nothing', async () => {
        const first = new FakeMachine();
        const second = new FakeMachine();
        const { api } = loaded({ 'files.read': 'Follows notes' });
        let heard = 0;

        disconnect = twoMachines(first, second);
        useProject.setState({ current: PROJECT });
        await api.files.watch('notes.md', () => {
            heard += 1;
        });
        first.emit('fs.changed', { root: '/work/a/notes.md', paths: ['/work/a/notes.md'] });
        expect(heard).toBe(1);

        useEndpoints.getState().setActive(SECOND.id);
        second.emit('fs.changed', { root: '/work/a/notes.md', paths: ['/work/a/notes.md'] });
        first.emit('fs.changed', { root: '/work/a/notes.md', paths: ['/work/a/notes.md'] });

        expect(heard).toBe(1);
        // The folder of the file, asked for once and bound to the project.
        expect(first.requests('fs.watch')).toEqual([{ path: '/work/a', within: '/work/a' }]);
        expect(first.requests('fs.unwatch')).toEqual([{ path: '/work/a' }]);
        expect(second.requests('fs.watch')).toEqual([]);
        expect(second.requests('fs.unwatch')).toEqual([]);
    });

    test('leaves no watch of a file behind once the person went to another project before it stood', async () => {
        const machine = new FakeMachine();
        const { api } = loaded({ 'files.read': 'Follows notes' });
        const placed = Promise.withResolvers<void>();
        let heard = 0;

        machine.answer('extension.fileCheck', async () => {
            await placed.promise;

            return { kind: 'file' as const };
        });
        disconnect = connectFakeMachine(machine);
        useProject.setState({ current: PROJECT });

        const watching = api.files.watch('notes.md', () => {
            heard += 1;
        });

        useProject.setState({ current: { ...PROJECT, projectId: 'project-b', folder: '/work/b' } });
        placed.resolve();

        expect(await watching).toMatchObject({ ok: false, error: { code: 'unavailable' } });
        machine.emit('fs.changed', { root: '/work/a', paths: ['/work/a/notes.md'] });
        expect(heard).toBe(0);
        expect(machine.requests('fs.watch')).toHaveLength(machine.requests('fs.unwatch').length);
    });

    test('stops a watch of a file once the person goes to another project', async () => {
        const machine = new FakeMachine();
        const { api } = loaded({ 'files.read': 'Follows notes' });
        let heard = 0;

        disconnect = connectFakeMachine(machine);
        useProject.setState({ current: PROJECT });
        await api.files.watch('notes.md', () => {
            heard += 1;
        });
        useProject.setState({ current: { ...PROJECT, projectId: 'project-b', folder: '/work/b' } });
        machine.emit('fs.changed', { root: '/work/a', paths: ['/work/a/notes.md'] });

        expect(heard).toBe(0);
        expect(machine.requests('fs.unwatch')).toEqual([{ path: '/work/a' }]);
    });

    test('lets a callback of a load that was taken down read, change and stream nothing', async () => {
        const machine = new FakeMachine();
        const { api } = loaded({ 'files.read': 'Reads', 'agents.run': 'Answers' });
        let answerRead = (): void => undefined;

        machine.answer('extension.fileRead', () => new Promise((resolve) => (answerRead = () => resolve({ text: 'Secret', version: '1' }))));
        machine.answer('extension.agentStream', () => new Promise(() => undefined));
        disconnect = connectFakeMachine(machine);
        useProject.setState({ current: PROJECT });

        const panel = api.definePanel({ id: 'side', title: 'Side', component: async () => ({ default: () => null }) });
        const read = api.files.readText('notes.md');
        const stream = api.agents.stream('Hi')[Symbol.asyncIterator]();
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
        const { api } = loaded({ 'files.read': 'Reads', 'files.write': 'Writes', 'canvas.write': 'Tidies up' });
        const node = { id: 'one', kind: 'note', title: 'One', x: 0, y: 0, w: 200, h: 120 } as CanvasNode;
        let answerRead = (): void => undefined;
        let runs = 0;

        machine.answer('extension.fileRead', () => new Promise((resolve) => (answerRead = () => resolve({ text: 'Old', version: '1' }))));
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

    test('asks a person in their own words before it removes nodes, and answers false when they keep them', async () => {
        const { api } = loaded({ 'canvas.write': 'Tidies up' });

        useProject.setState({ current: PROJECT });
        focusedCanvas().setState({ viewId: 'view-1', nodes: { one: { id: 'one', kind: 'note', title: 'One', x: 0, y: 0, w: 200, h: 120 } as CanvasNode } });

        const removing = api.canvas.remove([{ id: 'one' }, { id: 'elsewhere' }]);

        await until(() => useHostDialog.getState().request !== null);

        expect(useHostDialog.getState().request).toMatchObject({
            title: 'Remove 1 node?',
            body: 'The extension "Probe" asks to remove it.',
            confirm: 'Remove'
        });

        useHostDialog.getState().request?.answer(null);

        expect(await removing).toEqual({ ok: true, value: false });
    });

    test('answers limit for a node on a canvas that is full, and leaves the canvas as it was', async () => {
        const { api } = loaded({ 'canvas.write': 'Writes' });
        const nodes = Array.from(
            { length: 500 },
            (_, index) => ({ id: `note-${index}`, kind: 'note', title: 'Note', x: 0, y: 0, w: 200, h: 120 }) as CanvasNode
        );

        useProject.setState({ current: PROJECT });
        useDocument.setState({ views: [emptyCanvas('view-1', 'Plan')], activeViewId: 'view-1' });
        defaultCanvases.of('view-1');
        defaultCanvases.focus('view-1');
        focusedCanvas().setState({ viewId: 'view-1', nodes: Object.fromEntries(nodes.map((node) => [node.id, node])), order: nodes.map((node) => node.id) });

        expect(await api.canvas.createNote('One more')).toMatchObject({ ok: false, error: { code: 'limit' } });
        expect(await api.canvas.duplicate({ id: 'note-1' })).toMatchObject({ ok: false, error: { code: 'limit' } });
        expect(Object.keys(focusedCanvas().getState().nodes)).toHaveLength(500);
    });

    test('lines up nodes and changes a text on screen as one step each, which the person can undo', async () => {
        const { api } = loaded({ 'canvas.write': 'Writes' });
        const nodeAt = (id: string, x: number) => ({ id, kind: 'note', title: id, x, y: 0, w: 200, h: 120 }) as CanvasNode;
        const text = { id: 'text-1', x: 0, y: 400, text: 'Loose', size: 18 };

        useProject.setState({ current: PROJECT });
        useDocument.setState({ views: [emptyCanvas('view-1', 'Plan')], activeViewId: 'view-1' });
        defaultCanvases.of('view-1');
        defaultCanvases.focus('view-1');
        focusedCanvas().setState({
            viewId: 'view-1',
            nodes: { one: nodeAt('one', 0), two: nodeAt('two', 600) },
            order: ['one', 'two'],
            texts: { 'text-1': text },
            lines: {},
            edges: [],
            past: [],
            future: []
        });

        expect(await api.canvas.arrange([{ id: 'one' }, { id: 'two' }], 'column')).toEqual({ ok: true, value: undefined });
        expect(focusedCanvas().getState().nodes.two).toMatchObject({ x: 0, y: 160 });
        expect(await api.canvas.updateText({ id: 'text-1' }, { text: 'Later', x: 40, color: 'red' })).toEqual({ ok: true, value: undefined });
        expect(focusedCanvas().getState().texts['text-1']).toEqual({ ...text, text: 'Later', x: 40, color: 'red' });

        focusedCanvas().getState().undo();

        expect(focusedCanvas().getState().texts['text-1']).toEqual(text);
        expect(focusedCanvas().getState().nodes.two).toMatchObject({ x: 0, y: 160 });

        focusedCanvas().getState().undo();

        expect(focusedCanvas().getState().nodes.two).toMatchObject({ x: 600, y: 0 });
        expect(focusedCanvas().getState().past).toEqual([]);

        focusedCanvas().getState().toggleLock('move');

        expect(await api.canvas.arrange([{ id: 'one' }, { id: 'two' }], 'column')).toMatchObject({ ok: false, error: { code: 'refused' } });
        expect(await api.canvas.updateText({ id: 'text-1' }, { x: 40 })).toMatchObject({ ok: false, error: { code: 'refused' } });
        expect(await api.canvas.updateText({ id: 'text-1' }, { text: 'Words' })).toEqual({ ok: true, value: undefined });

        focusedCanvas().getState().toggleLock('move');
    });

    test('changes the place and the size of a node only while the person locked neither, and as a step they can undo', async () => {
        const { api } = loaded({ 'canvas.write': 'Writes' });
        const nodeAt = (id: string, kind: string, x: number, w: number) => ({ id, kind, title: id, x, y: 0, w, h: 200 }) as CanvasNode;
        const placeOf = (id: string) => {
            const { x, y, w, h } = focusedCanvas().getState().nodes[id]!;

            return { x, y, w, h };
        };
        const group = { ...nodeAt('group', 'group', 0, 400), members: ['one'] } as CanvasNode;

        useProject.setState({ current: PROJECT });
        useDocument.setState({ views: [emptyCanvas('view-1', 'Plan')], activeViewId: 'view-1' });
        defaultCanvases.of('view-1');
        defaultCanvases.focus('view-1');
        focusedCanvas().setState({
            viewId: 'view-1',
            nodes: { group, one: nodeAt('one', 'note', 40, 100), two: nodeAt('two', 'note', 600, 200) },
            order: ['group', 'one', 'two'],
            texts: {},
            lines: {},
            edges: [],
            past: [],
            future: []
        });

        const refused = { ok: false, error: { code: 'refused' } };
        const done = { ok: true as const, value: undefined };

        focusedCanvas().getState().toggleLock('move');

        expect(await api.canvas.update({ id: 'two' }, { title: 'Moved', x: 700 })).toMatchObject(refused);
        expect(focusedCanvas().getState().nodes.two!.title).toBe('two');
        expect(await api.canvas.update({ id: 'two' }, { width: 300 })).toEqual(done);
        expect(placeOf('two')).toEqual({ x: 600, y: 0, w: 300, h: 200 });

        focusedCanvas().getState().toggleLock('move');
        focusedCanvas().getState().toggleLock('resize');

        expect(await api.canvas.update({ id: 'two' }, { title: 'Grown', height: 300 })).toMatchObject(refused);
        expect(focusedCanvas().getState().nodes.two!.title).toBe('two');
        expect(await api.canvas.update({ id: 'two' }, { x: 700 })).toEqual(done);
        expect(placeOf('two')).toEqual({ x: 700, y: 0, w: 300, h: 200 });

        focusedCanvas().getState().toggleLock('resize');
        focusedCanvas().getState().undo();
        focusedCanvas().getState().undo();

        expect(placeOf('two')).toEqual({ x: 600, y: 0, w: 200, h: 200 });

        // As the machine moves a group, and as a person drags one.
        expect(await api.canvas.update({ id: 'group' }, { y: 1000 })).toEqual(done);
        expect(placeOf('one')).toEqual({ x: 40, y: 1000, w: 100, h: 200 });
    });

    test('makes everything one call changes one step to undo', async () => {
        const { api } = loaded({ 'canvas.write': 'Writes' });
        const raw = { kind: 'extension', id: 'own', extension: 'acme.probe', type: 'counter', title: 'Counter', data: { count: 1 } };
        const frame = { x: 0, y: 0, w: 280, h: 160 };
        const nodes = {
            note: { id: 'note', kind: 'note', title: 'Note', ...frame },
            own: { id: 'own', kind: 'unknown', title: 'Counter', ...frame, raw }
        } as unknown as Record<string, CanvasNode>;

        useProject.setState({ current: PROJECT });
        useDocument.setState({ views: [emptyCanvas('view-1', 'Plan')], activeViewId: 'view-1' });
        defaultCanvases.of('view-1');
        defaultCanvases.focus('view-1');

        const canvas = focusedCanvas();

        canvas.setState({ viewId: 'view-1', nodes, order: ['note', 'own'], texts: {}, lines: {}, edges: [], past: [], future: [] });

        expect(await api.canvas.update({ id: 'note' }, { title: 'Moved', x: 400, width: 320, color: 'red' })).toMatchObject({ ok: true });
        expect(canvas.getState().nodes.note).toMatchObject({ title: 'Moved', x: 400, w: 320 });
        canvas.getState().undo();
        expect(canvas.getState().nodes).toEqual(nodes);
        expect(canvas.getState().past).toEqual([]);
        canvas.getState().redo();
        expect(canvas.getState().nodes.note).toMatchObject({ title: 'Moved', x: 400, w: 320 });
        canvas.getState().undo();

        expect(await api.canvas.update({ id: 'own' }, { title: 'Tally', data: { count: 2 }, y: 40, height: 200 })).toMatchObject({ ok: true });
        expect(canvas.getState().nodes.own).toMatchObject({ title: 'Tally', y: 40, h: 200, raw: { data: { count: 2 } } });
        canvas.getState().undo();
        expect(canvas.getState().nodes).toEqual(nodes);

        // A title alone is a step too, so what a person undoes after it is the call and not their own last change.
        expect(await api.canvas.update({ id: 'note' }, { title: 'Renamed' })).toMatchObject({ ok: true });
        canvas.getState().undo();
        expect(canvas.getState().nodes).toEqual(nodes);

        expect(await api.canvas.createNote('Hello', { title: 'New', color: 'red' })).toMatchObject({ ok: true });
        canvas.getState().undo();
        expect(canvas.getState().nodes).toEqual(nodes);
        expect(canvas.getState().past).toEqual([]);
    });

    test('saves what the window holds before the machine writes a canvas that is not on screen', async () => {
        const { api } = loaded({ 'canvas.write': 'Writes' });
        const machine = new FakeMachine();
        const order: string[] = [];
        const save = { fails: false };

        machine.answer('extension.projectCall', ({ call }) => {
            order.push(call);

            return { value: { id: 'made' } };
        });
        disconnect = connectFakeMachine(machine);
        useWindow.getState().show({
            kind: 'workspace',
            workspace: {
                connection: {
                    endpointId: currentEndpointId(),
                    transport: machine,
                    projects: {
                        flush: async () => {
                            if (save.fails) {
                                throw new Error('No room on the disk');
                            }

                            order.push('saved');
                        },
                        wholeSaveBlock: () => null
                    },
                    drawings: { flush: async () => undefined },
                    diagrams: { flush: async () => undefined }
                } as unknown as Connection
            }
        });
        useProject.setState({ current: PROJECT });

        const far = { ...emptyCanvas('view-2', 'Far'), nodes: [{ id: 'far-1', kind: 'note' as const, title: 'Far', x: 0, y: 0, w: 200, h: 120 }] };

        useDocument.setState({ views: [emptyCanvas('view-1', 'Plan'), far], activeViewId: 'view-1' });

        const view = { id: 'view-2' };
        const node = { id: 'far-1' };
        const calls = {
            'canvas.createNote': () => api.canvas.createNote('Hi', { view }),
            'canvas.createBrowser': () => api.canvas.createBrowser('https://ruimte.app', { view }),
            'canvas.update': () => api.canvas.update(node, { title: 'New' }),
            'canvas.writeNote': () => api.canvas.writeNote(node, 'Hi'),
            'canvas.link': () => api.canvas.link(node, node),
            'canvas.unlink': () => api.canvas.unlink(node, node),
            'canvas.arrange': () => api.canvas.arrange([node], 'row'),
            'canvas.group': () => api.canvas.group([node])
        };

        for (const [call, run] of Object.entries(calls)) {
            order.length = 0;

            expect({ call, answer: await run() }).toMatchObject({ call, answer: { ok: true } });
            expect(order).toEqual(['saved', call]);
        }

        save.fails = true;
        order.length = 0;

        expect(await api.canvas.createNote('Hi', { view })).toMatchObject({ ok: false, error: { code: 'unavailable' } });
        expect(order).toEqual([]);
    });

    test('leaves a move that would change who sees the nodes to the person, and does not say which canvas is shared', async () => {
        const { api } = loaded({ 'canvas.write': 'Writes' });
        const node = { id: 'one', kind: 'note', title: 'One', x: 0, y: 0, w: 200, h: 120 } as CanvasNode;

        useProject.setState({ current: PROJECT });
        useDocument.setState({ views: [emptyCanvas('view-1', 'Plan'), emptyCanvas('view-2', 'Next')], activeViewId: 'view-1', shared: ['view-2'] });
        defaultCanvases.of('view-1');
        defaultCanvases.focus('view-1');
        focusedCanvas().setState({ viewId: 'view-1', nodes: { one: node }, order: ['one'], edges: [] });

        const moved = await api.canvas.moveToView([{ id: 'one' }], { id: 'view-2' });

        expect(moved).toEqual({ ok: false, error: { code: 'refused', message: 'Only a person moves these between those two canvases' } });
        expect(focusedCanvas().getState().nodes.one).toBeDefined();
    });

    test('writes a diagram on screen where the person can undo it, and over nothing they changed since the read', async () => {
        const { api } = loaded({ 'canvas.write': 'Writes' });
        const machine = new FakeMachine();
        const flow = { rev: 3, title: 'Flow', direction: 'right' as const, nodes: [{ id: 'a', label: 'A' }], groups: [], edges: [] };
        const diagram = defaultDiagrams.of('flow');
        let saves = 0;

        // As the diagram client saves what is on screen, which moves its rev along.
        const flush = async (): Promise<void> => {
            if (diagram.getState().content.nodes.length > 0) {
                saves += 1;
                diagram.setState({ rev: 3 + saves, dirty: false });
            }
        };

        disconnect = connectFakeMachine(machine);
        useWindow.getState().show({
            kind: 'workspace',
            workspace: {
                connection: {
                    endpointId: currentEndpointId(),
                    transport: machine,
                    projects: { flush: async () => undefined, wholeSaveBlock: () => null },
                    drawings: { flush: async () => undefined },
                    diagrams: { flush }
                } as unknown as Connection
            }
        });
        useProject.setState({ current: PROJECT });
        diagram.getState().load('flow', { ...EMPTY_DIAGRAM, rev: 3 }, null);

        expect(await api.diagrams.write({ id: 'flow' }, flow)).toEqual({ ok: true, value: { rev: 4 } });
        expect(diagram.getState().content.nodes).toEqual(flow.nodes);
        expect(machine.requests('extension.projectCall')).toEqual([]);

        diagram.getState().undo();

        expect(diagram.getState().content.nodes).toEqual([]);
        expect(await api.diagrams.write({ id: 'flow' }, flow)).toMatchObject({ ok: false, error: { code: 'conflict' } });
        expect(diagram.getState().content.nodes).toEqual([]);

        defaultDiagrams.release('flow');
        useWindow.getState().show({ kind: 'start' });
    });

    test('answers not-found for nodes that are not on the canvas in front, asks nothing and leaves the selection', async () => {
        const { api } = loaded({ 'canvas.write': 'Tidies up' });

        useProject.setState({ current: PROJECT });
        focusedCanvas().setState({
            viewId: 'view-1',
            nodes: { one: { id: 'one', kind: 'note', title: 'One', x: 0, y: 0, w: 320, h: 200 } as CanvasNode },
            selection: ['one']
        });

        expect(await api.canvas.remove([{ id: 'elsewhere' }])).toMatchObject({ ok: false, error: { code: 'not-found' } });
        expect(useHostDialog.getState().request).toBeNull();
        expect(focusedCanvas().getState().selection).toEqual(['one']);
    });

    test('says when it drew no line, and is content with one that is there already', async () => {
        const { api } = loaded({ 'canvas.write': 'Links' });

        useProject.setState({ current: PROJECT });

        const at = (id: string, collapsed?: boolean) => ({ id, kind: 'note', title: id, x: 0, y: 0, w: 320, h: 200, collapsed }) as CanvasNode;

        const canvas = defaultCanvases.of('view-link');

        canvas.setState({ viewId: 'view-link', nodes: { one: at('one'), two: at('two'), folded: at('folded', true) }, edges: [] });

        try {
            expect(await api.canvas.link({ id: 'one' }, { id: 'gone' })).toMatchObject({ ok: false, error: { code: 'not-found' } });
            expect(await api.canvas.link({ id: 'one' }, { id: 'folded' })).toMatchObject({ ok: false, error: { code: 'refused' } });
            expect(await api.canvas.link({ id: 'one' }, { id: 'two' })).toMatchObject({ ok: true });
            expect(await api.canvas.link({ id: 'one' }, { id: 'two' })).toMatchObject({ ok: true });
            expect(canvas.getState().edges).toHaveLength(1);
        } finally {
            defaultCanvases.release('view-link');
        }
    });

    test('answers the item a person picked when two share a label, and starts the next question at its first item', async () => {
        const { api } = loaded();
        const choose = async (row: number): Promise<void> => {
            await clickOn(document.querySelector('[role="combobox"]'));
            await until(() => document.querySelectorAll('[role="option"]').length === 2);
            await clickOn(document.querySelectorAll('[role="option"]')[row] ?? null);
        };
        const ok = async (): Promise<void> => clickOn([...document.querySelectorAll('button')].find((button) => button.textContent === 'OK') ?? null);
        const files = [{ path: 'a/index.ts' }, { path: 'b/index.ts' }];

        mounted = mount();
        await mounted.render(<HostDialogs />);

        const file = api.host.pick({ title: 'Which file?', items: files, label: () => 'index.ts' });

        await until(() => document.querySelector('[role="combobox"]') !== null);
        await choose(1);
        await ok();

        expect(await file).toBe(files[1] as { path: string });

        const next = api.host.pick({ title: 'Which one now?', items: files, label: () => 'index.ts' });

        await until(() => document.body.textContent?.includes('Which one now?') ?? false);
        await ok();

        expect(await next).toBe(files[0] as { path: string });
    });

    test('holds nothing of a listener the extension stopped itself', () => {
        const { extension, api } = loaded();
        const stops = [api.onEvent('view.changed', () => undefined), api.storage.computer.watch('count', () => undefined)];

        expect(extension.disposers).toHaveLength(2);

        stops.forEach((stop) => stop());

        expect(extension.disposers).toHaveLength(0);
    });

    test('clears a key on this computer that is set to undefined, and reads text that is no JSON as nothing', async () => {
        const { api } = loaded();

        function Choice() {
            const [choice, setChoice] = api.useStorage<string | undefined>('choice', undefined, 'computer');

            return <button onClick={() => setChoice(choice === undefined ? 'kept' : undefined)}>{choice ?? 'none'}</button>;
        }

        localStorage.setItem('ruimte.extension.acme.probe.choice', 'undefined');
        api.defineSidebarCard({ id: 'choice', title: 'Choice', component: async () => ({ default: Choice }) });

        const card = useContributions.getState().sidebarCards.find((each) => each.id === 'acme.probe/choice');

        mounted = mount();
        await mounted.render(createElement(card?.component as ComponentType));
        await until(() => mounted?.host.textContent === 'none');
        await clickOn(mounted.host.querySelector('button'));

        expect(mounted.host.textContent).toBe('kept');

        await clickOn(mounted.host.querySelector('button'));

        expect(mounted.host.textContent).toBe('none');
        expect(localStorage.getItem('ruimte.extension.acme.probe.choice')).toBeNull();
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

        useProject.setState({ current: PROJECT });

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
            expect(nodeInfoOf('one')).toMatchObject({ group: { id: 'inner' }, linkedTo: [{ id: 'two' }] });
            expect(nodeInfoOf('two')).toMatchObject({ group: { id: 'outer' }, linkedTo: [{ id: 'one' }] });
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

        const { host } = await drawCount(api, 'project');

        await until(() => host.textContent === 'count 5');
        await act(async () => useProject.setState({ current: { ...PROJECT, projectId: 'project-b' } }));
        await until(() => machine.requests('extension.storageGet').length === 2);
        await act(async () => undefined);

        expect(host.textContent).toBe('count 0');
    });

    test("reads a machine's storage again once the connection opens, after a first read that failed", async () => {
        const machine = new FakeMachine();
        const { api } = loaded();

        machine.answer('extension.storageGet', () => ({ value: 7 }));
        disconnect = connectFakeMachine(machine);
        machine.drop();

        const { host } = await drawCount(api);

        expect(host.textContent).toBe('count 0');

        await act(async () => machine.reopen());
        await until(() => host.textContent === 'count 7');
    });

    test("shows what another client or server/ wrote to a machine's storage, and writes over it no older value", async () => {
        const machine = new FakeMachine();
        const { api } = loaded();

        machine.answer('extension.storageGet', () => ({ value: 1 }));
        disconnect = connectFakeMachine(machine);

        const { host } = await drawCount(api);

        await until(() => host.textContent === 'count 1');
        await act(async () => machine.emit('extension.storageChanged', { id: 'acme.probe', key: 'count', value: 5 }));

        expect(host.textContent).toBe('count 5');

        await act(async () => machine.emit('extension.storageChanged', { id: 'acme.probe', key: 'count' }));

        expect(host.textContent).toBe('count 0');

        await act(async () => machine.emit('extension.storageChanged', { id: 'acme.other', key: 'count', value: 9 }));

        expect(host.textContent).toBe('count 0');
    });

    test("keeps what was typed while the machine tells of an earlier write, and shows another client's write once its own are answered", async () => {
        const machine = new FakeMachine();
        const { api } = loaded();
        const replies: (() => void)[] = [];
        const tell = (value: string) => act(async () => machine.emit('extension.storageChanged', { id: 'acme.probe', key: 'text', value }));
        const reply = () => act(async () => replies.shift()?.());

        machine.answer('extension.storageGet', () => ({}));
        machine.answer('extension.storageSet', () => new Promise((resolve) => replies.push(() => resolve({}))));
        disconnect = connectFakeMachine(machine);

        function Field() {
            const [text, setText] = api.useStorage('text', '', 'machine');

            return <button onClick={() => setText(`${text}x`)}>text {text}</button>;
        }

        const { host } = await drawCard(api, Field);

        await until(() => host.textContent === 'text ');
        await clickOn(host.querySelector('button'));
        await clickOn(host.querySelector('button'));
        await tell('x');

        expect(host.textContent).toBe('text xx');

        await reply();
        await clickOn(host.querySelector('button'));

        expect(machine.requests('extension.storageSet').map(({ value }) => value)).toEqual(['x', 'xx', 'xxx']);

        await tell('xx');
        await reply();
        await tell('xxx');
        await tell('from elsewhere');

        expect(host.textContent).toBe('text xxx');

        await reply();

        expect(host.textContent).toBe('text from elsewhere');
    });

    test('keeps what the person typed last while the machine still tells of what they typed before, and takes its last value after', async () => {
        const machine = new FakeMachine();
        const { api } = loaded();
        const open: (() => void)[] = [];

        machine.answer('extension.storageGet', () => ({ value: '' }));
        machine.answer(
            'extension.storageSet',
            () =>
                new Promise((resolve) => {
                    open.push(() => resolve({}));
                })
        );
        disconnect = connectFakeMachine(machine);

        const setters: ((text: string) => void)[] = [];
        const type = (text: string): void => setters.at(-1)?.(text);

        function Field() {
            const [text, setText] = api.useStorage('text', '', 'machine');

            setters.push(setText);

            return <p>text {text}</p>;
        }

        api.defineSidebarCard({ id: 'text', title: 'Text', component: async () => ({ default: Field }) });

        const card = useContributions.getState().sidebarCards.find((each) => each.id === 'acme.probe/text');
        const echo = (value: string): Promise<void> => act(async () => machine.emit('extension.storageChanged', { id: 'acme.probe', key: 'text', value }));

        mounted = mount();
        await mounted.render(createElement(card?.component as ComponentType));
        await until(() => machine.requests('extension.storageGet').length === 1);
        await act(async () => type('a'));
        await act(async () => type('ab'));
        await echo('a');

        expect(mounted.host.textContent).toBe('text ab');

        await act(async () => open[0]?.());
        await echo('ab');
        // Another window, after both.
        await echo('theirs');

        expect(mounted.host.textContent).toBe('text ab');

        await act(async () => open[1]?.());

        expect(mounted.host.textContent).toBe('text theirs');
    });

    test('hears how a command ended that is over at once, after `open` told it which terminal that is', async () => {
        const machine = new FakeMachine();
        const { api } = loaded({ 'terminals.control': 'Runs your tests' });
        const heard: unknown[] = [];
        let tests: { id: string } | undefined;

        machine.answer('extension.watch', () => ({}));
        machine.answer('extension.terminalOpen', ({ id, projectId }) => {
            // As the machine holds an end until the answer went out.
            setImmediate(() =>
                machine.emit('extension.projectEvent', { id, projectId, name: 'terminal.exited', payload: { terminal: { id: 'tests' }, exitCode: 3 } })
            );

            return { nodeId: 'tests' };
        });
        disconnect = connectFakeMachine(machine);
        useWindow.getState().show({
            kind: 'workspace',
            workspace: {
                connection: {
                    endpointId: currentEndpointId(),
                    transport: machine,
                    projects: { flush: async () => undefined, wholeSaveBlock: () => null },
                    drawings: { flush: async () => undefined },
                    diagrams: { flush: async () => undefined }
                } as unknown as Connection
            }
        });
        useProject.setState({ current: PROJECT });

        const stop = api.onEvent('terminal.exited', ({ terminal, exitCode }) => void heard.push({ knew: tests?.id === terminal.id, exitCode }));

        try {
            tests = api.unwrap(await api.terminals.open({ command: 'true' }));
            await until(() => heard.length > 0);

            expect(heard).toEqual([{ knew: true, exitCode: 3 }]);
        } finally {
            stop();
        }
    });

    test("sends the writes of a machine's key in the order they were asked, and shows the last at once", async () => {
        const machine = new FakeMachine();
        const { api } = loaded();
        const reads: (() => void)[] = [];
        const setters: ((next: number | ((last: number) => number)) => void)[] = [];
        const set = (next: number | ((last: number) => number)): void => setters.at(-1)?.(next);

        machine.answer('extension.storageGet', () => new Promise((resolve) => void reads.push(() => resolve({ value: 5 }))));
        machine.answer('extension.storageSet', () => ({}));
        disconnect = connectFakeMachine(machine);

        function Count() {
            const [count, setCount] = api.useStorage('count', 0, 'machine');

            setters.push(setCount);

            return <p>count {count}</p>;
        }

        api.defineSidebarCard({ id: 'count', title: 'Count', component: async () => ({ default: Count }) });

        const card = useContributions.getState().sidebarCards.find((each) => each.id === 'acme.probe/count');
        const written = (): unknown[] => machine.requests('extension.storageSet').map(({ value }) => value);

        mounted = mount();
        await mounted.render(createElement(card?.component as ComponentType));
        await act(async () => {
            set((last) => last + 1);
            set(0);
        });

        expect(mounted.host.textContent).toBe('count 0');

        await act(async () => set((last) => last + 2));

        expect(mounted.host.textContent).toBe('count 2');

        await until(() => reads.length === 2);
        await act(async () => {
            for (const answer of reads) {
                answer();
            }
        });
        await until(() => written().length === 3);

        expect(written()).toEqual([6, 0, 2]);
        expect(mounted.host.textContent).toBe('count 2');
    });

    test('goes back to what the machine holds when it refuses a write, and says so', async () => {
        const machine = new FakeMachine();
        const { api } = loaded();

        machine.answer('extension.storageGet', () => ({ value: 1 }));
        machine.answer('extension.storageSet', () => {
            throw new TransportError('internal', 'The disk is full');
        });
        disconnect = connectFakeMachine(machine);

        const { host } = await drawCount(api);

        await until(() => host.textContent === 'count 1');
        await clickOn(host.querySelector('button'));
        await until(() => host.textContent === 'count 1');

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

        await drawCount(api);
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

/* The shell's save stream as a page sees it: what was written, piece by piece, and how it ended. */
function fakeSaveStream(answer: string | null = '/Users/someone/Desktop/report.pdf') {
    const stream = {
        begun: [] as { name: string; mime: string }[],
        pieces: [] as Uint8Array[],
        ended: false,
        aborted: false,
        failAt: null as number | null,
        // Runs as a piece lands, before the write answers.
        onWrite: (): void => undefined,
        bridge: {
            begin: async (name: string, mime: string) => {
                stream.begun.push({ name, mime });

                return answer;
            },
            write: async (_id: string, bytes: Uint8Array) => {
                if (stream.failAt === stream.pieces.length) {
                    throw new Error('The disk is full');
                }

                stream.pieces.push(bytes);
                stream.onWrite();
            },
            end: async () => {
                stream.ended = true;

                return answer ?? '';
            },
            abort: async () => {
                stream.aborted = true;
            }
        }
    };

    return stream;
}

describe('the toast of busy work', () => {
    const FILE = { name: 'report.pdf', bytes: new Uint8Array([1]), mime: 'application/pdf' };
    const shown = () => useToasts.getState().toasts.map(({ kind, title, action }) => ({ kind, title, action: action?.label ?? null }));
    const settled = (): Promise<void> => new Promise((resolve) => queueMicrotask(resolve));

    beforeEach(() => {
        useToasts.setState({ toasts: [] });
    });

    /* A save whose shell shows the file, and what it was asked to show. */
    function savingShell(platform: string, found = true): { asked: string[] } {
        const asked: string[] = [];

        installDesktop({
            platform,
            saveFileStream: {
                ...fakeSaveStream().bridge,
                reveal: async (path) => {
                    asked.push(path);

                    return found;
                }
            }
        });

        return { asked };
    }

    async function saveAnnounced(api: ReturnType<typeof clientApiFor>): Promise<void> {
        await api.host.busy({ title: 'Exporting…', toast: true }, async (_signal, toast) => {
            expect(shown()).toEqual([{ kind: 'progress', title: 'Exporting…', action: null }]);
            await api.host.saveFile({ ...FILE, announce: toast });
        });
    }

    test.each([
        ['darwin', 'Show in Finder'],
        ['win32', 'Show in Explorer'],
        ['linux', 'Show in Files']
    ])('ends as one toast that shows the saved file, on %s', async (platform, label) => {
        const { asked } = savingShell(platform);
        const { api } = loaded();

        await saveAnnounced(api);

        expect(shown()).toEqual([{ kind: 'success', title: 'Saved report.pdf', action: label }]);

        useToasts.getState().toasts[0]?.action?.run();
        useToasts.getState().toasts[0]?.action?.run();

        expect(asked).toEqual(['/Users/someone/Desktop/report.pdf', '/Users/someone/Desktop/report.pdf']);
    });

    test('says so when the file is gone by the time the person asks for it', async () => {
        savingShell('darwin', false);
        const { api } = loaded();

        await saveAnnounced(api);
        useToasts.getState().toasts[0]?.action?.run();
        await until(() => shown().length === 2);

        expect(shown()[1]).toEqual({ kind: 'error', title: 'Could not show the file', action: null });
    });

    test('has no button on a shell from before it could show one', async () => {
        const { api } = loaded();

        installDesktop({ saveFileStream: fakeSaveStream().bridge });
        await saveAnnounced(api);

        expect(shown()).toEqual([{ kind: 'success', title: 'Saved report.pdf', action: null }]);
    });

    test('says how it ended also when the person closed the progress', async () => {
        const { api } = loaded();

        await api.host.busy({ title: 'Exporting…', toast: true }, (_signal, toast) => {
            useToasts.getState().dismiss(useToasts.getState().toasts[0]!.id);
            expect(shown()).toEqual([]);
            toast?.fail('The export failed');
        });

        expect(shown()).toEqual([{ kind: 'error', title: 'The export failed', action: null }]);
    });

    test('brings back no outcome the person closed when the work ends', async () => {
        const { api } = loaded();

        await api.host.busy({ title: 'Exporting…', toast: true }, (_signal, toast) => {
            toast?.done('Exported');
            useToasts.getState().dismiss(useToasts.getState().toasts[0]!.id);
        });

        expect(shown()).toEqual([]);
    });

    test('goes with an extension that is turned off meanwhile, which then says nothing more', async () => {
        const { api } = loaded();
        const work = Promise.withResolvers<void>();

        const busy = api.host.busy({ title: 'Exporting…', toast: true }, async (_signal, toast) => {
            await work.promise;
            toast?.done('Exported');
        });
        await settled();
        expect(shown()).toHaveLength(1);

        forgetExtension('acme.probe');
        expect(shown()).toEqual([]);

        work.resolve();
        await busy;
        expect(shown()).toEqual([]);
    });

    test('says nothing of a save whose extension went while the shell gave the file its name', async () => {
        const { api } = loaded();
        const stream = fakeSaveStream();

        installDesktop({
            saveFileStream: {
                ...stream.bridge,
                end: async () => {
                    forgetExtension('acme.probe');

                    return stream.bridge.end();
                }
            }
        });

        await saveAnnounced(api);

        expect(stream.ended).toBe(true);
        expect(stream.aborted).toBe(false);
        expect(shown()).toEqual([]);
    });

    test('keeps a save that was announced, with its button, after the extension went', async () => {
        const { asked } = savingShell('darwin');
        const { api } = loaded();

        await saveAnnounced(api);
        forgetExtension('acme.probe');

        expect(shown()).toEqual([{ kind: 'success', title: 'Saved report.pdf', action: 'Show in Finder' }]);

        useToasts.getState().toasts[0]?.action?.run();
        expect(asked).toEqual(['/Users/someone/Desktop/report.pdf']);
    });

    test('throws for a toast that another load was given, before any dialog', async () => {
        const stream = fakeSaveStream();
        const { api: earlier } = loaded();
        let toast: Parameters<typeof earlier.host.saveFile>[0]['announce'];

        installDesktop({ saveFileStream: stream.bridge });
        await earlier.host.busy({ title: 'Exporting…', toast: true }, (_signal, given) => {
            toast = given;
        });
        expect(toast).toBeDefined();

        const { api } = loaded();

        expect(() => api.host.saveFile({ ...FILE, announce: toast })).toThrow(TypeError);
        expect(stream.begun).toEqual([]);
    });
});

describe('saving and picking a file on this computer', () => {
    const MIB = 1024 * 1024;

    test('saves every byte where the person pointed the dialog, in pieces the shell takes, and answers the path', async () => {
        const stream = fakeSaveStream();
        const { api } = loaded();
        const bytes = new Uint8Array(2 * MIB + 5).map((_, index) => index % 251);

        installDesktop({ saveFileStream: stream.bridge });

        expect(await api.host.saveFile({ name: 'report.pdf', bytes, mime: 'application/pdf' })).toEqual({
            ok: true,
            value: '/Users/someone/Desktop/report.pdf'
        });
        expect(stream.begun).toEqual([{ name: 'report.pdf', mime: 'application/pdf' }]);
        expect(stream.pieces.map((piece) => piece.length)).toEqual([MIB, MIB, 5]);
        expect(stream.pieces.every((piece) => piece.byteOffset === 0 && piece.buffer.byteLength === piece.length)).toBe(true);
        expect(new Uint8Array(Buffer.concat(stream.pieces))).toEqual(bytes);
        expect(stream.ended).toBe(true);
        expect(stream.aborted).toBe(false);
    });

    test('saves what the extension handed it, also when it changes its array during the save', async () => {
        const stream = fakeSaveStream();
        const { api } = loaded();
        const bytes = new Uint8Array(MIB + 1).fill(7);

        stream.onWrite = () => bytes.fill(9);
        installDesktop({ saveFileStream: stream.bridge });

        expect(await api.host.saveFile({ name: 'a.bin', bytes, mime: 'application/octet-stream' })).toMatchObject({ ok: true });
        expect(Buffer.concat(stream.pieces).every((byte) => byte === 7)).toBe(true);
    });

    test('saves an empty file as one that is there with nothing in it', async () => {
        const stream = fakeSaveStream();
        const { api } = loaded();

        installDesktop({ saveFileStream: stream.bridge });

        expect(await api.host.saveFile({ name: 'empty.txt', bytes: new Uint8Array(), mime: 'text/plain' })).toMatchObject({ ok: true });
        expect(stream.pieces).toEqual([]);
        expect(stream.ended).toBe(true);
    });

    test('answers null and writes nothing when the person cancels the dialog', async () => {
        const stream = fakeSaveStream(null);
        const { api } = loaded();

        installDesktop({ saveFileStream: stream.bridge });

        expect(await api.host.saveFile({ name: 'report.pdf', bytes: new Uint8Array([1]), mime: 'application/pdf' })).toEqual({ ok: true, value: null });
        expect(stream.pieces).toEqual([]);
        expect(stream.ended).toBe(false);
    });

    test('breaks off before the file takes its name when a piece fails, and answers the failure', async () => {
        const stream = fakeSaveStream();
        const { api } = loaded();

        stream.failAt = 1;
        installDesktop({ saveFileStream: stream.bridge });

        expect(await api.host.saveFile({ name: 'report.pdf', bytes: new Uint8Array(3 * MIB), mime: 'application/pdf' })).toEqual({
            ok: false,
            error: { code: 'failed', message: 'The disk is full' }
        });
        expect(stream.aborted).toBe(true);
        expect(stream.ended).toBe(false);
    });

    test('breaks off a save whose extension went meanwhile, and answers it nothing', async () => {
        const stream = fakeSaveStream();
        const { api } = loaded();

        stream.onWrite = () => forgetExtension('acme.probe');
        installDesktop({ saveFileStream: stream.bridge });

        expect(await api.host.saveFile({ name: 'report.pdf', bytes: new Uint8Array(2 * MIB), mime: 'application/pdf' })).toMatchObject({
            ok: false,
            error: { code: 'unavailable' }
        });
        expect(stream.pieces).toHaveLength(1);
        expect(stream.aborted).toBe(true);
        expect(stream.ended).toBe(false);
    });

    test('answers limit past 32 MiB, before any dialog', async () => {
        const stream = fakeSaveStream();
        const { api } = loaded();

        installDesktop({ saveFileStream: stream.bridge });

        expect(await api.host.saveFile({ name: 'huge.bin', bytes: new Uint8Array(32 * MIB + 1), mime: 'application/octet-stream' })).toEqual({
            ok: false,
            error: { code: 'limit', message: 'huge.bin is larger than 32 MiB' }
        });
        expect(stream.begun).toEqual([]);
    });

    test('throws for a name that is a path, and for bytes that are no Uint8Array', () => {
        const { api } = loaded();

        installDesktop({ saveFileStream: fakeSaveStream().bridge });

        expect(() => api.host.saveFile({ name: '../report.pdf', bytes: new Uint8Array(), mime: 'application/pdf' })).toThrow(TypeError);
        expect(() => api.host.saveFile({ name: 'report.pdf', bytes: [1] as unknown as Uint8Array, mime: 'application/pdf' })).toThrow(TypeError);
        expect(() => api.host.pickFile({ extensions: ['.md'] })).toThrow(TypeError);
    });

    test('answers unavailable in a browser and on a shell from before the dialogs, with no download and no file input', async () => {
        const { api } = loaded();
        const file = { name: 'report.pdf', bytes: new Uint8Array([1]), mime: 'application/pdf' };

        expect(await api.host.saveFile(file)).toEqual({ ok: false, error: { code: 'unavailable', message: 'Saving a file needs the desktop app' } });
        expect(await api.host.pickFile()).toEqual({ ok: false, error: { code: 'unavailable', message: 'Picking a file needs the desktop app' } });

        installDesktop();

        expect(await api.host.saveFile(file)).toMatchObject({ ok: false, error: { code: 'unavailable' } });
        expect(await api.host.pickFile()).toMatchObject({ ok: false, error: { code: 'unavailable' } });
        expect(document.querySelector('input[type="file"], a[download]')).toBeNull();
    });

    test('reads the file the person picked, of the extensions asked for, and answers null when they cancel', async () => {
        const { api } = loaded();
        const asked: unknown[] = [];
        const bytes = new Uint8Array([0, 255, 128]);
        let answer: OpenedFile | null = {
            kind: 'file',
            name: 'notes.md',
            path: '/Users/someone/notes.md',
            bytes
        };

        installDesktop({
            openFile: async (request) => {
                asked.push(request);

                return answer;
            }
        });

        expect(await api.host.pickFile({ extensions: ['md', 'markdown'] })).toEqual({
            ok: true,
            value: { name: 'notes.md', path: '/Users/someone/notes.md', bytes }
        });
        expect(asked).toEqual([{ extensions: ['md', 'markdown'] }]);

        answer = null;

        expect(await api.host.pickFile()).toEqual({ ok: true, value: null });
        expect(asked.at(-1)).toEqual({ extensions: [] });
    });

    test('answers limit for a file past 32 MiB and refused for what is no regular file or cannot be read', async () => {
        const { api } = loaded();
        let answer: OpenedFile = {
            kind: 'too-large',
            name: 'movie.mov',
            limit: 32 * MIB
        };

        installDesktop({ openFile: async () => answer });

        expect(await api.host.pickFile()).toEqual({ ok: false, error: { code: 'limit', message: 'movie.mov is larger than 32 MiB' } });

        answer = { kind: 'not-a-file', name: 'notes.fifo' };

        expect(await api.host.pickFile()).toEqual({ ok: false, error: { code: 'refused', message: 'notes.fifo is not a regular file' } });

        answer = { kind: 'unreadable', name: 'locked.md' };

        expect(await api.host.pickFile()).toEqual({ ok: false, error: { code: 'refused', message: 'locked.md could not be read' } });
    });

    test('answers nothing to an extension that went while the dialog was up', async () => {
        const { api } = loaded();

        installDesktop({
            openFile: async () => {
                forgetExtension('acme.probe');

                return { kind: 'file', name: 'notes.md', path: '/Users/someone/notes.md', bytes: new Uint8Array([1]) };
            }
        });

        expect(await api.host.pickFile()).toMatchObject({ ok: false, error: { code: 'unavailable' } });
    });
});

/* A machine that finds every path an extension names inside the project and open to it. */
function projectMachine(): FakeMachine {
    const machine = new FakeMachine();

    machine.answer('extension.fileCheck', () => ({ kind: 'file' as const }));

    return machine;
}

describe('bytes of a project file', () => {
    // No UTF-8, and past one piece, so a read in pieces and a write in pieces both show.
    const FILE = Uint8Array.from({ length: BYTES_CHUNK_MAX + 5 }, (_, i) => (i * 7 + 0x80) % 256);

    /* A machine that serves `bytes` in the pieces asked for, as `version` until `changeAfter` pieces went out. */
    function servesFile(machine: FakeMachine, bytes: Uint8Array, changeAfter = Infinity): void {
        let served = 0;

        machine.answer('fs.readBytes', ({ offset, length, version }) => {
            const current = served < changeAfter ? 'v1' : 'v2';

            served += 1;

            if (version !== undefined && version !== current) {
                throw new TransportError('conflict', 'The file changed while it was read');
            }

            return { mime: 'application/pdf', size: bytes.byteLength, version: current, offset, data: base64Of(bytes.subarray(offset, offset + length)) };
        });
    }

    /* A machine that takes uploads and keeps the bytes each commit would have written. */
    function takesUploads(machine: FakeMachine): Uint8Array[] {
        const written: Uint8Array[] = [];
        const pending = new Map<string, Uint8Array>();
        let uploads = 0;

        machine.answer('fs.writeBytesStart', ({ size }) => {
            const uploadId = `upload-${++uploads}`;

            pending.set(uploadId, new Uint8Array(size));

            return { uploadId };
        });
        machine.answer('fs.writePiece', ({ uploadId, offset, data }) => {
            pending.get(uploadId)!.set(
                Uint8Array.from(atob(data), (char) => char.charCodeAt(0)),
                offset
            );

            return {};
        });
        machine.answer('fs.writeCommit', ({ uploadId }) => {
            const bytes = pending.get(uploadId)!;

            written.push(bytes);

            return { size: bytes.byteLength, mtime: 1, version: `v${written.length}` };
        });

        return written;
    }

    test('reads a file in pieces held to the version of the first, inside the project folder', async () => {
        const machine = projectMachine();
        const { api } = loaded({ 'files.read': 'Reads exports' });

        servesFile(machine, FILE);
        disconnect = connectFakeMachine(machine);
        useProject.setState({ current: PROJECT });

        const read = await api.files.readBytes('export/report.pdf');

        expect(read.ok).toBe(true);
        expect(read.ok ? read.value : null).toEqual(FILE);
        expect(machine.requests('fs.readBytes').map(({ path, within, offset, version }) => ({ path, within, offset, version }))).toEqual([
            { path: '/work/a/export/report.pdf', within: '/work/a', offset: 0, version: undefined },
            { path: '/work/a/export/report.pdf', within: '/work/a', offset: BYTES_CHUNK_MAX, version: 'v1' }
        ]);
    });

    test('answers conflict for a file that changed between two pieces, and limit for one past what a read holds', async () => {
        const machine = projectMachine();
        const { api } = loaded({ 'files.read': 'Reads exports' });

        servesFile(machine, FILE, 1);
        disconnect = connectFakeMachine(machine);
        useProject.setState({ current: PROJECT });

        expect(await api.files.readBytes('moving.pdf')).toMatchObject({ ok: false, error: { code: 'conflict' } });

        machine.answer('fs.readBytes', () => {
            throw new TransportError('too-large', 'Too large');
        });

        expect(await api.files.readBytes('huge.pdf')).toMatchObject({ ok: false, error: { code: 'limit' } });
    });

    test('writes bytes in pieces as a new file, and replaces only when asked or by the version a read named', async () => {
        const machine = projectMachine();
        const { api } = loaded({ 'files.write': 'Writes exports' });
        const written = takesUploads(machine);
        const bytes = FILE.slice();

        disconnect = connectFakeMachine(machine);
        useProject.setState({ current: PROJECT });

        const first = api.files.writeBytes('export/report.pdf', bytes);

        // What the extension does with its array once it handed it over is not what lands.
        bytes.fill(0);

        expect(await first).toEqual({ ok: true, value: 'v1' });
        expect(await api.files.writeBytes('export/report.pdf', new Uint8Array(), { replace: true })).toEqual({ ok: true, value: 'v2' });
        expect(await api.files.writeBytes('export/report.pdf', new Uint8Array([1]), { version: 'v2' })).toEqual({ ok: true, value: 'v3' });
        expect(written).toEqual([FILE, new Uint8Array(), new Uint8Array([1])]);
        expect(machine.requests('fs.writeBytesStart')).toEqual([
            { path: '/work/a/export/report.pdf', within: '/work/a', size: FILE.byteLength },
            { path: '/work/a/export/report.pdf', within: '/work/a', size: 0, replace: true },
            { path: '/work/a/export/report.pdf', within: '/work/a', size: 1, expectedVersion: 'v2' }
        ]);
    });

    test('writes a batch two at a time, so no upload of the window pushes out another on the machine', async () => {
        const machine = projectMachine();
        const { api } = loaded({ 'files.write': 'Writes exports' });
        const written: number[] = [];
        let uploads = 0;
        let open = 0;
        let most = 0;

        machine.answer('fs.writeBytesStart', async () => {
            open += 1;
            most = Math.max(most, open);
            // Every write that may start does so before any commits, as when the machine is slow to answer.
            await Promise.resolve();
            await Promise.resolve();

            return { uploadId: `upload-${++uploads}` };
        });
        machine.answer('fs.writePiece', () => ({}));
        machine.answer('fs.writeCommit', () => {
            open -= 1;
            written.push(open);

            return { size: 1, mtime: 1, version: 'v1' };
        });
        disconnect = connectFakeMachine(machine);
        useProject.setState({ current: PROJECT });

        const results = await Promise.all(Array.from({ length: 6 }, (_, i) => api.files.writeBytes(`export/page-${i}.pdf`, Uint8Array.from([i]))));

        expect(results.every((result) => result.ok)).toBe(true);
        expect(written).toHaveLength(6);
        expect(most).toBe(2);
    });

    test('answers limit past 32 MiB before it asks the machine, exists for a file that is there, and throws on what is no bytes', async () => {
        const machine = projectMachine();
        const { api } = loaded({ 'files.write': 'Writes exports' });

        machine.answer('fs.writeBytesStart', () => {
            throw new TransportError('exists', 'Already there');
        });
        disconnect = connectFakeMachine(machine);
        useProject.setState({ current: PROJECT });

        expect(await api.files.writeBytes('big.bin', new Uint8Array(EXTENSION_FILE_MAX_BYTES + 1))).toMatchObject({ ok: false, error: { code: 'limit' } });
        expect(machine.requests('fs.writeBytesStart')).toEqual([]);
        expect(await api.files.writeBytes('taken.bin', Uint8Array.from([1]))).toMatchObject({ ok: false, error: { code: 'exists' } });
        expect(() => api.files.writeBytes('text.bin', 'text' as never)).toThrow(TypeError);
        expect(await api.files.writeBytes('../out.bin', Uint8Array.from([1]))).toMatchObject({ ok: false, error: { code: 'outside-project' } });
    });

    test('asks a machine from before the byte requests nothing, and answers unavailable', async () => {
        const machine = projectMachine();
        const { api } = loaded({ 'files.read': 'Reads', 'files.write': 'Writes' });

        disconnect = connectFakeMachine(machine);
        machine.answersOnly(['extension.call', 'fs.read', 'fs.list', 'fs.write', 'fs.create', 'fs.writePiece', 'fs.writeCommit', 'fs.writeAbort']);
        useProject.setState({ current: PROJECT });

        expect(await api.files.readBytes('a.pdf')).toMatchObject({ ok: false, error: { code: 'unavailable' } });
        expect(await api.files.writeBytes('a.pdf', Uint8Array.from([1]))).toMatchObject({ ok: false, error: { code: 'unavailable' } });
        expect(machine.sent.filter((request) => request.type.startsWith('fs.'))).toEqual([]);
    });

    test('needs files.read to read bytes and files.write to write them', async () => {
        const machine = projectMachine();
        const { api } = loaded({});

        disconnect = connectFakeMachine(machine);
        useProject.setState({ current: PROJECT });

        expect(await api.files.readBytes('a.pdf')).toMatchObject({ ok: false, error: { code: 'permission-denied' } });
        expect(await api.files.writeBytes('a.pdf', Uint8Array.from([1]))).toMatchObject({ ok: false, error: { code: 'permission-denied' } });
        expect(machine.sent.filter((request) => request.type.startsWith('fs.') || request.type.startsWith('bytes.'))).toEqual([]);
    });

    test('ends an upload on the machine it began on once the window moves, and commits nothing', async () => {
        const first = projectMachine();
        const second = projectMachine();
        const { api } = loaded({ 'files.write': 'Writes exports' });
        let letStart = (): void => undefined;

        first.answer('fs.writeBytesStart', () => new Promise((resolve) => (letStart = () => resolve({ uploadId: 'upload-1' }))));
        disconnect = twoMachines(first, second);
        useProject.setState({ current: PROJECT });

        const written = api.files.writeBytes('export/report.pdf', FILE);

        await until(() => first.requests('fs.writeBytesStart').length === 1);
        useEndpoints.getState().setActive(SECOND.id);
        letStart();

        expect(await written).toMatchObject({ ok: false, error: { code: 'unavailable' } });
        await until(() => first.requests('fs.writeAbort').length === 1);
        expect(first.requests('fs.writeAbort')).toEqual([{ uploadId: 'upload-1' }]);
        expect(first.requests('fs.writeCommit')).toEqual([]);
        expect(second.sent.filter((request) => request.type.startsWith('fs.'))).toEqual([]);
    });

    test('reads nothing more once the extension goes during a read', async () => {
        const machine = projectMachine();
        const { api } = loaded({ 'files.read': 'Reads exports' });
        let answer = (): void => undefined;

        machine.answer(
            'fs.readBytes',
            ({ offset, length }) =>
                new Promise((resolve) => {
                    answer = () =>
                        resolve({
                            mime: 'application/pdf',
                            size: FILE.byteLength,
                            version: 'v1',
                            offset,
                            data: base64Of(FILE.subarray(offset, offset + length))
                        });
                })
        );
        disconnect = connectFakeMachine(machine);
        useProject.setState({ current: PROJECT });

        const read = api.files.readBytes('report.pdf');

        await until(() => machine.requests('fs.readBytes').length === 1);
        forgetExtension('acme.probe');
        answer();

        expect(await read).toMatchObject({ ok: false, error: { code: 'unavailable' } });
        expect(machine.requests('fs.readBytes')).toHaveLength(1);
    });
});

describe('a render to PDF', () => {
    const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);
    const encoder = new TextEncoder();
    let stage: Mounted | null = null;

    afterEach(async () => {
        await stage?.unmount();
        stage = null;
        useTextDrafts.setState({ rows: {} });
        provideRender(exportDocument);
    });

    /* A machine that serves these files of the project whole, and a window with the stage out of view, as a workspace has it. */
    async function projectWith(files: Record<string, string | Uint8Array>): Promise<FakeMachine> {
        const machine = projectMachine();

        machine.answer('fs.readBytes', ({ path, offset, length }) => {
            const served = files[path];

            if (served === undefined) {
                throw new TransportError('not-found', `${path} is not there`);
            }

            const bytes = typeof served === 'string' ? encoder.encode(served) : served;
            const mime = typeof served === 'string' ? 'text/markdown' : 'image/png';

            return { mime, size: bytes.byteLength, version: 'v1', offset, data: base64Of(bytes.subarray(offset, offset + length)) };
        });
        disconnect = connectFakeMachine(machine);
        useProject.setState({ current: PROJECT });
        stage = mount();
        await stage.render(createElement(RenderStage));
        provideRender((request) => exportDocument({ ...request, clock: new TurnClock() }));

        return machine;
    }

    /* The shell's print, which keeps each document it was handed and answers `answer`. */
    function printer(answer: RenderDocumentResult = { ok: true, bytes: PDF }): RenderDocumentRequest[] {
        const printed: RenderDocumentRequest[] = [];

        installDesktop({
            renderDocument: async (request) => {
                printed.push(request);

                return answer;
            }
        });

        return printed;
    }

    const settled = outsideAct;

    test('prints a saved markdown file within the project on the page asked for, titled by its name', async () => {
        const machine = await projectWith({ '/work/a/notes/plan.md': '---\ntitle: Quarterly notes\n---\n# Plan\n\nAll quiet.\n' });
        const printed = printer();
        const { api } = loaded({ 'files.read': 'Reads notes' });

        expect(await settled(() => api.host.render({ file: 'notes/plan.md' }, { format: 'pdf', theme: 'dark', page: { orientation: 'landscape' } }))).toEqual({
            ok: true,
            value: PDF
        });
        expect(printed.map((request) => (request.format === 'pdf' ? { format: request.format, page: request.page } : request))).toEqual([
            { format: 'pdf', page: { size: 'A4', landscape: true, margins: 'default' } }
        ]);
        expect(printed[0]?.html).toContain('<title>plan.md</title>');
        expect(printed[0]?.html).toContain('data-theme="dark"');
        expect(printed[0]?.html).toContain('Quarterly notes');
        expect(printed[0]?.html).toContain('All quiet.');
        expect(machine.requests('fs.readBytes').map(({ path, within }) => ({ path, within }))).toEqual([{ path: '/work/a/notes/plan.md', within: '/work/a' }]);
        expect(document.querySelectorAll('[data-render-stage]')).toHaveLength(0);
    });

    test('renders a component of its own with FileDocument in ThemeScope, waiting on the file, in the side of the scope', async () => {
        const machine = await projectWith({ '/work/a/notes/plan.md': '# Plan\n\nAll quiet.\n' });
        const printed = printer();
        const { api } = loaded({ 'files.read': 'Reads notes' });

        function Report() {
            return createElement(
                ThemeScope,
                { theme: 'dark' },
                createElement('h1', null, 'Weekly'),
                createElement(api.FileDocument, { path: 'notes/plan.md' })
            );
        }

        expect(await settled(() => api.host.render({ component: async () => ({ default: Report }) }, { format: 'pdf', theme: 'light' }))).toEqual({
            ok: true,
            value: PDF
        });
        expect(printed).toHaveLength(1);
        expect(printed[0]?.html).toContain('Weekly');
        expect(printed[0]?.html).toContain('All quiet.');
        expect(printed[0]?.html).toMatch(/data-theme="dark"[^>]*>(?:(?!data-theme)[\s\S])*All quiet\./);
        expect(machine.requests('fs.readBytes').map((request) => request.within)).toEqual(['/work/a']);
    });

    test('reads nothing in .git or .ruimte for a component or a picture, which the machine keeps closed', async () => {
        const machine = await projectWith({ '/work/a/.git/config': 'url = https://token@example.com', '/work/a/notes/plan.md': '![Key](../.ruimte/key.png)' });

        machine.answer('extension.fileCheck', ({ path }) => {
            if (/\/\.(git|ruimte)\//.test(path)) {
                throw new TransportError('refused', `${path} is closed to extensions`);
            }

            return { kind: 'file' as const };
        });

        const { api } = loaded({ 'files.read': 'Reads notes' });
        const refused = { ok: false, error: { code: 'refused' } };
        const Config = () => createElement(api.FileDocument, { path: '.git/config' });

        expect(await settled(() => api.host.render({ component: async () => ({ default: Config }) }, { format: 'html' }))).toMatchObject(refused);
        expect(await settled(() => api.host.render({ file: 'notes/plan.md' }, { format: 'html' }))).toMatchObject(refused);
        expect(machine.requests('fs.readBytes').map((request) => request.path)).toEqual(['/work/a/notes/plan.md']);
    });

    test('answers permission-denied for a FileDocument without files.read, and outside-project for a file outside the project', async () => {
        await projectWith({});

        const printed = printer();
        const denied = loaded();
        const Bare = () => createElement(denied.api.FileDocument, { path: 'notes/plan.md' });

        expect(await settled(() => denied.api.host.render({ component: async () => ({ default: Bare }) }, { format: 'pdf' }))).toEqual({
            ok: false,
            error: { code: 'permission-denied', message: 'Probe did not ask for the permission files.read in its manifest' }
        });

        forgetExtension('acme.probe');

        const reading = loaded({ 'files.read': 'Reads notes' });
        const Outside = () => createElement(reading.api.FileDocument, { path: '../elsewhere.md' });

        expect(await settled(() => reading.api.host.render({ component: async () => ({ default: Outside }) }, { format: 'pdf' }))).toMatchObject({
            ok: false,
            error: { code: 'outside-project' }
        });
        expect(printed).toEqual([]);
    });

    test('draws a file in a surface with its own reader, and throws there without files.read', async () => {
        const machine = await projectWith({ '/work/a/notes/plan.md': '# Plan\n\nAll quiet.\n' });
        const { api } = loaded({ 'files.read': 'Reads notes' });

        mounted = mount();
        await mounted.render(createElement(api.FileDocument, { path: 'notes/plan.md' }));
        await until(() => mounted?.host.textContent?.includes('All quiet.') === true);
        expect(machine.requests('fs.readBytes').map((request) => request.within)).toEqual(['/work/a']);
        await mounted.unmount();

        forgetExtension('acme.probe');

        const denied = loaded();
        const caught: string[] = [];

        mounted = mount();
        await mounted.render(createElement(Caught, { caught }, createElement(denied.api.FileDocument, { path: 'notes/plan.md' })));
        await until(() => caught.length > 0);
        expect(caught).toEqual(['Probe did not ask for the permission files.read in its manifest']);
    });

    test('draws the pictures of a file in a surface from inside the project alone, and a placeholder for the rest', async () => {
        const machine = await projectWith({
            '/work/a/notes/plan.md':
                '# Plan\n\n![shown](./pic.png)\n\n![far](/elders/x.png)\n\n![above](../above.png)\n\n![up](../../pic.png)\n\n![web](https://example.com/x.png)\n',
            '/work/a/notes/pic.png': new Uint8Array([137, 80, 78, 71]),
            '/work/a/above.png': new Uint8Array([137, 80, 78, 71])
        });
        const { api } = loaded({ 'files.read': 'Reads notes' });

        mounted = mount();
        await mounted.render(createElement(api.FileDocument, { path: 'notes/plan.md' }));
        await until(() => mounted?.host.querySelectorAll('img[src^="blob:"]').length === 2);
        await until(() => mounted?.host.textContent?.includes('Image not included: web') === true);

        expect(mounted.host.textContent).toContain('Image not included: far');
        expect(mounted.host.textContent).toContain('Image not included: up');
        expect(machine.requests('fs.readBytes').map(({ path, within }) => [path, within])).toEqual([
            ['/work/a/notes/plan.md', '/work/a'],
            ['/work/a/notes/pic.png', '/work/a'],
            ['/work/a/above.png', '/work/a']
        ]);
        expect(JSON.stringify(machine.sent)).not.toContain('elders');
        expect(machine.requests('extension.fileCheck').map(({ path }) => path)).not.toContain('/work/pic.png');
    });

    test('draws markdown from a string with a picture of the project, and a placeholder for one on the web or outside', async () => {
        await projectWith({ '/work/a/notes/pic.png': new Uint8Array([137, 80, 78, 71]) });

        const { api } = loaded({ 'files.read': 'Reads notes' });
        const text = '**Ship** it <b onclick="x()">raw</b>\n\n![in](notes/pic.png)\n\n![web](https://example.com/x.png)\n\n![up](../pic.png)\n';

        mounted = mount();
        await mounted.render(createElement(api.Markdown, { text }));
        await until(() => mounted?.host.querySelector('img[alt="in"][src^="blob:"]') !== null);

        expect(mounted.host.querySelector('strong')?.textContent).toBe('Ship');
        expect(mounted.host.querySelector('[onclick]')).toBeNull();
        expect(mounted.host.querySelectorAll('img')).toHaveLength(1);
        expect(mounted.host.textContent).toContain('Image not included: web');
        expect(mounted.host.textContent).toContain('Image not included: up');
    });

    test('draws markdown without a permission, and a placeholder for a picture it may not read', async () => {
        const machine = await projectWith({ '/work/a/pic.png': new Uint8Array([137, 80, 78, 71]) });
        const { api } = loaded();

        mounted = mount();
        await mounted.render(createElement(api.Markdown, { text: 'Hello\n\n![in](pic.png)\n' }));
        await until(() => mounted?.host.textContent?.includes('Image not included: in') === true);

        expect(mounted.host.textContent).toContain('Hello');
        expect(machine.requests('fs.readBytes')).toEqual([]);
    });

    test('answers the theme of the scope it stands in, and of the window without one', async () => {
        const { api } = loaded({});
        const Side = () => createElement('i', null, api.useTheme().side);
        const other = useTheme.getState().resolved === 'dark' ? 'light' : 'dark';

        mounted = mount();
        await mounted.render(createElement('div', null, createElement(Side), createElement(ThemeScope, { theme: other }, createElement(Side))));

        expect([...mounted.host.querySelectorAll('i')].map((side) => side.textContent)).toEqual([useTheme.getState().resolved, other]);
    });

    test('draws the picture of a file that lies in the project folder itself', async () => {
        await projectWith({ '/work/a/readme.md': '![shown](img/pic.png)\n', '/work/a/img/pic.png': new Uint8Array([137, 80, 78, 71]) });

        const { api } = loaded({ 'files.read': 'Reads notes' });

        mounted = mount();
        await mounted.render(createElement(api.FileDocument, { path: 'readme.md' }));
        await until(() => mounted?.host.querySelector('img[alt="shown"][src^="blob:"]') !== null);
    });

    test('in a browser, without the desktop app, makes an HTML document and answers unavailable for a PDF, a PNG and a print', async () => {
        await projectWith({ '/work/a/notes/plan.md': '# Plan\n\nAll quiet.\n' });
        removeDesktop();

        const { api } = loaded({ 'files.read': 'Reads notes' });
        const html = await settled(() => api.host.render({ file: 'notes/plan.md' }, { format: 'html' }));

        expect(html.ok ? new TextDecoder().decode(html.value) : html.error.message).toContain('All quiet.');
        expect(await api.host.render({ file: 'notes/plan.md' }, { format: 'pdf' })).toEqual({
            ok: false,
            error: { code: 'unavailable', message: 'Rendering to PDF needs the desktop app' }
        });
        expect(await api.host.render({ file: 'notes/plan.md' }, { format: 'png' })).toEqual({
            ok: false,
            error: { code: 'unavailable', message: 'Rendering to PNG needs the desktop app' }
        });
        expect(await api.host.print({ file: 'notes/plan.md' })).toEqual({
            ok: false,
            error: { code: 'unavailable', message: 'Printing needs the desktop app' }
        });
    });

    test('tells the person a file with changes not saved yet is printed as it is saved', async () => {
        await projectWith({ '/work/a/plan.md': '# Plan\n' });
        printer();
        useTextDrafts.setState({
            rows: {
                [endpointKey(LOCAL_ENDPOINT_ID, '/work/a/plan.md')]: { disk: '# Plan\n', mtime: 1, text: '# Plan, changed\n', saving: false, problem: null }
            }
        });

        const { api } = loaded({ 'files.read': 'Reads notes' });

        expect(await settled(() => api.host.render({ file: 'plan.md' }, { format: 'pdf' }))).toMatchObject({ ok: true });
        expect(useToasts.getState().toasts.map((toast) => toast.title)).toContain('Probe exports the saved version of plan.md, without your unsaved changes');
    });

    test('fails with outside-project for a picture outside the project, and prints nothing', async () => {
        await projectWith({ '/work/a/notes.md': '# Notes\n\n![Secret](../other/secret.png)\n' });

        const printed = printer();
        const { api } = loaded({ 'files.read': 'Reads notes' });

        expect(await settled(() => api.host.render({ file: 'notes.md' }, { format: 'pdf' }))).toEqual({
            ok: false,
            error: { code: 'outside-project', message: '/work/a/../other/secret.png is outside the project folder' }
        });
        expect(printed).toEqual([]);
    });

    test('fails a component that throws, and passes on why the shell did not print', async () => {
        await projectWith({});

        const { api } = loaded();

        printer({ ok: false, code: 'limit', message: 'The document is larger than 32 MiB' });

        function Throws(): never {
            throw new Error('No data');
        }

        expect(await settled(() => api.host.render({ component: async () => ({ default: Throws }) }, { format: 'pdf' }))).toEqual({
            ok: false,
            error: { code: 'failed', message: 'No data' }
        });
        expect(await settled(() => api.host.render({ html: '<p>Big</p>' }, { format: 'pdf' }))).toEqual({
            ok: false,
            error: { code: 'limit', message: 'The document is larger than 32 MiB' }
        });
    });

    /* The shell's print dialog, which keeps each document it was handed and answers as the person does. */
    function dialog(answer: PrintDocumentResult = { ok: true }): PrintDocumentRequest[] {
        const printed: PrintDocumentRequest[] = [];

        installDesktop({
            printDocument: async (request) => {
                printed.push(request);

                return answer;
            }
        });

        return printed;
    }

    test('makes the HTML document of a markdown file in a browser, carrying all it shows and naming no address of its own', async () => {
        const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYPj/HwADAgH/kXq5dwAAAABJRU5ErkJggg=='), (char) =>
            char.charCodeAt(0)
        );
        const machine = await projectWith({
            '/work/a/notes/plan.md':
                '---\ntitle: Quarterly notes\n---\n# Plan\n\n![Chart](img/chart.png)\n\nAll quiet, see [the report](https://example.com/report).\n',
            '/work/a/notes/img/chart.png': png
        });

        removeDesktop();

        const restore = fetchableBlobs();
        const { api } = loaded({ 'files.read': 'Reads notes' });
        const made = await settled(() => api.host.render({ file: 'notes/plan.md' }, { format: 'html', theme: 'dark', page: { size: 'Letter' } })).finally(
            restore
        );

        expect(made).toMatchObject({ ok: true });

        const html = new TextDecoder().decode(made.ok ? made.value : new Uint8Array());

        expect(html).toStartWith('<!doctype html>');
        expect(html).toContain('<title>plan.md</title>');
        expect(html).toContain('data-theme="dark"');
        expect(html).toContain('Quarterly notes');
        expect(html).toContain(
            `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:;`
        );
        expect(html).toContain('src="data:image/png;base64,');
        expect(html).toContain('href="https://example.com/report"');
        expect(loadsOf(html)).toEqual([]);

        for (const address of [location.origin, 'blob:', '/work/a', 'localhost', 'app://']) {
            expect(html).not.toContain(address);
        }

        expect(machine.requests('fs.readBytes').map(({ path, within }) => ({ path, within }))).toEqual([
            { path: '/work/a/notes/plan.md', within: '/work/a' },
            { path: '/work/a/notes/img/chart.png', within: '/work/a' }
        ]);
        expect(document.querySelectorAll('[data-render-stage]')).toHaveLength(0);
    });

    test('prints through the system dialog once, and answers false for a dialog the person closed', async () => {
        await projectWith({});

        const { api } = loaded();
        const printed = dialog();

        expect(await settled(() => api.host.print({ html: '<h1>Report</h1>' }, { theme: 'dark', page: { size: 'Letter', orientation: 'landscape' } }))).toEqual(
            {
                ok: true,
                value: true
            }
        );
        expect(printed).toHaveLength(1);
        expect(printed[0]?.page).toEqual({ size: 'Letter', landscape: true, margins: 'default' });
        expect(printed[0]?.html).toStartWith('<!doctype html>');
        expect(printed[0]?.html).toContain('data-theme="dark"');
        expect(printed[0]?.html).toContain('Report');

        const canceled = dialog({ ok: false, code: 'refused', message: 'the print was canceled' });

        act(() => useTheme.setState({ resolved: 'dark' }));
        expect(await settled(() => api.host.print({ html: '<h1>Report</h1>' }))).toEqual({ ok: true, value: false });
        expect(canceled).toHaveLength(1);
        // Light on paper, also from a dark window.
        expect(canceled[0]?.html).toContain('data-theme="light"');
        expect(printed).toHaveLength(1);
    });

    test('prints nothing without the dialog, as in a browser or a desktop app from before it, and asks files.read for a file first', async () => {
        await projectWith({ '/work/a/plan.md': '# Plan\n' });

        const printed = printer();
        const { api } = loaded();

        expect(await api.host.print({ html: '<p>Hi</p>' })).toEqual({ ok: false, error: { code: 'unavailable', message: 'Printing needs the desktop app' } });
        expect(await api.host.print({ file: 'plan.md' })).toEqual({
            ok: false,
            error: { code: 'permission-denied', message: 'Probe did not ask for the permission files.read in its manifest' }
        });
        expect(printed).toEqual([]);
        expect(() => api.host.print({ html: '<p>Hi</p>' }, { page: { size: 'A5' } } as never)).toThrow(TypeError);
    });

    test('answers limit for a PDF past 32 MiB, as the test host does', async () => {
        await projectWith({});
        printer({ ok: true, bytes: new Uint8Array(32 * 1024 * 1024 + 1) });

        const { api } = loaded();

        expect(await settled(() => api.host.render({ html: '<p>Big</p>' }, { format: 'pdf' }))).toEqual({
            ok: false,
            error: { code: 'limit', message: 'The document is larger than 32 MiB' }
        });
    });

    test('answers unavailable on a desktop app from before it printed, and for an extension that went', async () => {
        await projectWith({});

        const { api } = loaded();

        installDesktop({});

        expect(await api.host.render({ html: '<p>Hi</p>' }, { format: 'pdf' })).toEqual({
            ok: false,
            error: { code: 'unavailable', message: 'Rendering to PDF needs the desktop app' }
        });

        const printed = printer();

        forgetExtension('acme.probe');

        expect(await api.host.render({ html: '<p>Hi</p>' }, { format: 'pdf' })).toEqual({
            ok: false,
            error: { code: 'unavailable', message: 'Probe was turned off or replaced' }
        });
        expect(printed).toEqual([]);
    });
});

describe('copying to the clipboard', () => {
    let clipboard: ReturnType<typeof fakeClipboard> | null = null;

    afterEach(() => {
        clipboard?.restore();
        clipboard = null;
    });

    test('copies text as text alone, with no rich write', async () => {
        clipboard = fakeClipboard();
        const { api } = loaded();

        expect(await api.host.copy('Hello')).toEqual({ ok: true, value: undefined });
        expect(clipboard.texts).toEqual(['Hello']);
        expect(clipboard.writes).toEqual([]);
    });

    test('puts text, cleaned html and a png on the clipboard in one write of one entry', async () => {
        clipboard = fakeClipboard({ supports: () => true });
        const { api } = loaded();
        const png = pngOf(2, 1);

        const answer = api.host.copy({
            text: 'Report',
            html: '<h1 onclick="steal()">Report</h1><script>steal()</script><img src="https://tracker.example/p.gif">',
            png
        });

        // What the extension changes in its array after the call is not what is pasted.
        png[30] = 0xff;

        expect(await answer).toEqual({ ok: true, value: undefined });
        expect(clipboard.writes).toHaveLength(1);
        expect(clipboard.writes[0]).toHaveLength(1);

        const entry = clipboard.writes[0][0];

        expect(Object.keys(entry).sort()).toEqual(['image/png', 'text/html', 'text/plain']);
        expect(await entry['text/plain'].text()).toBe('Report');
        expect(await entry['text/html'].text()).toBe('<h1>Report</h1><img>');
        expect(entry['image/png'].type).toBe('image/png');
        expect([...new Uint8Array(await entry['image/png'].arrayBuffer())]).toEqual([...pngOf(2, 1)]);
        expect(clipboard.texts).toEqual([]);
    });

    test('takes the text of the cleaned html along where the extension gave none', async () => {
        clipboard = fakeClipboard();
        const { api } = loaded();

        expect(await api.host.copy({ html: '<style>p { color: red; }</style><p>Total <b>42</b></p><script>leak()</script>' })).toMatchObject({
            ok: true
        });

        const entry = clipboard.writes[0][0];

        expect(await entry['text/plain'].text()).toBe('Total 42');
        expect(await entry['text/html'].text()).not.toContain('script');
    });

    test('answers refused when the browser or the system will not let it write', async () => {
        clipboard = fakeClipboard({ refuse: new DOMException('Document is not focused.', 'NotAllowedError') });
        const { api } = loaded();

        expect(await api.host.copy({ text: 'Hi', png: pngOf(1, 1) })).toEqual({
            ok: false,
            error: { code: 'refused', message: 'The clipboard refused the copy: Document is not focused.' }
        });
    });

    test('answers unavailable where the window cannot hold a format, and writes nothing then', async () => {
        clipboard = fakeClipboard({ supports: (type) => type !== 'image/png' });
        const { api } = loaded();

        expect(await api.host.copy({ text: 'Hi', png: pngOf(1, 1) })).toEqual({
            ok: false,
            error: { code: 'unavailable', message: 'This window cannot copy png' }
        });
        expect(clipboard.writes).toEqual([]);
    });

    test('answers unavailable without ClipboardItem or a clipboard, and for a format this Ruimte does not know', async () => {
        const { api } = loaded();

        clipboard = fakeClipboard({ noItem: true });
        expect(await api.host.copy({ text: 'Hi', html: '<b>Hi</b>' })).toEqual({
            ok: false,
            error: { code: 'unavailable', message: 'This window cannot copy text, html' }
        });
        clipboard.restore();

        clipboard = fakeClipboard();
        expect(await api.host.copy({ text: 'Hi', svg: '<svg/>' } as ClipboardContent)).toEqual({
            ok: false,
            error: { code: 'unavailable', message: 'This Ruimte cannot copy svg' }
        });
        expect(clipboard.writes).toEqual([]);
        clipboard.restore();

        clipboard = fakeClipboard({ refuse: new DOMException('Type image/png not supported on write.', 'NotSupportedError') });
        expect(await api.host.copy({ png: pngOf(1, 1) })).toMatchObject({ ok: false, error: { code: 'unavailable' } });
    });

    test('answers limit for a picture past 32 megapixels before anything is decoded or written', async () => {
        clipboard = fakeClipboard();
        const { api } = loaded();

        expect(await api.host.copy({ png: pngOf(8000, 4001) })).toEqual({
            ok: false,
            error: { code: 'limit', message: 'The png to copy is 8000 by 4001, more than 32000000 pixels' }
        });
        expect(clipboard.writes).toEqual([]);
    });

    test('throws for content of the wrong shape, and for bytes that are no PNG', () => {
        clipboard = fakeClipboard();
        const { api } = loaded();

        expect(() => api.host.copy({})).toThrow(TypeError);
        expect(() => api.host.copy({ text: 42 } as unknown as ClipboardContent)).toThrow(TypeError);
        expect(() => api.host.copy({ png: new Uint8Array([1, 2, 3]) })).toThrow(TypeError);
        expect(clipboard.writes).toEqual([]);
    });

    test('writes nothing once its extension was turned off', async () => {
        clipboard = fakeClipboard();
        const { api } = loaded();

        forgetExtension('acme.probe');

        expect(await api.host.copy({ text: 'Late' })).toMatchObject({ ok: false, error: { code: 'unavailable' } });
        api.host.copy('Late');
        expect(clipboard.writes).toEqual([]);
        expect(clipboard.texts).toEqual([]);
    });
});
