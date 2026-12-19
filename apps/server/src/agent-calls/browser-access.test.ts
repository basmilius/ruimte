import { expect, test } from 'bun:test';
import type { BrowserControlTarget } from '@ruimte/contracts';
import type { BrowserControlRecipient } from '../browser/control.ts';
import type { IndexedPlace } from '../projects/project-index.ts';
import { MCP_MAX_IMAGE_BYTES } from '../ruimte-mcp.ts';
import { agentBrowserAccess } from './browser-access.ts';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');

function fixture() {
    const active = {} as BrowserControlRecipient;
    const state = {
        caller: { projectId: 'own', folder: '/own', standing: 'node', canvasId: 'canvas' } as IndexedPlace | null,
        recipient: active as BrowserControlRecipient | null,
        duringDrive: () => {},
        image: PNG as Uint8Array | undefined
    };
    const seen: BrowserControlTarget[] = [];
    const driven: BrowserControlRecipient[] = [];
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
            return { state: null, text: 'page text', image: state.image };
        },
        isCurrent: (recipient) => state.recipient === recipient
    });
    return { access, state, active, seen, driven };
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

test('a late screenshot is refused even when the page was approved again', async () => {
    const { access, state } = fixture();
    state.duringDrive = () => {
        state.recipient = {} as BrowserControlRecipient;
    };
    await expect(access.shot({ caller: 'agent', current: () => true }, 'page')).rejects.toMatchObject({ code: 'browser-control-required' });
});

test('rejects a screenshot when the same project caller loses its token during capture', async () => {
    const { access, state } = fixture();
    let live = true;
    state.duringDrive = () => {
        live = false;
    };
    await expect(access.shot({ caller: 'agent', current: () => live }, 'page')).rejects.toMatchObject({ code: 'browser-control-required' });
});

test('a screenshot can only be taken by its exact request, once', async () => {
    const { access } = fixture();
    const session = { caller: 'agent', current: () => true };
    const transfer = await access.shot(session, 'page');
    expect(() => transfer.take({ ...session, caller: 'other-agent' })).toThrow();
    expect(() => transfer.take({ ...session, current: () => true })).toThrow();
    expect(transfer.take(session).data).toBe(PNG.toString('base64'));
    expect(() => transfer.take(session)).toThrow();
});

test.each(['revoked', 'replaced', 'caller left'] as const)('refuses delivery after capture when %s', async (change) => {
    const { access, state } = fixture();
    let live = true;
    const session = { caller: 'agent', current: () => live };
    const transfer = await access.shot(session, 'page');
    if (change === 'caller left') {
        live = false;
    } else {
        state.recipient = change === 'revoked' ? null : ({} as BrowserControlRecipient);
    }
    expect(() => transfer.take(session)).toThrow();
});

test('refuses missing, invalid, and oversized screenshots', async () => {
    const { access, state } = fixture();
    const session = { caller: 'agent', current: () => true };
    const oversized = new Uint8Array(MCP_MAX_IMAGE_BYTES + 1);
    oversized.set(PNG);
    for (const image of [undefined, new Uint8Array([0]), oversized]) {
        state.image = image;
        await expect(access.shot(session, 'page')).rejects.toMatchObject({ code: 'shot-failed' });
    }
});
