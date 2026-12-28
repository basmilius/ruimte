import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { DiagramDocument, ProjectView } from '@ruimte/contracts';
import { act } from 'react';
import { liveDiagram } from '@/state/diagram';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { buttonWithText, menuItem } from '../../testing/dom-helpers';
import { contributeExportRow, openExportMenu } from '../../testing/export-menu';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const FLOW: ProjectView = { kind: 'diagram', id: 'diagram-flow', name: 'Flow' };
const EMPTY: DiagramDocument = { version: 1, rev: 2, meta: { title: 'Flow', direction: 'right' }, nodes: [], groups: [], edges: [] };
const EMPTY_HINT = 'Boxes and lines for architecture and flows.';

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;

function labels(): string[] {
    return [...page.host.querySelectorAll('svg[role="img"] text')].map((text) => text.textContent ?? '');
}

async function announceDiagram(): Promise<void> {
    await act(async () => {
        machine.emit('diagram.changed', {
            projectId: 'project-atlas',
            viewId: FLOW.id,
            document: { ...EMPTY, rev: 3, nodes: [{ id: 'only', label: 'From the agent' }] }
        });
    });
    await until(() => labels().includes('From the agent'));
}

beforeEach(async () => {
    machine = new FakeMachine();
    machine.answer('diagram.open', () => ({ document: EMPTY }));
    machine.answer('diagram.save', ({ baseRev }) => ({ rev: baseRev + 1 }));
    workspace = await openFakeWorkspace(machine, { views: [FLOW] }, { activeViewId: FLOW.id, views: {} });
    page = mount();
    await page.renderApp();
    await until(() => machine.requests('diagram.open').length > 0 && page.host.textContent?.includes(EMPTY_HINT) === true);
});

afterEach(async () => {
    await page.unmount();
    workspace.close();
});

describe('a diagram view', () => {
    test('opens the diagram it names and offers a start for an empty one', () => {
        expect(machine.requests('diagram.open')[0]).toEqual({ projectId: 'project-atlas', viewId: FLOW.id });
        expect(page.host.querySelector('svg[role="img"]')?.getAttribute('aria-label')).toBe('Flow');
        expect(buttonWithText('Ask an agent', page.host)).not.toBeNull();
    });

    test('a diagram the machine announces is drawn in place of the empty one', async () => {
        await announceDiagram();
        expect(page.host.textContent).not.toContain(EMPTY_HINT);
        expect(machine.requests('diagram.save')).toEqual([]);
    });
});

describe('the pointer on a node of a diagram', () => {
    let captured: number[];

    const surface = (): HTMLElement => page.host.querySelector<HTMLElement>('.canvas-ground.touch-none')!;

    const node = (): Element => page.host.querySelector('[data-diagram-node="only"]')!;

    const position = (): readonly [number, number] | undefined => liveDiagram(FLOW.id)!.content.nodes[0]!.pos;

    /* Chromium sends every event of a captured pointer, and the clicks built from it, to the capturing element. */
    const send = async (type: string, x: number, options: PointerEventInit = {}, target = captured.length > 0 ? surface() : node()): Promise<void> => {
        await act(async () => {
            target.dispatchEvent(
                new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: 1, pointerId: 1, clientX: x, clientY: 0, ...options })
            );
        });
    };

    const leave = async (x: number): Promise<void> => send('pointerout', x, { relatedTarget: document.body }, node());

    beforeEach(async () => {
        await announceDiagram();
        captured = [];
        surface().setPointerCapture = (pointerId) => void captured.push(pointerId);
        await act(async () => liveDiagram(FLOW.id)!.setCamera({ x: 0, y: 0, zoom: 1 }));
    });

    test('a double-click opens its name to be typed over', async () => {
        for (let press = 0; press < 2; press++) {
            await send('pointerdown', 10);
            await send('pointerup', 10, { buttons: 0 });
        }
        await act(async () => {
            (captured.length > 0 ? surface() : node()).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
        });

        expect(page.host.querySelector<HTMLInputElement>('input[aria-label]')?.value).toBe('From the agent');
    });

    test('a drag that leaves the view before it counts as one still moves the node, and ends with the release out there', async () => {
        await send('pointerdown', 10);
        await leave(11);
        expect(captured).toEqual([1]);

        await send('pointermove', 210);
        const moved = position();
        expect(moved).toBeDefined();

        await send('pointerup', 210, { buttons: 0 });
        await send('pointermove', 410, { buttons: 0 });
        expect(position()).toEqual(moved!);
    });

    test('a release the view never heard ends the drag at the next move', async () => {
        await send('pointerdown', 10);
        await send('pointermove', 210, { buttons: 0 });
        await send('pointermove', 410);

        expect(position()).toBeUndefined();
    });
});

describe('what an extension adds to the export menu of a diagram', () => {
    const ran = contributeExportRow();

    test('stands there with the diagram as its target, and an item of the view menu does not', async () => {
        await announceDiagram();
        await openExportMenu(page.host);

        expect(menuItem('Translate the view')).toBeNull();

        await clickOn(menuItem('Export to PDF'));
        expect(ran).toEqual([{ id: FLOW.id, kind: 'diagram' }]);
    });

    test('is not there for an empty diagram, and leaves no line behind', async () => {
        await openExportMenu(page.host);

        expect(menuItem('Export to PDF')).toBeNull();
        expect(document.querySelectorAll('[role="menu"] [role="separator"]')).toHaveLength(0);
    });
});
