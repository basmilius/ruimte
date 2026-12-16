import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BYTES_CHUNK_MAX } from '@ruimte/contracts';
import { readBytes } from '../bytes/read-bytes.ts';
import { readServedFile } from '../fs/read.ts';
import { handleProjectRequest, PROJECTS_PATH } from './icon-route.ts';
import { projectOverlays } from './overlays.ts';
import { projectLinks } from './project-file-test-helpers.ts';
import { ProjectStore } from './project-store.ts';
import { digestOf, viewIconPathOf } from './view-icons.ts';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');

// What the desktop app on this machine presents; a loopback address alone gets nothing.
const LOCAL_SECRET = 'the-local-secret';
const OPTIONS = { localSecret: LOCAL_SECRET, tickets: { ticketAccess: async () => null } };

let root: string;
let folder: string;
let store: ProjectStore;
let projectId: string;

function ask(path: string, remote = '127.0.0.1', init?: RequestInit): Promise<Response> {
    const url = new URL(`http://127.0.0.1:4210${path}`);
    return handleProjectRequest(new Request(url, asLocal(init)), url, remote, OPTIONS, store);
}
// Every request below carries the local secret unless a test says otherwise, the way the desktop app's does.
function asLocal(init?: RequestInit): RequestInit {
    return {
        ...init,
        headers: { authorization: `Bearer ${LOCAL_SECRET}`, ...(init?.headers as Record<string, string>) }
    };
}

beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'ruimte-icon-route-'));
    folder = join(root, 'repo');
    await mkdir(join(folder, '.ruimte'), { recursive: true });
    await writeFile(join(folder, '.ruimte', 'icon.png'), PNG);
    store = new ProjectStore(join(root, 'home'), projectLinks(), projectOverlays(join(root, 'home')));
    projectId = (await store.openProject({ folder })).summary.projectId;
});

afterEach(async () => {
    store.closeAll();
    await rm(root, { recursive: true, force: true });
});

describe('the icon route', () => {
    test('a loopback address without a credential gets nothing', async () => {
        const url = new URL(`http://127.0.0.1:4210${PROJECTS_PATH}/${projectId}/icon?v=1`);
        expect((await handleProjectRequest(new Request(url), url, '127.0.0.1', OPTIONS, store)).status).toBe(401);
    });

    test('serves the icon of the folder to the local secret, to be shown inline', async () => {
        const response = await ask(`${PROJECTS_PATH}/${projectId}/icon?v=1`);
        expect(response.status).toBe(200);
        expect(response.headers.get('content-type')).toBe('image/png');
        expect(response.headers.get('content-disposition')).toBe('inline');
        expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array(PNG));
    });

    test('serves an SVG icon as one, which is what gives it its policy', async () => {
        await rm(join(folder, '.ruimte', 'icon.png'));
        await writeFile(join(folder, '.ruimte', 'icon.svg'), SVG);
        // A fresh open re-reads the folder, the way `project.open` does for a client.
        await store.openProject({ projectId });

        expect((await ask(`${PROJECTS_PATH}/${projectId}/icon?v=1`)).headers.get('content-type')).toBe('image/svg+xml');
    });

    test('serves the dark variant only when it is asked for', async () => {
        await writeFile(join(folder, '.ruimte', 'icon_dark.png'), Buffer.concat([PNG, Buffer.from([0x7f])]));
        await store.openProject({ projectId });

        const light = await ask(`${PROJECTS_PATH}/${projectId}/icon?v=1`);
        const dark = await ask(`${PROJECTS_PATH}/${projectId}/icon?v=1&theme=dark`);
        expect((await light.arrayBuffer()).byteLength).toBe(PNG.length);
        expect((await dark.arrayBuffer()).byteLength).toBe(PNG.length + 1);
    });

    test('a folder swapped for a symlink out of the project since the icon was found serves nothing', async () => {
        expect((await ask(`${PROJECTS_PATH}/${projectId}/icon?v=1`)).status).toBe(200);
        const outside = join(root, 'outside');
        await mkdir(outside);
        await writeFile(join(outside, 'icon.png'), Buffer.concat([PNG, Buffer.from('secret')]));
        await rename(join(folder, '.ruimte'), join(folder, '.ruimte-moved'));
        await symlink(outside, join(folder, '.ruimte'));

        expect((await ask(`${PROJECTS_PATH}/${projectId}/icon?v=1`)).status).toBe(404);
    });

    test('answers 404 for another path and a project with no image', async () => {
        expect((await ask(`${PROJECTS_PATH}/${projectId}`)).status).toBe(404);
        expect((await ask(`${PROJECTS_PATH}/${projectId}/canvas`)).status).toBe(404);
        expect((await ask(`${PROJECTS_PATH}/nosuchproject/icon`)).status).toBe(404);

        await rm(join(folder, '.ruimte', 'icon.png'));
        await store.openProject({ projectId });
        expect((await ask(`${PROJECTS_PATH}/${projectId}/icon?v=1`)).status).toBe(404);
    });
});

