import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeWatch } from '@adecore/agents/testing';
import type { ProjectCanvasView, ProjectContent, ProjectDocument, ProjectSummaryEvent, ServerFrame } from '@ruimte/contracts';
import { connectionHostOf } from '../connection-test-helpers.ts';
import { connectionOpener, type OpenConnection } from '../connection.ts';
import { Dispatcher } from '../dispatcher.ts';
import type { InlineChatHost } from '../projects/inline-chat.ts';
import { projectOverlays } from '../projects/overlays.ts';
import { OUTSIDE_CHECKOUT, projectLinks } from '../projects/project-file-test-helpers.ts';
import { ProjectStore } from '../projects/project-store.ts';
import type { ClientChannel } from '../wire.ts';
import { projectArea } from './project.ts';
import { askOnce } from './test-helpers.ts';

class FakeChannel implements ClientChannel {
    readonly frames: ServerFrame[] = [];
    private readonly closeListeners: Array<() => void> = [];

    send(data: string): number {
        this.frames.push(JSON.parse(data) as ServerFrame);
        return data.length;
    }

    bufferedAmount(): number {
        return 0;
    }

    close(): void {}

    onClose(listener: () => void): void {
        this.closeListeners.push(listener);
    }

    drop(): void {
        for (const listener of this.closeListeners) {
            listener();
        }
    }

    onDrain(): void {}
}

/* A machine where no inline chat is started or ended, so a test that never asks for one fails when it does. */
const NO_INLINE_CHATS: InlineChatHost = {
    start: () => Promise.reject(new Error('No inline chat starts here')),
    end: () => Promise.reject(new Error('No inline chat ends here')),
    worktreePaths: async () => []
};

let root: string;
let folder: string;
let store: ProjectStore;

beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'ruimte-project-handlers-'));
    folder = join(root, 'repo');
    await mkdir(folder);
    store = new ProjectStore(join(root, 'home'), projectLinks(), projectOverlays(join(root, 'home')), new FakeWatch());
});

afterEach(async () => {
    store.closeAll();
    await rm(root, { recursive: true, force: true });
});

function twoClients(inline: InlineChatHost = NO_INLINE_CHATS) {
    const dispatcher = new Dispatcher();
    const area = projectArea({ store, scratch: OUTSIDE_CHECKOUT, inline, reachOpenProjects: () => false });
    area.handlers?.(dispatcher);
    const open = connectionOpener(connectionHostOf(dispatcher, [{ name: 'projects', sources: area.sources }]));
    const socket = new FakeChannel();
    const direct = new FakeChannel();
    return {
        a: { channel: socket, connection: open(socket, { reachability: 'loopback', sessionId: null }) },
        b: { channel: direct, connection: open(direct, { reachability: 'lan', sessionId: 'paired-1' }) }
    };
}

let nextId = 1;

/* The store writes to a real temp folder, so the loop yields until the reply is in; no clock decides. */
async function request<T>(client: { channel: FakeChannel; connection: OpenConnection }, type: string, payload: unknown): Promise<T> {
    const id = `r${nextId++}`;
    client.connection.receive(JSON.stringify({ id, type, payload }));
    for (;;) {
        const reply = client.channel.frames.find((frame) => 'id' in frame && frame.id === id);
        if (reply && 'ok' in reply) {
            if (!reply.ok) {
                throw new Error(reply.error.message);
            }
            return reply.result as T;
        }
        await new Promise((resolve) => setImmediate(resolve));
    }
}

function changesIn(channel: FakeChannel): ProjectDocument[] {
    return channel.frames.flatMap((frame) =>
        'event' in frame && frame.event === 'project.changed' ? [(frame.payload as { document: ProjectDocument }).document] : []
    );
}

function contentOf({ version: _version, rev: _rev, ...content }: ProjectDocument): ProjectContent {
    return content;
}

function canvas(id: string, name: string): ProjectCanvasView {
    return { kind: 'canvas', id, name, nodes: [], texts: [], edges: [], layouts: [] };
}

