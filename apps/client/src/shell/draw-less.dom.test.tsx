import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';
import { usePetSettings } from '@extensions/pets/client/pet-settings';
import type { ProjectNode } from '@ruimte/contracts';
import { act } from 'react';
import { defaultCanvases } from '@/state/canvas';
import { useDocument } from '@/state/document';
import { useUi } from '@/state/ui';
import { chatInfoOf } from '../../testing/chat-info';
import { componentRenders } from '../../testing/component-renders';
import { mount, until, untilUnderFakeClock, type Mounted } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { canvasOf } from '../../testing/project-fixtures';

const PLAN: ProjectNode = { id: 'plan', kind: 'note', title: 'Plan', body: 'Ship it', x: 100, y: 300, w: 400, h: 320 };
const WRITER: ProjectNode = { id: 'writer', kind: 'chat', title: 'Writer', x: 2000, y: 1000, w: 480, h: 520 };
const BOARD = canvasOf('board', [PLAN, WRITER]);
const LEFT = { kind: 'file', id: 'left-view', name: 'left.ts', path: 'src/left.ts' };
const RIGHT = { kind: 'file', id: 'right-view', name: 'right.ts', path: 'src/right.ts' };
const STEPS = 5;

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let renders: ReturnType<typeof componentRenders>;
let width = 1200;

async function steps(step: (index: number) => void): Promise<void> {
    for (let index = 0; index < STEPS; index++) {
        await act(async () => step(index));
    }
}

/* Another chat starting and stopping, which every open window hears of. */
function agentWorks(index: number): void {
    const running = index % 2 === 0;

    machine.emit('chat.status', { chatId: WRITER.id, info: chatInfoOf(WRITER.id, { running, status: running ? 'running' : 'idle' }) });
}

function grid(): HTMLElement {
    return page.host.querySelector<HTMLElement>('[data-split-grid]')!;
}

beforeEach(async () => {
    machine = new FakeMachine();
    machine.answer('fs.read', () => ({ kind: 'text', text: 'const answer = 42;\n', encoding: 'utf-8', size: 19, mtime: 1, language: 'typescript' }) as never);
    workspace = await openFakeWorkspace(machine, { views: [BOARD, LEFT, RIGHT] } as never, { activeViewId: BOARD.id, views: {} });
    page = mount();
    renders = componentRenders(page.host);
    await page.renderApp(undefined, renders.onCommit);
    await until(() => page.host.querySelector('[data-split-cell]') !== null);
    await act(async () => useDocument.getState().splitFocused('right', LEFT.id));
    await act(async () => useDocument.getState().splitFocused('right', RIGHT.id));
    await until(() => page.host.querySelectorAll('[data-split-cell]').length === 3 && page.host.textContent!.includes('const answer = 42;'));
    // happy-dom lays nothing out, so the size the grid measures comes from here.
    width = 1200;
    Object.defineProperty(grid(), 'clientWidth', { configurable: true, get: () => width });
    Object.defineProperty(grid(), 'clientHeight', { configurable: true, get: () => 800 });
    await act(async () => window.dispatchEvent(new Event('resize')));
});

afterEach(async () => {
    await page.unmount();
    workspace.close();
    useUi.setState({ sidebarOpen: true });
    usePetSettings.getState().update({ pets: false, petsVisitor: true });
});

describe('three cells beside each other', () => {
    test('get another width without drawing again or moving in the page', async () => {
        // What a view does inside itself is its own: an editor draws other lines at another width.
        const ofGrid = ({ target }: MutationRecord) => !target.parentElement?.closest('.split-cell-body');
        const moved: MutationRecord[] = [];
        const observer = new MutationObserver((records) => moved.push(...records.filter(ofGrid)));
        const cells = [...page.host.querySelectorAll('[data-split-cell]')];
        const shares = () => cells.map((cell) => cell.closest<HTMLElement>('[data-split-view-id]')!.style.cssText);
        const before = shares();

        observer.observe(grid(), { childList: true, subtree: true });

        const ran = await renders.during(() =>
            steps(() => {
                width -= 20;
                window.dispatchEvent(new Event('resize'));
            })
        );

        moved.push(...observer.takeRecords().filter(ofGrid));
        observer.disconnect();
        expect(ran.SplitView).toBe(STEPS);
        expect(ran.Cell).toBeUndefined();
        expect(ran.CellToolbar).toBeUndefined();
        expect(shares()).not.toEqual(before);
        expect(moved).toEqual([]);
        expect([...page.host.querySelectorAll('[data-split-cell]')]).toEqual(cells);
    });
});

describe('an agent at work', () => {
    test('draws the sidebar while it is open, and nothing of it once it is closed', async () => {
        expect((await renders.during(() => steps(agentWorks))).SidebarContent).toBeGreaterThan(0);

        await act(async () => useUi.setState({ sidebarOpen: false }));
        await until(() => page.host.querySelector('[data-sidebar-row]') === null);

        const ran = await renders.during(() => steps(agentWorks));

        expect(ran.Sidebar).toBeUndefined();
        expect(ran.SidebarContent).toBeUndefined();
    });

    test('draws no worktree dialog while none is open', async () => {
        const ran = await renders.during(() => steps(agentWorks));

        for (const dialog of ['MergeWorktreeDialog', 'RemoveWorktreeDialog', 'MergeWorktreeSetDialog', 'RemoveWorktreeSetDialog']) {
            expect(ran[dialog]).toBeUndefined();
        }
    });
});

describe('the visitor of a canvas without pets', () => {
    test('costs a pan nothing, and still finds its node when its time comes', async () => {
        const canvas = defaultCanvases.of(BOARD.id);
        const pan = (index: number): void => canvas.getState().setCamera({ x: index * 10, y: 0, zoom: 1 });

        await act(async () => canvas.getState().setViewport({ w: 1280, h: 800 }));
        expect((await renders.during(() => steps(pan))).PetVisitor).toBeUndefined();

        // Its clock starts over on the fake one.
        await act(async () => usePetSettings.getState().update({ petsVisitor: false }));
        jest.useFakeTimers();

        try {
            await act(async () => usePetSettings.getState().update({ petsVisitor: true }));
            await act(async () => void jest.advanceTimersByTime(60 * 60_000));
            await untilUnderFakeClock(() => page.host.querySelector('.pet-visitor') !== null);
            await act(async () => void jest.advanceTimersByTime(4_000));
            expect(page.host.querySelector('.pet-visitor')).toBeNull();
        } finally {
            jest.useRealTimers();
        }
    });
});
