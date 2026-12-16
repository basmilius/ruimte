import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { ProjectCanvasView, ProjectNode } from '@ruimte/contracts';
import { act } from 'react';
import { basenameOf } from '@/paths/file-path';
import { liveCanvas } from '@/state/canvas';
import { useSettings } from '@/state/settings';
import { chatInfoOf } from '../../testing/chat-info';
import { mount, until, type Mounted } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { fakeProvider } from '../../testing/fake-provider';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const HERE: ProjectNode = { id: 'chat-here', kind: 'chat', title: 'In sight', provider: 'claude', x: 0, y: 0, w: 480, h: 520 };
const AWAY: ProjectNode = { id: 'chat-away', kind: 'chat', title: 'Out of sight', provider: 'claude', x: -6000, y: 0, w: 480, h: 520 };
const SEEN: ProjectNode = { id: 'file-seen', kind: 'file', title: 'seen.txt', path: 'seen.txt', x: 600, y: 0, w: 640, h: 480 };
/* A row of files right of where the view was left, two of them within one 1280 wide screen. The first
   two stay on the page out of sight, the rest are far enough to be left out of it. */
const FILES: ProjectNode[] = [...Array(10).keys()].map((i) => ({
    id: `file-${i}`,
    kind: 'file',
    title: `file-${i}.txt`,
    path: `file-${i}.txt`,
    x: 1400 + i * 700,
    y: 0,
    w: 640,
    h: 480
}));
const MAIN: ProjectCanvasView = { kind: 'canvas', id: 'main', name: 'Main', nodes: [HERE, AWAY, ...FILES, SEEN], texts: [], edges: [], layouts: [] };

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;

function frame(id: string): HTMLElement | null {
    return page.host.querySelector(`[data-node-id="${id}"]`);
}

function timelineShown(id: string): boolean {
    const element = frame(id)?.querySelector<HTMLElement>('.chat-scroll');

    if (!element) {
        return false;
    }

    for (let node: HTMLElement | null = element; node; node = node.parentElement) {
        if (node.style.display === 'none') {
            return false;
        }
    }

    return true;
}

function plateTitle(id: string): string | undefined {
    return frame(id)?.querySelector('[aria-hidden="true"] .truncate')?.textContent ?? undefined;
}

// The files of the nodes alone: an editor also reads the settings beside a file.
function filesRead(): string[] {
    const names = new Set(machine.requests('fs.read').map(({ path }) => basenameOf(path)));
    return [...FILES, SEEN].map((node) => node.path!).filter((path) => names.has(path));
}

beforeEach(async () => {
    machine = new FakeMachine();
    machine.answer('project.save', ({ baseRev }) => ({ rev: baseRev + 1 }) as never);
    machine.answer('provider.list', () => ({ providers: [fakeProvider('claude', 'Claude Code')] }));
    machine.answer('chat.attach', ({ chatId }) => ({ info: chatInfoOf(chatId), items: [], seq: 0 }) as never);
    machine.answer('fs.read', () => ({ kind: 'text', text: 'text\n', encoding: 'utf-8', size: 5, mtime: 1, language: 'text' }) as never);
    useSettings.setState({ canvasRenderDistance: 'standard' });
    // The view was left with the chat in sight at 100%, which a canvas only learns once it has a size.
    workspace = await openFakeWorkspace(
        machine,
        { views: [MAIN] },
        { activeViewId: MAIN.id, views: { [MAIN.id]: { camera: { center: { x: 640, y: 400 }, zoom: 1 }, focusedNodeId: null } } }
    );
    page = mount();
    await page.renderApp();
    await until(() => liveCanvas(MAIN.id)?.pendingCamera === null && timelineShown(HERE.id));
});

afterEach(async () => {
    await page.unmount();
    workspace.close();
    useSettings.setState({ canvasRenderDistance: 'standard' });
});

describe('a canvas that opens', () => {
    test('reads no file out of sight of where the view was left, and reads the ones a pan brings into sight', async () => {
        // Files are read in the order of the nodes, so one out of sight would be read before the one in sight, which is last.
        await until(() => filesRead().includes(SEEN.path!));

        expect(filesRead()).toEqual([SEEN.path!]);

        await act(async () => liveCanvas(MAIN.id)!.setCamera({ x: -1400, y: 0, zoom: 1 }));
        await until(() => filesRead().includes('file-1.txt'));

        expect(filesRead()).toEqual(['file-0.txt', 'file-1.txt', SEEN.path!]);
    });

    test('shows the thread of a chat in sight and only the title of a chat out of sight', () => {
        expect(timelineShown(AWAY.id)).toBe(false);
        expect(plateTitle(AWAY.id)).toBe(AWAY.title);
        expect(plateTitle(HERE.id)).toBeUndefined();
    });
});