async function openOnBoth(clients: ReturnType<typeof twoClients>) {
    const opened = await request<{ summary: { projectId: string }; document: ProjectDocument }>(clients.a, 'project.open', { folder });
    const projectId = opened.summary.projectId;
    const start = { ...contentOf(opened.document), views: [canvas('main', 'Main'), canvas('notes', 'Notes')] };
    const { rev } = await request<{ rev: number }>(clients.a, 'project.save', { projectId, baseRev: opened.document.rev, content: start });
    await request(clients.b, 'project.open', { projectId });
    clients.a.channel.frames.length = 0;
    clients.b.channel.frames.length = 0;
    return { projectId, rev, start };
}

describe('a save in one client', () => {
    test('a renamed view reaches the other client, and not the one that saved it', async () => {
        const clients = twoClients();
        const { projectId, rev, start } = await openOnBoth(clients);

        const renamed = { ...start, views: [canvas('main', 'Main'), { ...canvas('notes', 'Ideas'), titleSource: 'user' as const }] };
        await request(clients.a, 'project.save', { projectId, baseRev: rev, content: renamed });

        expect(changesIn(clients.b.channel).map((document) => [document.rev, document.views.map((view) => 'name' in view && view.name)])).toEqual([
            [rev + 1, ['Main', 'Ideas']]
        ]);
        expect(changesIn(clients.a.channel)).toEqual([]);
    });

    test('a save the change made stale finds the document at its client before the refusal', async () => {
        const clients = twoClients();
        const { projectId, rev, start } = await openOnBoth(clients);

        await request(clients.a, 'project.save', { projectId, baseRev: rev, content: { ...start, views: [...start.views, canvas('third', 'Third')] } });
        await expect(request(clients.b, 'project.save', { projectId, baseRev: rev, content: start })).rejects.toThrow(`rev ${rev + 1}`);

        const kinds = clients.b.channel.frames
            .filter((frame) => !('event' in frame && frame.event === 'project.summary'))
            .map((frame) => ('event' in frame ? frame.event : 'reply'));
        expect(kinds).toEqual(['project.changed', 'reply']);
    });
});

describe('a field this version does not know', () => {
    const withLocation = (x: number): ProjectCanvasView => ({
        ...canvas('main', 'Main'),
        nodes: [
            { id: 'f1', kind: 'file', title: 'a.ts', x, y: 0, w: 320, h: 200, path: 'a.ts', location: { line: 3 } } as ProjectCanvasView['nodes'][number],
            { id: 'n2', kind: 'note', title: 'Note', x: 0, y: 300, w: 320, h: 240, body: 'hi' }
        ]
    });

    test('survives a save of the document a client received, in the other client and on disk', async () => {
        const clients = twoClients();
        const { projectId, rev, start } = await openOnBoth(clients);
        const { rev: seeded } = await request<{ rev: number }>(clients.a, 'project.save', {
            projectId,
            baseRev: rev,
            content: { ...start, views: [withLocation(0), start.views[1]!] },
            shared: ['main']
        });
        const reopened = await request<{ document: ProjectDocument }>(clients.a, 'project.open', { projectId });
        expect((reopened.document.views[0] as ProjectCanvasView).nodes[0]).toMatchObject({ location: { line: 3 } });
        clients.b.channel.frames.length = 0;

        const main = reopened.document.views[0] as ProjectCanvasView;
        const moved = {
            ...contentOf(reopened.document),
            views: [{ ...main, nodes: main.nodes.map((node) => (node.id === 'f1' ? { ...node, x: 200 } : node)) }, reopened.document.views[1]!]
        };
        await request(clients.a, 'project.save', { projectId, baseRev: seeded, content: moved });

        const [change] = changesIn(clients.b.channel);
        expect((change!.views[0] as ProjectCanvasView).nodes[0]).toMatchObject({ x: 200, location: { line: 3 } });
        expect(await readFile(join(folder, '.ruimte', 'project.json'), 'utf8')).toContain('"location"');
    });
});

