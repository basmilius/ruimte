import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { projectSidebarViews, type ProjectView } from '@ruimte/contracts';
import { act } from 'react';
import { useDesignChat } from '@/state/design-chat';
import { useProject } from '@/state/project';
import { useSettings } from '@/state/settings';
import { chatInfoOf } from '../../testing/chat-info';
import { layOutChat, mount, until, type Mounted } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { emptyCanvas, projectSummary } from '../../testing/project-fixtures';

const DESIGN: ProjectView = {
    kind: 'design',
    id: 'design',
    name: 'Landing page',
    path: 'designs/landing',
    node: {},
    chats: [{ id: 'review', name: 'Codex 2', node: {} }]
};

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;

function row(id: string): HTMLElement | null {
    return page.host.querySelector<HTMLElement>(`[data-sidebar-row="${id}"]`);
}

beforeEach(async () => {
    machine = new FakeMachine();
    const review = chatInfoOf('review', { status: 'needs-you' });
    machine.answer('chat.list', () => ({ chats: [review] }));
    machine.answer('chat.attach', ({ chatId }) => ({ info: chatId === review.chatId ? review : chatInfoOf(chatId), items: [], seq: 0 }));
    workspace = await openFakeWorkspace(machine, { views: [DESIGN] }, { activeViewId: DESIGN.id, views: {} });
    page = mount();
});

afterEach(async () => {
    await page.unmount();
    workspace.close();
});

describe('A design with several chats in the sidebar', () => {
    test('stays one row, with a later chat that waits under "Needs you"', async () => {
        await page.renderApp();
        await until(() => row('view:design') !== null && row('needs:review') !== null);

        expect(row('view:design')!.getAttribute('aria-expanded')).toBeNull();
        expect(row('node:design:review')).toBeNull();
        expect(row('needs:review')!.textContent).toContain('Codex 2');
        expect(row('needs:review')!.textContent).toContain('Landing page');
    });
});

describe('A design with several chats in another open project', () => {
    const THERE = projectSummary('project-design', 'Borealis', '/work/borealis');
    const MAIN = emptyCanvas();
    const BOARD: ProjectView = { ...DESIGN, chats: [...DESIGN.chats!, { id: 'newest', name: 'Codex 3', node: {} }] };
    const previousScope = useSettings.getState().sidebarScope;
    let restoreLayout: () => void;

    function waiting(id: string): HTMLElement | null {
        return page.host.querySelector<HTMLElement>(`[data-sidebar-row$="needs:${id}"]`);
    }

    beforeEach(async () => {
        workspace.close();
        useDesignChat.setState({ picked: {}, pages: {} });
        restoreLayout = layOutChat();
        useSettings.setState({ sidebarScope: 'all-open' });
        workspace = await openFakeWorkspace(machine, { views: [MAIN] }, { activeViewId: MAIN.id, views: {} });
        machine.answer('project.sidebar', () => ({ projects: [{ summary: THERE, views: projectSidebarViews([BOARD], []) }] }));
        machine.answer('project.open', () => ({
            summary: THERE,
            document: { version: 3 as const, rev: 1, name: THERE.name, color: THERE.color, views: [BOARD] },
            local: { activeViewId: BOARD.id, views: {} }
        }));
        machine.emit('project.summary', { summary: THERE });
    });

    afterEach(() => {
        restoreLayout();
        useSettings.setState({ sidebarScope: previousScope });
        useDesignChat.setState({ picked: {}, pages: {} });
    });

    test('opens on the chat that waits, not on its first or its newest', async () => {
        await page.renderApp();
        await until(() => waiting('review') !== null);

        expect(waiting('design')).toBeNull();
        expect(waiting('newest')).toBeNull();
        expect(waiting('review')!.textContent).toContain('Landing page');

        await act(async () => waiting('review')!.click());
        await until(() => useProject.getState().current?.projectId === THERE.projectId);
        await until(() => [...page.host.querySelectorAll('h2')].some((title) => title.textContent === 'Codex 2'));
    });
});
