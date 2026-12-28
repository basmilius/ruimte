import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { DiagramDocument, ProjectCanvasView, ProjectNode } from '@ruimte/contracts';
import { act } from 'react';
import { liveCanvas } from '@/state/canvas';
import { TransportError } from '@/transport-api/transport';
import { openCanvasPage, type CanvasPage } from '../../../testing/canvas-page';
import { until } from '../../../testing/dom';
import { FakeMachine } from '../../../testing/fake-machine';

const GROUP: ProjectNode = { id: 'frame', kind: 'group', title: 'Frame', x: 0, y: 0, w: 800, h: 600 };
const FLOW: ProjectNode = { id: 'flow', kind: 'diagram', title: 'Flow', viewId: 'diagram-flow', x: 100, y: 100, w: 400, h: 300 };
const MAIN: ProjectCanvasView = { kind: 'canvas', id: 'main', name: 'Main', nodes: [GROUP, FLOW], texts: [], edges: [], layouts: [] };
const DIAGRAM = { kind: 'diagram', id: 'diagram-flow', name: 'Flow' } as unknown as ProjectCanvasView;

let machine: FakeMachine;
let canvas: CanvasPage | null;

function drawn(label: string, rev: number): DiagramDocument {
    return { version: 1, rev, meta: { title: 'Flow', direction: 'right' }, nodes: [{ id: 'only', label }], groups: [], edges: [] };
}

function text(): string {
    return canvas?.page.host.querySelector('[data-node-id="flow"]')?.textContent ?? '';
}

async function open(): Promise<void> {
    canvas = await openCanvasPage(machine, [MAIN, DIAGRAM], FLOW.id);
    await act(async () => {
        liveCanvas('main')!.setViewport({ w: 1280, h: 800 });
        liveCanvas('main')!.setCamera({ x: 0, y: 0, zoom: 1 });
    });
}

beforeEach(() => {
    machine = new FakeMachine();
    canvas = null;
});

afterEach(() => canvas?.close());

describe('a diagram node', () => {
    test('shows what its view became while the group around it was collapsed', async () => {
        machine.answer('diagram.open', () => ({ document: drawn('Before', 1) }));
        await open();
        await until(() => text().includes('Before'));

        await act(async () => liveCanvas('main')!.toggleCollapse(GROUP.id));
        await until(() => canvas!.page.host.querySelector('[data-node-id="flow"]') === null);
        machine.answer('diagram.open', () => ({ document: drawn('After', 2) }));
        await act(async () => machine.emit('diagram.changed', { projectId: 'project-atlas', viewId: DIAGRAM.id, document: drawn('After', 2) }));
        await act(async () => liveCanvas('main')!.toggleCollapse(GROUP.id));

        await until(() => text().includes('After'));
    });

    test('reads its view again once a link that dropped under the read is back', async () => {
        machine.answer('diagram.open', () => {
            throw new TransportError('disconnected', 'The link dropped');
        });
        await open();
        await until(() => machine.requests('diagram.open').length > 0);
        expect(text()).not.toContain('This diagram was removed.');

        machine.answer('diagram.open', () => ({ document: drawn('Back', 1) }));
        await act(async () => machine.drop());
        await act(async () => machine.reopen());

        await until(() => text().includes('Back'));
    });

    test('says its view was removed only when the machine says there is no such view', async () => {
        machine.answer('diagram.open', () => {
            throw new TransportError('timeout', 'No answer');
        });
        await open();
        await until(() => text().includes('This diagram could not be read.'));
        expect(text()).not.toContain('This diagram was removed.');

        machine.answer('diagram.open', () => {
            throw new TransportError('diagram-not-found', 'No such view');
        });
        await act(async () => machine.drop());
        await act(async () => machine.reopen());

        await until(() => text().includes('This diagram was removed.'));
    });
});
