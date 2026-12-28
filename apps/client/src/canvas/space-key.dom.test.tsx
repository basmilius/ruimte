import { afterEach, expect, test } from 'bun:test';
import type { ProjectView } from '@ruimte/contracts';
import { act } from 'react';
import { focusedCanvas } from '@/state/canvas';
import { isSpaceDown, releaseSpace } from '@/surface/canvas/space-pan';
import { mount, until, type Mounted } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const VIEWS: ProjectView[] = [
    {
        kind: 'canvas',
        id: 'board',
        name: 'Board',
        nodes: [{ id: 'talk', kind: 'chat', title: 'Talk', x: 0, y: 0, w: 640, h: 420 }],
        texts: [],
        edges: [],
        layouts: []
    },
    { kind: 'chat', id: 'chat', name: 'Chat', node: {} },
    { kind: 'drawing', id: 'sketch', name: 'Sketch' }
];

let page: Mounted;
let workspace: FakeWorkspace;

/* Presses Space with the keyboard on nothing in particular, and says whether the browser may page with it. */
async function spacePages(target: Element = document.body): Promise<boolean> {
    const event = new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true });
    await act(async () => {
        target.dispatchEvent(event);
    });

    return !event.defaultPrevented;
}

async function open(viewId: string): Promise<void> {
    workspace = await openFakeWorkspace(new FakeMachine(), { views: VIEWS }, { activeViewId: viewId, views: {} });
    page = mount();
    await page.renderApp();
    await until(() => page.host.querySelector(`[data-split-cell][data-view-id="${viewId}"]`) !== null);
}

afterEach(async () => {
    await act(async () => releaseSpace());
    await page.unmount();
    workspace.close();
});

test('Space pages through a chat view, and still turns a drag over a canvas beside it into a pan', async () => {
    await open('chat');

    expect(await spacePages()).toBe(true);
    expect(isSpaceDown()).toBe(true);
});

test('Space on a canvas pans, unless the content of a node has the keyboard', async () => {
    await open('board');
    await until(() => page.host.querySelector('[data-node-id="talk"]') !== null);

    expect(await spacePages()).toBe(false);

    await act(async () => focusedCanvas().getState().setBodyFocus('talk'));
    expect(await spacePages()).toBe(true);
});

test('Space on a drawing pans, and pages through a panel beside it that has the keyboard', async () => {
    await open('sketch');
    const panel = document.createElement('div');
    page.host.append(panel);

    expect(await spacePages()).toBe(false);
    expect(await spacePages(panel)).toBe(true);
});
