import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { resolveStoredPath, type ProjectCanvasView, type ProjectNode } from '@ruimte/contracts';
import { act } from 'react';
import { useHtmlSnapshots } from '@/files/html-snapshots';
import { canvasOfNode } from '@/state/canvas';
import { useEndpoints } from '@/state/endpoints';
import { endpointKey } from '@/state/keys';
import { useProject } from '@/state/project';
import { useSettings } from '@/state/settings';
import { openCanvasPage, type CanvasPage } from '../../../testing/canvas-page';
import { until } from '../../../testing/dom';
import { FakeMachine } from '../../../testing/fake-machine';

const HTML = '<!doctype html><title>Home</title><p>Home</p>';
const FILE: ProjectNode = { id: 'home', kind: 'file', title: 'home.html', path: 'screens/home.html', x: 0, y: 0, w: 640, h: 480 };
const MAIN: ProjectCanvasView = { kind: 'canvas', id: 'main', name: 'Main', nodes: [FILE], texts: [], edges: [], layouts: [] };

let machine: FakeMachine;
let canvas: CanvasPage;

function node(): Element | null {
    return canvas.page.host.querySelector(`[data-node-id="${FILE.id}"]`);
}

function picture(): HTMLImageElement | null {
    return node()?.querySelector('[role="img"] img') ?? null;
}

function namePlate(): Element | null {
    return [...(node()?.querySelectorAll('[aria-hidden="true"]') ?? [])].find((element) => element.textContent === 'home.html') ?? null;
}

async function keepPicture(url: string): Promise<void> {
    const path = resolveStoredPath(useProject.getState().current?.folder ?? null, FILE.path!)!;
    const key = endpointKey(useEndpoints.getState().activeId, path);
    await act(async () => useHtmlSnapshots.setState({ byKey: { [key]: url } }));
}

beforeEach(async () => {
    machine = new FakeMachine();
    machine.answer('fs.read', () => ({ kind: 'text', text: HTML, encoding: 'utf-8', size: HTML.length, mtime: 1, language: 'html' }) as never);
    useSettings.setState({ canvasRenderDistance: 'standard' });
    canvas = await openCanvasPage(machine, [MAIN], FILE.id);
    await act(async () => {
        canvasOfNode(FILE.id)!.getState().setViewport({ w: 1280, h: 800 });
        canvasOfNode(FILE.id)!.getState().setCamera({ x: 0, y: 0, zoom: 0.3 });
    });
});

afterEach(async () => {
    await canvas.close();
    useHtmlSnapshots.setState({ byKey: {} });
    useSettings.setState({ canvasRenderDistance: 'standard' });
});

describe('the plate of an HTML file past the render distance', () => {
    test('shows the last picture of its preview, marked as not live', async () => {
        await keepPicture('blob:home');
        await until(() => picture() !== null);
        expect(picture()?.getAttribute('src')).toBe('blob:home');
        expect(node()?.querySelector('[role="img"]')?.getAttribute('aria-label')).toBe('Last picture of the file, not live');
    });

    test('without a picture shows the name of the file', async () => {
        await until(() => namePlate() !== null);
        expect(picture()).toBeNull();
    });
});