describe('an inline chat', () => {
    test('lands as a hidden view in every client of the project and is taken away again on request', async () => {
        const ended: string[] = [];
        const clients = twoClients({ start: async () => undefined, end: async (chatId) => void ended.push(chatId), worktreePaths: async () => [folder] });
        const { projectId } = await openOnBoth(clients);

        const { chatId, viewId } = await request<{ chatId: string; viewId: string }>(clients.a, 'project.newInlineChat', {
            projectId,
            path: 'src/a.ts',
            provider: 'claude'
        });

        const [made] = changesIn(clients.b.channel);
        expect(made?.views.find((view) => view.id === viewId)).toMatchObject({ kind: 'chat', hidden: true });
        expect(chatId).toBe(viewId);

        await request(clients.a, 'project.removeInlineChat', { projectId, viewId });

        expect(ended).toEqual([viewId]);
        expect(
            changesIn(clients.b.channel)
                .at(-1)
                ?.views.map((view) => view.id)
        ).toEqual(['main', 'notes']);
    });
});

describe('a client that goes while a project opens', () => {
    test('is not left holding the project once the open lands', async () => {
        const clients = twoClients();
        const opened = await request<{ summary: { projectId: string } }>(clients.b, 'project.open', { folder });
        const projectId = opened.summary.projectId;
        let land = (): void => undefined;
        const landed = new Promise<void>((resolve) => {
            land = resolve;
        });
        const openProject = store.openProject.bind(store);
        store.openProject = async (payload) => {
            await landed;
            return openProject(payload);
        };

        const reply = request(clients.a, 'project.open', { projectId });
        clients.a.channel.drop();
        land();
        await reply;

        expect(store.closing(clients.b.connection.client.id, projectId).otherClients).toBe(0);
    });

    test('leaves the project loaded for nobody', async () => {
        const clients = twoClients();
        let land = (): void => undefined;
        const landed = new Promise<void>((resolve) => {
            land = resolve;
        });
        const openProject = store.openProject.bind(store);
        store.openProject = async (payload) => {
            await landed;
            return openProject(payload);
        };

        const reply = request(clients.a, 'project.open', { folder });
        clients.a.channel.drop();
        land();
        await reply;

        expect(store.openProjectIds()).toEqual([]);
    });
});

describe('a client on a fresh socket', () => {
    test('has the project it asked to open first, whatever it asks before that answered', async () => {
        const clients = twoClients();
        const opened = await request<{ summary: { projectId: string } }>(clients.b, 'project.open', { folder });
        const { projectId } = opened.summary;
        const reopening = request(clients.a, 'project.open', { projectId });
        const held = store.heldBy(clients.a.connection.client.id, projectId);

        expect(await held).toBe(true);
        await reopening;
        expect(await store.heldBy(clients.a.connection.client.id, 'another')).toBe(false);
        expect(await store.heldBy('nobody', projectId)).toBe(false);
    });
});

describe('a client that goes while it asks to watch the list', () => {
    test('is not left watching it', async () => {
        const dispatcher = new Dispatcher();
        projectArea({ store, scratch: OUTSIDE_CHECKOUT, inline: NO_INLINE_CHATS, reachOpenProjects: () => false }).handlers?.(dispatcher);
        const watchList = spyOn(store, 'watchList');
        const gone = { id: 'gone', closed: true };

        expect(await askOnce(dispatcher, gone, 'project.watch', {})).toMatchObject({ ok: true });
        expect(watchList).not.toHaveBeenCalled();

        expect(await askOnce(dispatcher, { id: 'here' }, 'project.watch', {})).toMatchObject({ ok: true });
        expect(watchList.mock.calls).toEqual([['here']]);
    });
});

