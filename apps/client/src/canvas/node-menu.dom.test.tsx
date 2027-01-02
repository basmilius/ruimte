import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { NODE_ACCENT_COLORS, type ProjectCanvasView, type ProjectNode } from '@ruimte/contracts';
import { act } from 'react';
import { useDocument } from '@/state/document';
import { useUi } from '@/state/ui';
import { windowWorkspace } from '@/workspace/window';
import { frameOf, menuItem, openCanvasPage, openContextMenu, savedNodes, type CanvasPage } from '../../testing/canvas-page';
import { chatInfoOf } from '../../testing/chat-info';
import { clickOn, openSubmenu, pressKey, until } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { fakeProvider } from '../../testing/fake-provider';

const CLAUDE = fakeProvider('claude', 'Claude Code', { version: '2.1.0', resumeCommand: 'claude --resume {id}' });

const CHAT: ProjectNode = { id: 'fresh-chat', kind: 'chat', provider: 'claude', x: 0, y: 0, w: 480, h: 520 } as ProjectNode;
// A note from before Color covered notes: its old blue paper over an accent nothing painted.
const OLD_NOTE: ProjectNode = {
    id: 'old-note',
    kind: 'note',
    title: 'Old note',
    x: 600,
    y: 0,
    w: 240,
    h: 160,
    body: 'Buy milk',
    color: 'blue',
    accent: 'red'
} as ProjectNode;
const MAIN: ProjectCanvasView = { kind: 'canvas', id: 'main', name: 'Main', nodes: [CHAT, OLD_NOTE], texts: [], edges: [], layouts: [] };
const OTHER: ProjectCanvasView = { ...MAIN, id: 'other', name: 'Other', nodes: [{ ...CHAT, id: 'other-chat', title: 'Other chat' }] };

const OTHER_ROW = '[data-sidebar-row$="node:other:other-chat"]';

let machine: FakeMachine;
let canvas: CanvasPage;

async function openNodeMenu(id: string): Promise<void> {
    await openContextMenu(frameOf(canvas, id));
}

function savedNode(id: string): ProjectNode | undefined {
    return savedNodes(machine).find((node) => node.id === id);
}

/* What crosses the wire, where a key set to undefined is gone. */
function sentNode(id: string): Record<string, unknown> {
    return JSON.parse(JSON.stringify(savedNode(id) ?? null)) as Record<string, unknown>;
}

function header(): HTMLElement {
    return frameOf(canvas, CHAT.id).querySelector<HTMLElement>('header')!;
}

function pickedStrength(): string | undefined {
    return document.querySelector('[role="menuitemradio"][aria-checked="true"]')?.textContent ?? undefined;
}

function savedChat(): ProjectNode | undefined {
    return savedNode(CHAT.id);
}

beforeEach(async () => {
    machine = new FakeMachine();
    machine.answer('provider.list', () => ({ providers: [CLAUDE] }));
    machine.answer('chat.attach', ({ chatId }) => ({ info: chatInfoOf(chatId), items: [], seq: 0 }) as never);
    canvas = await openCanvasPage(machine, [MAIN, OTHER], CHAT.id);
    await act(async () => useUi.getState().setSidebarExpanded([OTHER.id]));
    await until(() => canvas.page.host.querySelector(OTHER_ROW) !== null);
});

afterEach(() => canvas.close());

