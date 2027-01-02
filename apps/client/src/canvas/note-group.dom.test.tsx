import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { ProjectCanvasView, ProjectNode } from '@ruimte/contracts';
import { act } from 'react';
import { setNotePreviewLocked } from '@/canvas/note-previews';
import { liveCanvas } from '@/state/canvas';
import { frameOf, menuItem, openCanvasPage, openContextMenu, type CanvasPage } from '../../testing/canvas-page';
import { clickOn, openSubmenu, until } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';

const TEAM: ProjectNode = { id: 'team', kind: 'group', title: 'Team', x: 0, y: 0, w: 800, h: 600 };
const PLAN: ProjectNode = { id: 'plan', kind: 'note', title: 'Plan', body: '# Plan\n\nShip it', x: 1000, y: 0, w: 400, h: 320 };
const MAIN: ProjectCanvasView = { kind: 'canvas', id: 'main', name: 'Main', nodes: [TEAM, PLAN], texts: [], edges: [], layouts: [] };
const LOCKS_KEY = 'ruimte.canvas.notePreviews';

let machine: FakeMachine;
let canvas: CanvasPage;

function lockButton(): HTMLElement | null {
    return frameOf(canvas, PLAN.id).querySelector<HTMLElement>('header button[aria-label="Lock to preview"], header button[aria-label="Unlock to edit"]');
}

function editor(): HTMLTextAreaElement | null {
    return frameOf(canvas, PLAN.id).querySelector('textarea');
}

beforeEach(async () => {
    machine = new FakeMachine();
    canvas = await openCanvasPage(machine, [MAIN], PLAN.id);
    await act(async () => {
        liveCanvas('main')!.setViewport({ w: 1280, h: 800 });
        liveCanvas('main')!.setCamera({ x: 0, y: 0, zoom: 1 });
    });
});

afterEach(async () => {
    // Before the close: without a project there is no lock to take away.
    await act(async () => setNotePreviewLocked(PLAN.id, false));
    await canvas.close();
    localStorage.removeItem(LOCKS_KEY);
});

describe('a right-click inside a group', () => {
    test('adds a node under New node at the click, which puts it in the group', async () => {
        await openContextMenu(frameOf(canvas, TEAM.id), { x: 300, y: 240 });
        await openSubmenu('New node');
        await clickOn(menuItem('Note'));
        await until(() => Object.keys(liveCanvas('main')!.nodes).length === 3);
        const added = Object.values(liveCanvas('main')!.nodes).find((node) => node.id !== TEAM.id && node.id !== PLAN.id)!;
        expect(added.kind).toBe('note');
        expect(added.x + added.w / 2).toBeGreaterThan(TEAM.x);
        expect(added.x + added.w / 2).toBeLessThan(TEAM.x + TEAM.w);
        expect(added.y + added.h / 2).toBeGreaterThan(TEAM.y);
        expect(added.y + added.h / 2).toBeLessThan(TEAM.y + TEAM.h);
    });

    test('offers no New node on a note', async () => {
        await openContextMenu(frameOf(canvas, PLAN.id));
        expect(menuItem('New node')).toBeNull();
    });
});

describe('a note locked to its preview', () => {
    test('stays rendered with the focus and maximized, and turns into the editor once unlocked', async () => {
        await clickOn(lockButton());
        expect(lockButton()?.getAttribute('aria-label')).toBe('Unlock to edit');
        await act(async () => liveCanvas('main')!.activateNode(PLAN.id));
        expect(editor()).toBeNull();
        expect(frameOf(canvas, PLAN.id).querySelector('h1')?.textContent).toBe('Plan');
        await act(async () => liveCanvas('main')!.toggleMaximizedNode(PLAN.id));
        expect(editor()).toBeNull();
        await clickOn(lockButton());
        await until(() => editor() !== null);
        expect(lockButton()?.getAttribute('aria-label')).toBe('Lock to preview');
    });

    test('follows a lock that another window of the project wrote', async () => {
        await clickOn(lockButton());
        const locked = localStorage.getItem(LOCKS_KEY)!;
        await clickOn(lockButton());
        expect(lockButton()?.getAttribute('aria-label')).toBe('Lock to preview');

        localStorage.setItem(LOCKS_KEY, locked);
        await act(async () => window.dispatchEvent(new StorageEvent('storage', { key: LOCKS_KEY })));
        expect(lockButton()?.getAttribute('aria-label')).toBe('Unlock to edit');
    });
});

describe('the menu of a note that is being written', () => {
    const { clipboard } = navigator;
    const body = (): string | undefined => liveCanvas('main')!.nodes[PLAN.id]?.body;

    function useClipboard(fake: Partial<Clipboard>): void {
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: fake });
    }

    beforeEach(async () => {
        await act(async () => liveCanvas('main')!.activateNode(PLAN.id));
        await until(() => editor() !== null);
        editor()!.setSelectionRange(2, 6);
        await openContextMenu(editor()!);
    });

    afterEach(() => useClipboard(clipboard));

    test('keeps the text a cut could not put on the clipboard', async () => {
        useClipboard({ writeText: () => Promise.reject(new Error('denied')) });
        await clickOn(menuItem('Cut'));
        expect(body()).toBe(PLAN.body);
    });

    test('takes the text a cut did put on the clipboard', async () => {
        useClipboard({ writeText: async () => undefined });
        await clickOn(menuItem('Cut'));
        await until(() => body() === '# \n\nShip it');
    });

    test('pastes nothing over a note that changed while the clipboard was asked', async () => {
        const asked = Promise.withResolvers<string>();
        useClipboard({ readText: () => asked.promise });
        await clickOn(menuItem('Paste'));
        await act(async () => {
            liveCanvas('main')!.updateNode(PLAN.id, { body: 'Rewritten' });
            asked.resolve('pasted');
        });
        expect(body()).toBe('Rewritten');
    });
});