describe('the icon of a view', () => {
    const LIGHT = Buffer.concat([PNG, Buffer.from('light')]);
    const DARK = Buffer.concat([PNG, Buffer.from('dark')]);
    let viewPath: string;

    beforeEach(async () => {
        await store.save(projectId, 0, {
            name: 'repo',
            color: '#123456',
            views: [{ kind: 'canvas', id: 'main', name: 'Main', nodes: [], texts: [], edges: [], layouts: [] }]
        });
        await store.setViewImage({ projectId, viewId: 'main', rev: 1, variant: 'light', image: { mime: 'image/png', base64: LIGHT.toString('base64') } });
        viewPath = `${PROJECTS_PATH}/${projectId}/views/main/icon`;
    });

    async function overTheChannel(theme: 'light' | 'dark', version: string): Promise<Uint8Array> {
        const sources = {
            attachment: async () => null,
            projectIcon: async () => null,
            file: readServedFile,
            viewIcon: (id: string, viewId: string, wanted: 'light' | 'dark', asked: string) => store.viewIconBytes(id, viewId, wanted, asked)
        };
        const piece = await readBytes(
            sources,
            { resource: { kind: 'viewIcon', projectId, viewId: 'main', theme, version }, offset: 0, length: BYTES_CHUNK_MAX },
            'client'
        );
        return piece.bytes;
    }

    test('a loopback address without a credential gets nothing', async () => {
        const url = new URL(`http://127.0.0.1:4210${viewPath}?v=${digestOf(LIGHT)}`);
        expect((await handleProjectRequest(new Request(url), url, '127.0.0.1', OPTIONS, store)).status).toBe(401);
    });

    test('serves the same bytes over HTTP and the direct channel, cached for good', async () => {
        const response = await ask(`${viewPath}?v=${digestOf(LIGHT)}`);
        expect(response.status).toBe(200);
        expect(response.headers.get('content-type')).toBe('image/png');
        expect(response.headers.get('cache-control')).toContain('immutable');
        expect(response.headers.get('x-content-type-options')).toBe('nosniff');
        const overHttp = new Uint8Array(await response.arrayBuffer());
        expect(overHttp).toEqual(new Uint8Array(LIGHT));
        expect(await overTheChannel('light', digestOf(LIGHT))).toEqual(overHttp);
    });

    test('a wrong version, another view and a view without an image answer 404', async () => {
        expect((await ask(`${viewPath}?v=${digestOf(DARK)}`)).status).toBe(404);
        expect((await ask(`${viewPath}`)).status).toBe(404);
        expect((await ask(`${PROJECTS_PATH}/${projectId}/views/other/icon?v=${digestOf(LIGHT)}`)).status).toBe(404);
        expect((await ask(`${PROJECTS_PATH}/${projectId}/views/main?v=${digestOf(LIGHT)}`)).status).toBe(404);
        await expect(overTheChannel('light', digestOf(DARK))).rejects.toMatchObject({ code: 'not-found' });
    });

    test('the dark theme gets its own variant, and the light one without it', async () => {
        expect((await ask(`${viewPath}?v=${digestOf(LIGHT)}&theme=dark`)).status).toBe(200);
        await store.setViewImage({ projectId, viewId: 'main', rev: 2, variant: 'dark', image: { mime: 'image/png', base64: DARK.toString('base64') } });
        const dark = await ask(`${viewPath}?v=${digestOf(DARK)}&theme=dark`);
        expect(new Uint8Array(await dark.arrayBuffer())).toEqual(new Uint8Array(DARK));
        expect(await overTheChannel('dark', digestOf(DARK))).toEqual(new Uint8Array(DARK));
        expect((await ask(`${viewPath}?v=${digestOf(LIGHT)}`)).status).toBe(200);
    });

    test('a file replaced outside Ruimte under the digest is served by neither', async () => {
        await writeFile(viewIconPathOf(join(folder, '.ruimte', 'project.json'), 'private', { digest: digestOf(LIGHT), ext: 'png' }), DARK);
        expect((await ask(`${viewPath}?v=${digestOf(LIGHT)}`)).status).toBe(404);
        await expect(overTheChannel('light', digestOf(LIGHT))).rejects.toMatchObject({ code: 'not-found' });
    });
});