describe('the menu of a chat node', () => {
    test('renaming from an inactive canvas sidebar row keeps the active canvas', async () => {
        await openContextMenu(canvas.page.host.querySelector(OTHER_ROW)!);
        await clickOn(menuItem('Rename'));
        await until(() => document.activeElement instanceof HTMLInputElement);
        const input = document.activeElement as HTMLInputElement;
        input.value = 'Renamed without switching';
        await pressKey(input, 'Enter');
        expect(useDocument.getState().activeViewId).toBe(MAIN.id);
        const other = useDocument.getState().views.find((view) => view.id === OTHER.id);
        expect(other?.kind === 'canvas' && other.nodes.find((node) => node.id === 'other-chat')?.title).toBe('Renamed without switching');
    });

    test('a sidebar row on another canvas offers the node menu and saves to that canvas', async () => {
        await openContextMenu(canvas.page.host.querySelector(OTHER_ROW)!);
        expect(useDocument.getState().activeViewId).toBe(MAIN.id);
        await openSubmenu('Color');
        expect(useDocument.getState().activeViewId).toBe(MAIN.id);
        await clickOn(menuItem('Teal'));
        expect(useDocument.getState().activeViewId).toBe(OTHER.id);
        await act(async () => windowWorkspace()!.connection.projects.flush());
        const saved = machine.requests('project.save').at(-1)?.content.views;
        const other = saved?.find((view) => view.id === OTHER.id);
        expect(other?.kind === 'canvas' && other.nodes?.find((node) => node.id === 'other-chat')?.accent).toBe('teal');
        expect(savedChat()?.accent).toBeUndefined();
    });

    test('a node on the canvas offers Move to, with the other canvases; a sidebar row does not', async () => {
        await openNodeMenu(CHAT.id);
        await openSubmenu('Move to');
        expect(menuItem('New canvas…')).not.toBeNull();
        expect(menuItem('Other')).not.toBeNull();
        // Escape closes one layer: the submenu first, then the menu.
        await pressKey(document.querySelector('[role="menu"]')!, 'Escape');
        await until(() => document.querySelectorAll('[role="menu"]').length === 1);
        await pressKey(document.querySelector('[role="menu"]')!, 'Escape');
        await until(() => document.querySelector('[role="menu"]') === null);

        await openContextMenu(canvas.page.host.querySelector(OTHER_ROW)!);
        expect(menuItem('Move to')).toBeNull();
    });

    test('a chat that has not run a turn offers no Conversation submenu', async () => {
        await openNodeMenu(CHAT.id);

        expect(menuItem('Rename')).not.toBeNull();
        expect(menuItem('Conversation')).toBeNull();
    });

    test('Color lists the accents by name, like Flag, and picking one saves it on the node', async () => {
        await openNodeMenu(CHAT.id);
        await openSubmenu('Color');

        expect(menuItem('Teal')).not.toBeNull();
        expect(menuItem('None')).not.toBeNull();

        await clickOn(menuItem('Teal'));
        await act(async () => windowWorkspace()!.connection.projects.flush());
        expect(savedChat()?.accent).toBe('teal');
        expect(sentNode(CHAT.id)).not.toHaveProperty('accentStrength');
    });

    test('a strength picked on a node without a color waits for the color picked next, and None forgets both', async () => {
        await openNodeMenu(CHAT.id);
        await openSubmenu('Color');
        expect(pickedStrength()).toBe('Quiet');

        await clickOn(menuItem('Bold'));
        expect(pickedStrength()).toBe('Bold');
        await act(async () => windowWorkspace()!.connection.projects.flush());
        expect(machine.requests('project.save')).toHaveLength(0);

        await clickOn(menuItem('Teal'));
        await act(async () => windowWorkspace()!.connection.projects.flush());
        expect(sentNode(CHAT.id)).toMatchObject({ accent: 'teal', accentStrength: 'bold' });

        await clickOn(menuItem('None'));
        expect(pickedStrength()).toBe('Quiet');
        await act(async () => windowWorkspace()!.connection.projects.flush());
        expect(sentNode(CHAT.id)).not.toHaveProperty('accent');
        expect(sentNode(CHAT.id)).not.toHaveProperty('accentStrength');
    });

    test('the strength of a colored node changes at once with the menu open, and the next color keeps it', async () => {
        await openNodeMenu(CHAT.id);
        await openSubmenu('Color');
        await clickOn(menuItem('Orange'));
        expect(header().style.backgroundColor).not.toBe(NODE_ACCENT_COLORS.orange);

        await clickOn(menuItem('Bold'));
        expect(menuItem('Orange')).not.toBeNull();
        expect(header().style.backgroundColor).toBe(NODE_ACCENT_COLORS.orange);

        await clickOn(menuItem('Blue'));
        expect(header().style.backgroundColor).toBe(NODE_ACCENT_COLORS.blue);
        await act(async () => windowWorkspace()!.connection.projects.flush());
        expect(sentNode(CHAT.id)).toMatchObject({ accent: 'blue', accentStrength: 'bold' });
    });

    test('the keyboard reaches both strengths, sideways as well, and picks one', async () => {
        await openNodeMenu(CHAT.id);
        await openSubmenu('Color');
        await clickOn(menuItem('Teal'));
        await act(async () => menuItem('Quiet')!.focus());

        await pressKey(document.activeElement!, 'ArrowRight');
        expect(document.activeElement).toBe(menuItem('Bold'));
        await pressKey(document.activeElement!, 'ArrowLeft');
        expect(document.activeElement).toBe(menuItem('Quiet'));
        await pressKey(document.activeElement!, 'ArrowDown');
        expect(document.activeElement).toBe(menuItem('Bold'));
        await pressKey(document.activeElement!, 'ArrowDown');
        expect(document.activeElement).toBe(menuItem('Red'));
        await pressKey(document.activeElement!, 'ArrowUp');

        await pressKey(document.activeElement!, 'Enter');
        expect(pickedStrength()).toBe('Bold');
        expect(header().style.backgroundColor).toBe(NODE_ACCENT_COLORS.teal);
    });
});

describe('the menu of a note', () => {
    test('offers no strength, since a note is its color all over', async () => {
        await openNodeMenu(OLD_NOTE.id);
        await openSubmenu('Color');
        expect(menuItem('Teal')).not.toBeNull();
        expect(pickedStrength()).toBeUndefined();
        expect(menuItem('Quiet')).toBeNull();
    });

    test('offers one Color, checked on the paper an old note shows, and no Note color', async () => {
        expect(frameOf(canvas, OLD_NOTE.id).dataset.paper).toBe('blue');
        await openNodeMenu(OLD_NOTE.id);

        expect(menuItem('Note color')).toBeNull();
        await openSubmenu('Color');
        // A checked row draws its tick; the dot of a color is no icon.
        expect(menuItem('Blue')?.querySelector('svg')).not.toBeNull();
        expect(menuItem('Red')?.querySelector('svg')).toBeNull();
    });

    test('picking a color paints the paper with it and saves the accent without the old paper', async () => {
        await openNodeMenu(OLD_NOTE.id);
        await openSubmenu('Color');
        await clickOn(menuItem('Teal'));

        await until(() => frameOf(canvas, OLD_NOTE.id).dataset.paper === 'teal');
        await act(async () => windowWorkspace()!.connection.projects.flush());
        expect(sentNode(OLD_NOTE.id)).toMatchObject({ accent: 'teal', body: 'Buy milk' });
        expect(sentNode(OLD_NOTE.id)).not.toHaveProperty('color');
    });
});