describe('project identity', () => {
    test('changes a released project without opening it again', async () => {
        const clients = twoClients();
        const opened = await request<{ summary: { projectId: string; lastOpenedAt: number } }>(clients.a, 'project.open', { folder });
        const { projectId, lastOpenedAt } = opened.summary;
        await request(clients.a, 'project.release', { projectId });
        clients.a.channel.frames.length = 0;

        const { summary } = await request<{ summary: { name: string; icon: { kind: string; value: string }; lastOpenedAt: number } }>(
            clients.a,
            'project.setIdentity',
            { projectId, name: 'Renamed', icon: { kind: 'lucide', value: 'rocket' } }
        );

        expect(summary).toMatchObject({ name: 'Renamed', icon: { kind: 'lucide', value: 'rocket' }, lastOpenedAt });
        expect(store.openProjectIds()).toEqual([]);
        // A client that let go of the project hears the rename as a summary with its rows, not as the document.
        expect(changesIn(clients.a.channel)).toEqual([]);
        const heard = clients.a.channel.frames.flatMap((frame) =>
            'event' in frame && frame.event === 'project.summary' ? [frame.payload as ProjectSummaryEvent] : []
        );
        expect(heard.find((event) => event.views !== undefined)).toMatchObject({
            summary: { name: 'Renamed', icon: { kind: 'lucide', value: 'rocket' } },
            views: []
        });
    });
});

test('the sidebar request returns open projects without changing the registry', async () => {
    const clients = twoClients();
    const { projectId } = await openOnBoth(clients);
    await request(clients.b, 'project.release', { projectId });
    const before = await store.list();
    const result = await request<import('@ruimte/contracts').ProjectSidebarResult>(clients.b, 'project.sidebar', {});
    expect(result.projects.map((project) => project.summary.projectId)).toContain(projectId);
    expect(result.projects.find((project) => project.summary.projectId === projectId)?.views?.map((view) => view.name)).toEqual(['Main', 'Notes']);
    expect(await store.list()).toEqual(before);
});

test('a new chat reaches a client that has the chats project open', async () => {
    const clients = twoClients();
    const first = await request<{ summary: { projectId: string } }>(clients.a, 'project.newChat', {});
    await request(clients.b, 'project.open', { projectId: first.summary.projectId });
    clients.b.channel.frames.length = 0;

    // Another CLI than the empty chat's, so this makes a chat rather than showing that one again.
    const { viewId } = await request<{ viewId: string }>(clients.a, 'project.newChat', { provider: 'codex' });

    expect(
        changesIn(clients.b.channel)
            .at(-1)
            ?.views.map((view) => view.id)
    ).toContain(viewId);
});

describe('a view image', () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);

    test('reaches the other client in the document, and a stale rev is refused', async () => {
        const clients = twoClients();
        const { projectId, rev } = await openOnBoth(clients);

        const result = await request<{ rev: number; image: { light: { digest: string; ext: string } } }>(clients.a, 'project.setViewImage', {
            projectId,
            viewId: 'notes',
            rev,
            variant: 'light',
            image: { mime: 'image/png', base64: png.toString('base64') }
        });

        expect(result.rev).toBe(rev + 1);
        expect(result.image.light.ext).toBe('png');
        const notes = changesIn(clients.b.channel)
            .at(-1)
            ?.views.find((view) => view.id === 'notes');
        expect(notes).toMatchObject({ iconImage: result.image });
        await expect(request(clients.b, 'project.setViewImage', { projectId, viewId: 'notes', rev, variant: 'light', image: null })).rejects.toThrow(
            `revision ${rev + 1}`
        );
    });

    test('rides on the sidebar row of a client that let go of the project', async () => {
        const clients = twoClients();
        const { projectId, rev } = await openOnBoth(clients);
        await request(clients.b, 'project.release', { projectId });
        const { image } = await request<import('@ruimte/contracts').ProjectSetViewImageResult>(clients.a, 'project.setViewImage', {
            projectId,
            viewId: 'main',
            rev,
            variant: 'light',
            image: { mime: 'image/png', base64: png.toString('base64') }
        });

        const result = await request<import('@ruimte/contracts').ProjectSidebarResult>(clients.b, 'project.sidebar', {});
        expect(result.projects.find((project) => project.summary.projectId === projectId)?.views?.find((view) => view.id === 'main')?.image).toEqual(
            image ?? undefined
        );
    });
});
