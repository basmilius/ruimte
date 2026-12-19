import { expect, test } from 'bun:test';
import type { BrowserControlTarget } from '@ruimte/contracts';
import type { BrowserControlRecipient } from '../browser/control.ts';
import type { IndexedPlace } from '../projects/project-index.ts';
import { agentBrowserAccess } from './browser-access.ts';

function fixture() {
    const active = {} as BrowserControlRecipient;
    const state = {
        caller: { projectId: 'own', folder: '/own', standing: 'node', canvasId: 'canvas' } as IndexedPlace | null,
        recipient: active as BrowserControlRecipient | null,
        duringDrive: () => {},
        duringWrite: () => {}
    };
    const seen: BrowserControlTarget[] = [];
    const driven: BrowserControlRecipient[] = [];
    const discarded: string[] = [];
    const access = agentBrowserAccess({
        sessionPlace: () => state.caller,
        locate: (id) => ({ projectId: id === 'foreign' ? 'other' : 'own', folder: '/own', standing: 'view', canvasId: null }),
        recipient: async (target) => {
            seen.push(target);
            return state.recipient;
        },
        drive: async (_target, _action, recipient) => {
            driven.push(recipient);
            state.duringDrive();
            return { state: null, text: 'page text', image: new Uint8Array([0]) };
        },
        writeShot: async () => {
            state.duringWrite();
            return '/shot.png';
        },
        discardShot: async (path) => {
            discarded.push(path);
        }
    });
    return { access, state, active, seen, driven, discarded };
}

test('refuses foreign targets, crossed projects and a caller with no session before looking up consent', async () => {
    const { access, state, seen, driven } = fixture();
    await expect(access.drive('agent', undefined, 'foreign', { kind: 'text' })).rejects.toMatchObject({ code: 'browser-control-required' });
    await expect(access.drive('agent', 'other', 'page', { kind: 'text' })).rejects.toMatchObject({ code: 'browser-control-required' });
    state.caller = null;
    await expect(access.drive('agent', 'own', 'page', { kind: 'text' })).rejects.toMatchObject({ code: 'browser-control-required' });
    expect(seen).toEqual([]);
    expect(driven).toEqual([]);
});

test('sends the authorized binding and refuses its result after replacement', async () => {
    const { access, state, active, seen, driven } = fixture();
    state.duringDrive = () => {
        state.recipient = {} as BrowserControlRecipient;
    };
    await expect(access.drive('agent', undefined, 'page', { kind: 'text' })).rejects.toMatchObject({ code: 'browser-control-required' });
    expect(seen[0]).toEqual({ projectId: 'own', id: 'page', kind: 'view' });
    expect(driven).toHaveLength(1);
    expect(driven[0]).toBe(active);
});

test('discards the screenshot if the page is revoked while its file is written', async () => {
    const { access, state, discarded } = fixture();
    state.duringWrite = () => {
        state.recipient = null;
    };
    await expect(access.shot('agent', 'own', 'page')).rejects.toMatchObject({ code: 'browser-control-required' });
    expect(discarded).toEqual(['/shot.png']);
});
