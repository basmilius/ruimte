import { expect, test } from 'bun:test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { BrowserControlTarget, ProjectBrowserView } from '@ruimte/contracts';
import { AuthStore } from '../auth/auth-store.ts';
import { BrowserControlStore } from '../browser/control-store.ts';
import { NodeLifecycle } from '../node-lifecycle.ts';
import { projectOverlays } from '../projects/overlays.ts';
import { projectLinks } from '../projects/project-file-test-helpers.ts';
import { ProjectStore } from '../projects/project-store.ts';
import { tempHomes } from '../temp-home-test-helpers.ts';
import type { ClientConnection } from '../wire.ts';
import { wireBrowserControl } from './browser-control.ts';

const newHome = tempHomes('ruimte-browser-control-wiring-');

test('looks up the real project and revokes permission when its browser view changes share status', async () => {
    const root = await newHome();
    const home = join(root, 'home');
    const folder = join(root, 'project');
    await mkdir(folder);
    const store = new ProjectStore(home, projectLinks(), projectOverlays(home));
    try {
        const opened = await store.openProject({ folder });
        const projectId = opened.summary.projectId;
        const view: ProjectBrowserView = { kind: 'browser', id: 'browser', name: 'Browser', url: 'https://example.test' };
        const target: BrowserControlTarget = { projectId, kind: 'view', id: view.id };
        const desktop: ClientConnection = { id: 'desktop', access: { sessionId: null, reachability: 'loopback', desktop: true }, send() {} };
        const lifecycle = new NodeLifecycle();
        let placed = Promise.resolve();
        store.index.onPlaces = (id, ids) => {
            placed = lifecycle.places(id, ids);
        };
        const control = await wireBrowserControl(home, 'machine', new AuthStore(home), store, lifecycle);
        const disconnect = control.connect(desktop, () => {});
        const identity = { version: 1, target, pageId: 'guest', route: 'local', partition: 'persist:ruimte' } as const;

        await expect(control.hold(desktop, view.id, identity)).rejects.toMatchObject({ code: 'forbidden' });
        store.hold(desktop.id, projectId, { startsLaunches: false });
        await expect(control.hold(desktop, view.id, identity)).rejects.toMatchObject({ code: 'forbidden' });
        const current = await store.read(projectId);
        const updated = { ...current, views: [...current.views, view] };
        const rev = await store.save(projectId, opened.document.rev, updated, []);
        await placed;
        await control.hold(desktop, view.id, identity);
        await control.set(desktop, { version: 1, enabled: true, target, pageId: identity.pageId, route: identity.route, expectedGeneration: null });
        expect(await control.recipient(target)).not.toBeNull();

        await store.save(projectId, rev, updated, [view.id]);
        await placed;
        expect(await control.recipient(target)).toBeNull();
        expect(await new BrowserControlStore(home, 'machine').load()).toEqual([]);
        disconnect();
    } finally {
        store.closeAll();
    }
});
