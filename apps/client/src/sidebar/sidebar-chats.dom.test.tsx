import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { projectSidebarViews, type ProjectSummary, type ProjectView } from '@ruimte/contracts';
import { act } from 'react';
import { useSidebarProjects } from '@/project/sidebar-projects';
import { startAttentionWatch, useAttention } from '@/state/attention';
import { useEndpoints } from '@/state/endpoints';
import { useSettings } from '@/state/settings';
import { useTasks } from '@/state/tasks';
import { chatInfoOf } from '../../testing/chat-info';
import { mount, until, type Mounted } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { emptyCanvas, projectSummary } from '../../testing/project-fixtures';
import { taskOf } from '../../testing/task';

const SIDEBAR_ORDER_STORAGE_KEY = 'ruimte.sidebar.order';
const CHATS: ProjectSummary = { ...projectSummary('project-chats', 'Chats', '/home/chats'), scratch: true };
const LOOSE: ProjectView = { kind: 'chat', id: 'loose', name: 'Quick question', node: {} };
const MAIN = emptyCanvas();
// A hidden agent: it stands in no view of its project.
const HELPER_ID = 'helper';
const TASK = taskOf('task-helper', { projectId: CHATS.projectId, parentId: LOOSE.id, childId: HELPER_ID, title: 'Look it up' });

const previous = { scope: useSettings.getState().sidebarScope, everywhere: useSettings.getState().needsYouAllProjects };

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let stopAttention: () => void;

function headings(): string[] {
    return [...page.host.querySelectorAll<HTMLElement>('[data-sidebar-row^="project:"]')].map((row) => row.getAttribute('aria-label')?.split(' · ')[0] ?? '');
}

function waiting(): HTMLElement | null {
    return page.host.querySelector<HTMLElement>(`[data-sidebar-row$="needs:${LOOSE.id}"]`);
}

beforeEach(async () => {
    localStorage.removeItem(SIDEBAR_ORDER_STORAGE_KEY);
    useSidebarProjects.setState({ order: [], collapsed: [], separators: [], renamingSeparatorId: null, newViewFor: null });
    machine = new FakeMachine();
    machine.answer('push.attention', () => ({ entries: [], marksFrom: 0, turns: true }));
    workspace = await openFakeWorkspace(machine, { views: [MAIN] }, { activeViewId: MAIN.id, views: {} });
    machine.answer('project.sidebar', () => ({ projects: [{ summary: CHATS, views: projectSidebarViews([LOOSE], []) }] }));
    machine.answer('chat.list', () => ({ chats: [chatInfoOf(LOOSE.id, { status: 'needs-you' })] }));
    machine.emit('project.summary', { summary: CHATS } as never);
    stopAttention = startAttentionWatch();
    page = mount();
});

afterEach(async () => {
    await page.unmount();
    stopAttention();
    useSettings.setState({ sidebarScope: previous.scope, needsYouAllProjects: previous.everywhere });
    workspace.close();
    useTasks.setState({ byEndpoint: {} });
    useAttention.getState().setUnseen(new Set());
    localStorage.removeItem(SIDEBAR_ORDER_STORAGE_KEY);
});

describe('Chats in the sidebar while another project is open', () => {
    test('leads the list of all open projects, with its waiting chat in "Needs you"', async () => {
        useSettings.setState({ sidebarScope: 'all-open' });
        await page.renderApp();
        await until(() => headings().length === 2 && waiting() !== null);
        expect(headings()[0]).toBe('Chats');
        expect(waiting()!.textContent).toContain('Quick question');
    });

    test('puts its waiting chat in "Needs you" of the current project, without a heading of its own', async () => {
        useSettings.setState({ sidebarScope: 'current', needsYouAllProjects: true });
        await page.renderApp();
        await until(() => waiting() !== null);
        expect(waiting()!.textContent).toContain('Quick question');
        expect(headings()).toEqual([]);
    });

    test('shows the check of a chat that finished, until a person reads it on another device', async () => {
        useSettings.setState({ sidebarScope: 'all-open' });
        machine.answer('chat.list', () => ({ chats: [chatInfoOf(LOOSE.id, { status: 'idle' })] }));
        await page.renderApp();
        const check = (): Element | null => page.host.querySelector(`[data-sidebar-row$="${LOOSE.id}"] .lucide-circle-check`);
        await until(() => headings().length === 2);
        expect(check()).toBeNull();

        await act(async () => machine.emit('push.attention', { nodeId: LOOSE.id, issuedAt: 100, readThrough: 0 }));
        await until(() => check() !== null);

        await act(async () => machine.emit('push.attention', { nodeId: LOOSE.id, issuedAt: 100, readThrough: 100 }));
        await until(() => check() === null);
    });

    test('marks a chat that failed or stands on a limit instead of giving it the check of a finished one', async () => {
        useSettings.setState({ sidebarScope: 'all-open' });
        machine.answer('chat.list', () => ({ chats: [chatInfoOf(LOOSE.id, { failure: { at: 1, kind: 'error' } })] }));
        await page.renderApp();
        const mark = (name: string): Element | null => page.host.querySelector(`[data-sidebar-row$="${LOOSE.id}"] .lucide-circle-${name}`);
        await act(async () => machine.emit('push.attention', { nodeId: LOOSE.id, issuedAt: 100, readThrough: 0 }));
        await until(() => mark('x') !== null);
        expect(mark('check')).toBeNull();

        await act(async () => machine.emit('chat.status', { chatId: LOOSE.id, info: chatInfoOf(LOOSE.id, { limit: { kind: 'usage' } }) }));
        await until(() => mark('pause') !== null);
        expect([mark('x'), mark('check')]).toEqual([null, null]);
    });

    test('puts a chat whose hidden sub-agent waits in "Needs you"', async () => {
        useSettings.setState({ sidebarScope: 'current', needsYouAllProjects: true });
        await page.renderApp();
        await act(async () => {
            machine.emit('chat.status', { chatId: LOOSE.id, info: chatInfoOf(LOOSE.id, { status: 'running' }) });
            machine.emit('chat.status', { chatId: HELPER_ID, info: chatInfoOf(HELPER_ID, { status: 'needs-you' }) });
        });
        await until(() => waiting() === null);
        await act(async () => useTasks.getState().putTask(useEndpoints.getState().activeId, TASK));
        await until(() => waiting() !== null);
        expect(waiting()!.textContent).toContain('Quick question');
        expect(waiting()!.textContent).toContain('agent');
    });
});
