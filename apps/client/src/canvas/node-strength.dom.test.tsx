import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { NODE_ACCENT_COLORS, type ProjectCanvasView, type ProjectNode } from '@ruimte/contracts';
import { act } from 'react';
import { liveCanvas } from '@/state/canvas';
import { useTheme } from '@/state/theme';
import { frameOf, openCanvasPage, type CanvasPage } from '../../testing/canvas-page';
import { chatInfoOf } from '../../testing/chat-info';
import { until } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';

const BLUE = { x: 0, y: 0, w: 480, h: 520, accent: 'blue' } as const;
// As a project from before the field holds it.
const OLD = { ...BLUE, id: 'old', kind: 'chat', title: 'Old', provider: 'claude' } as ProjectNode;
const BOLD = { ...OLD, id: 'bold', title: 'Bold', x: 600, accentStrength: 'bold' } as ProjectNode;
const FILE = { ...BOLD, provider: undefined, id: 'file', kind: 'file', title: 'index.ts', path: 'src/index.ts', y: 600 } as ProjectNode;
const NOTE = { ...BOLD, id: 'note', kind: 'note', title: 'Note', body: '', x: 1200 } as ProjectNode;
const GROUP = { ...BOLD, id: 'group', kind: 'group', title: 'Group', x: 1800 } as ProjectNode;
const MAIN: ProjectCanvasView = { kind: 'canvas', id: 'main', name: 'Main', nodes: [OLD, BOLD, FILE, NOTE, GROUP], texts: [], edges: [], layouts: [] };

let canvas: CanvasPage;

function header(id: string): HTMLElement {
    return frameOf(canvas, id).querySelector<HTMLElement>('header')!;
}

function plates(id: string): HTMLElement[] {
    return [...header(id).querySelectorAll<HTMLElement>('[data-header-plate]')].filter((plate) => plate.childNodes.length > 0);
}

beforeEach(async () => {
    const machine = new FakeMachine();
    machine.answer('chat.attach', ({ chatId }) => ({ info: { ...chatInfoOf(chatId), status: 'needs-you' }, items: [], seq: 0 }) as never);
    canvas = await openCanvasPage(machine, [MAIN], BOLD.id);
    await act(async () => {
        liveCanvas('main')!.setViewport({ w: 2400, h: 1300 });
        liveCanvas('main')!.setCamera({ x: 0, y: 0, zoom: 1 });
    });
    await until(() => header(BOLD.id) !== null && header(FILE.id) !== null);
});

afterEach(() => canvas.close());

describe('the strength of a color on a node', () => {
    test('a node from before the field is quiet, at its own place and size', () => {
        const frame = frameOf(canvas, OLD.id);
        expect(frame.classList.contains('node-bold')).toBe(false);
        expect(frame.style.width).toBe('480px');
        expect(plates(OLD.id)).toHaveLength(0);
    });

    test('a bold node fills its header and stands 3px out on every side for its frame', () => {
        const frame = frameOf(canvas, BOLD.id);
        expect(frame.classList.contains('node-bold')).toBe(true);
        expect(frame.style.getPropertyValue('--node-accent')).toBe(NODE_ACCENT_COLORS.blue);
        expect([frame.style.left, frame.style.top, frame.style.width, frame.style.height]).toEqual(['597px', '-3px', '486px', '526px']);
        // A utility would win over the frame's own rule.
        expect(frame.classList.contains('border')).toBe(false);
        expect(header(BOLD.id).style.backgroundColor).toBe(NODE_ACCENT_COLORS.blue);
        expect(header(BOLD.id).style.getPropertyValue('--text')).toBe('#ffffff');
    });

    test('what has colors of its own stands on a plate in the tokens of the theme', async () => {
        await until(() => plates(BOLD.id).length > 0);
        expect(plates(BOLD.id)[0]!.querySelector('[aria-label="Needs you"]')).not.toBeNull();
        expect(plates(FILE.id)[0]!.querySelector('.file-icon')).not.toBeNull();

        const { theme, setTheme } = useTheme.getState();
        for (const side of ['dark', 'light'] as const) {
            await act(async () => setTheme(side));
            expect(plates(FILE.id)[0]!.dataset.theme).toBe(side);
        }
        await act(async () => setTheme(theme));
    });

    test('a note and a group look the same whatever the file says', () => {
        for (const id of [NOTE.id, GROUP.id]) {
            expect(frameOf(canvas, id).classList.contains('node-bold')).toBe(false);
            expect(frameOf(canvas, id).style.width).toBe('480px');
        }
    });

    test('a folded bold node keeps its frame, and a maximized one only its header', async () => {
        await act(async () => liveCanvas('main')!.toggleCollapse(BOLD.id));
        expect(frameOf(canvas, BOLD.id).classList.contains('node-bold')).toBe(true);
        expect(frameOf(canvas, BOLD.id).style.height).toBe('46px');
        await act(async () => liveCanvas('main')!.toggleCollapse(BOLD.id));

        await act(async () => liveCanvas('main')!.toggleMaximizedNode(BOLD.id));
        expect(frameOf(canvas, BOLD.id).classList.contains('node-bold')).toBe(false);
        expect(frameOf(canvas, BOLD.id).style.width).toBe('2400px');
        expect(header(BOLD.id).style.backgroundColor).toBe(NODE_ACCENT_COLORS.blue);
        await act(async () => liveCanvas('main')!.toggleMaximizedNode(BOLD.id));
    });

    test('a zoom marks the world in steps and hands the nodes nothing', async () => {
        const world = frameOf(canvas, BOLD.id).parentElement!;
        const style = frameOf(canvas, BOLD.id).getAttribute('style');
        expect(world.dataset.frameStep).toBe('0');
        await act(async () => liveCanvas('main')!.setCamera({ x: 0, y: 0, zoom: 0.2 }));
        expect(world.dataset.frameStep).toBe('3');
        expect(frameOf(canvas, BOLD.id).getAttribute('style')).toBe(style);
    });
});
