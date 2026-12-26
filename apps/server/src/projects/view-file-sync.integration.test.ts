import { expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ServerFrame } from '@ruimte/contracts';
import { connectionHostOf, serveConnections } from '../connection-test-helpers.ts';
import { Dispatcher } from '../dispatcher.ts';
import { diagramArea } from '../handlers/diagram.ts';
import { drawingArea } from '../handlers/drawing.ts';
import { OWNER } from '../handlers/test-helpers.ts';
import { viewFileStores } from './project-file-test-helpers.ts';
import type { ProjectStore } from './project-store.ts';

class Peer {
    readonly socket: WebSocket;
    readonly frames: ServerFrame[] = [];
    private readonly waiters = new Map<string, (frame: ServerFrame) => void>();
    private sequence = 0;

    constructor(socket: WebSocket) {
        this.socket = socket;
        socket.addEventListener('message', ({ data }) => {
            const frame = JSON.parse(String(data)) as ServerFrame;
            this.frames.push(frame);
            const key = 'type' in frame ? frame.event : frame.id;
            if (key) {
                this.waiters.get(key)?.(frame);
                this.waiters.delete(key);
            }
        });
    }

    request(type: string, payload: unknown): Promise<ServerFrame> {
        const id = `${++this.sequence}`;
        const reply = new Promise<ServerFrame>((resolve) => {
            this.waiters.set(id, resolve);
        });
        this.socket.send(JSON.stringify({ id, type, payload }));
        return reply;
    }

    changed(event: string): Promise<ServerFrame> {
        return new Promise((resolve) => {
            this.waiters.set(event, resolve);
        });
    }
}

for (const kind of ['drawing', 'diagram'] as const) {
    test(`${kind} saves cross two real sockets without a writer echo`, async () => {
        const root = await mkdtemp(join(tmpdir(), 'ruimte-view-sockets-'));
        let projects: ProjectStore | undefined;
        let server: ReturnType<typeof serveConnections> | undefined;
        const peers: Peer[] = [];
        try {
            const folder = join(root, 'repo');
            await mkdir(folder);
            const stores = viewFileStores(join(root, 'home'));
            const { watch, drawings, diagrams } = stores;
            projects = stores.projects;
            const projectId = (await projects.openProject({ folder })).summary.projectId;
            await projects.save(projectId, 0, { name: 'repo', color: '#353e53', views: [{ kind, id: 'view', name: 'View' }] });
            const dispatcher = new Dispatcher();
            drawingArea({ store: drawings }).handlers?.(dispatcher);
            diagramArea({ store: diagrams }).handlers?.(dispatcher);
            dispatcher.register('server.hello', () => ({ version: 'test', platform: 'test', home: root }));
            server = serveConnections(connectionHostOf(dispatcher, [{ name: 'projects', sources: [projects, drawings, diagrams] }]), OWNER);
            for (let i = 0; i < 2; i++) {
                const socket = new WebSocket(server.url);
                peers.push(new Peer(socket));
                await new Promise<void>((resolve, reject) => {
                    socket.addEventListener('open', () => resolve(), { once: true });
                    socket.addEventListener('error', () => reject(new Error('The local test socket did not open')), { once: true });
                });
            }
            const [writer, reader] = peers as [Peer, Peer];
            for (const peer of peers) {
                expect(await peer.request(`${kind}.open`, { projectId, viewId: 'view' })).toMatchObject({ ok: true });
            }
            const changed = reader.changed(`${kind}.changed`);
            const content =
                kind === 'drawing'
                    ? { elements: [{ kind: 'rect', id: 'new', x: 0, y: 0, w: 100, h: 60, stroke: 'ink', strokeWidth: 2, seed: 1 }] }
                    : { meta: { title: '', direction: 'right' }, nodes: [{ id: 'new', label: 'New' }], groups: [], edges: [] };
            expect(await writer.request(`${kind}.save`, { projectId, viewId: 'view', baseRev: 0, content })).toMatchObject({ ok: true, result: { rev: 1 } });
            expect(await changed).toMatchObject({
                type: 'event',
                event: `${kind}.changed`,
                payload: { projectId, viewId: 'view', document: { rev: 1, ...content } }
            });
            await watch.settle();
            await Promise.all(peers.map((peer) => peer.request('server.hello', {})));
            // Opening and saving the project publish its summary to every client without awaiting it, so it lands before or after the sockets connect.
            const events = (peer: Peer) => peer.frames.filter((frame) => 'type' in frame && frame.event !== 'project.summary');
            expect(events(writer)).toEqual([]);
            expect(events(reader)).toHaveLength(1);
        } finally {
            peers.forEach((peer) => peer.socket.close());
            try {
                await server?.stop();
            } finally {
                projects?.closeAll();
                await rm(root, { recursive: true, force: true });
            }
        }
    });
}
