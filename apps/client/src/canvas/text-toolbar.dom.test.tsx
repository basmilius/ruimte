import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { ProjectCanvasView } from '@ruimte/contracts';
import { act } from 'react';
import { liveCanvas } from '@/state/canvas';
import { windowWorkspace } from '@/workspace/window';
import { openCanvasPage, type CanvasPage } from '../../testing/canvas-page';
import { clickOn, pressKey, until } from '../../testing/dom';
import { menuItem } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';

const MAIN: ProjectCanvasView = {
    kind: 'canvas',
    id: 'main',
    name: 'Main',
    nodes: [],
    texts: [{ id: 'title', x: 40, y: 40, text: 'Roadmap', size: 16 }],
    edges: [],
    layouts: []
};

let machine: FakeMachine;
let canvas: CanvasPage;

function text(): HTMLElement | null {
    return canvas.page.host.querySelector<HTMLElement>('[data-text-id="title"]');
}

function sizeButton(): HTMLElement | null {
    return canvas.page.host.querySelector<HTMLElement>('[role="toolbar"][aria-label="Text formatting"] button[aria-label="Size"]');
}

function sizeRows(): string[] {
    return [...document.querySelectorAll('[role="menuitemradio"]')].map((row) => row.textContent?.trim() ?? '');
}

beforeEach(async () => {
    machine = new FakeMachine();
    canvas = await openCanvasPage(machine, [MAIN], (host) => host.querySelector('[data-text-id="title"]') !== null);
    await act(async () => liveCanvas('main')!.select(['title']));
    await until(() => sizeButton() !== null);
});

afterEach(async () => {
    await canvas.close();
});

describe('the size of a canvas text', () => {
    test('draws the text at the size picked, up to 96 px, and saves that size', async () => {
        const size = 96;
        await clickOn(sizeButton());
        await until(() => sizeRows().length > 0);
        await clickOn(menuItem(`${size} px`, 'menuitemradio'));
        await until(() => text()?.style.fontSize === `${size}px`);

        expect(sizeButton()?.textContent).toContain(String(size));

        await act(async () => windowWorkspace()!.connection.projects.flush());
        const saved = machine
            .requests('project.save')
            .at(-1)
            ?.content.views.find((view) => view.id === 'main');

        expect(saved?.kind === 'canvas' ? saved.texts?.[0]?.size : null).toBe(size);
    });
});

describe('editing a canvas text', () => {
    test('leaves the Enter that accepts a word of an input method to that input method', async () => {
        await act(async () => liveCanvas('main')!.setEditingText('title'));
        await until(() => document.activeElement === text());

        await pressKey(text()!, 'Enter', { isComposing: true });
        await pressKey(text()!, 'Escape', { isComposing: true });
        expect(liveCanvas('main')!.editingTextId).toBe('title');

        await pressKey(text()!, 'Enter');
        expect(liveCanvas('main')!.editingTextId).toBeNull();
    });

    test('and emptying it takes it off, until an undo brings it back with its words', async () => {
        await act(async () => liveCanvas('main')!.setEditingText('title'));
        await until(() => document.activeElement === text());
        text()!.textContent = '';
        await pressKey(text()!, 'Escape');
        await until(() => text() === null);

        await act(async () => liveCanvas('main')!.undo());
        await until(() => text() !== null);

        expect(text()!.textContent).toBe('Roadmap');
    });
});
