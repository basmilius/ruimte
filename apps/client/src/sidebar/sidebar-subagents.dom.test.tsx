import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { useSubagentView } from '@adecore/agents-react/chat';
import type { ChatSubagentSummary, ProjectView } from '@ruimte/contracts';
import { act } from 'react';
import { useSidebarProjects } from '@/project/sidebar-projects';
import { useSettings } from '@/state/settings';
import { chatInfoOf } from '../../testing/chat-info';
import { clickOn, mount, pressKey, until, type Mounted } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { emptyCanvas } from '../../testing/project-fixtures';

const MAIN = emptyCanvas();
const WIDGETS: ProjectView = { kind: 'chat', id: 'widgets', name: 'Widgets', node: {} };
const CALENDAR: ChatSubagentSummary = { id: 'calendar', toolUseId: 'calendar', title: 'Build the calendar', status: 'running' };
const WEATHER: ChatSubagentSummary = { id: 'weather', toolUseId: 'weather', title: 'Build the weather', status: 'done' };

const previous = { scope: useSettings.getState().sidebarScope, subagents: useSettings.getState().sidebarSubagents };

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;

function chatRow(): HTMLElement {
    return page.host.querySelector<HTMLElement>('[data-sidebar-row$="view:widgets"]')!;
}

function subagentRows(): HTMLElement[] {
    return [...page.host.querySelectorAll<HTMLElement>('[data-sidebar-row*="subagent:widgets:"]')];
}

async function report(subagents: ChatSubagentSummary[] | undefined): Promise<void> {
    await act(async () => machine.emit('chat.status', { chatId: WIDGETS.id, info: chatInfoOf(WIDGETS.id, { status: 'running', subagents }) }));
}

beforeEach(async () => {
    useSidebarProjects.setState({ foldedChats: [] });
    useSettings.setState({ sidebarScope: 'current', sidebarSubagents: true });
    machine = new FakeMachine();
    machine.answer(
        'chat.attach',
        ({ chatId }) => ({ info: chatInfoOf(chatId, { status: 'running', subagents: [CALENDAR, WEATHER] }), items: [], seq: 0 }) as never
    );
    workspace = await openFakeWorkspace(machine, { views: [MAIN, WIDGETS] }, { activeViewId: MAIN.id, views: {} });
    page = mount();
    await page.renderApp();
    await until(() => chatRow() !== null);
});

afterEach(async () => {
    await page.unmount();
    workspace.close();
    useSettings.setState({ sidebarScope: previous.scope, sidebarSubagents: previous.subagents });
    useSidebarProjects.setState({ foldedChats: [] });
    useSubagentView.setState({ trails: {} });
});

describe('the sub-agents of a chat in the sidebar', () => {
    test('stand under a chat nobody opened, each with its state, until the chat has none', async () => {
        expect(chatRow().hasAttribute('aria-expanded')).toBe(false);

        await report([CALENDAR, WEATHER]);
        await until(() => subagentRows().length === 2);
        expect(subagentRows().map((row) => row.textContent)).toEqual(['Build the calendar running', 'Build the weather done']);

        await report(undefined);
        await until(() => subagentRows().length === 0);
        expect(chatRow().hasAttribute('aria-expanded')).toBe(false);
    });

    test('stay out of the list until a person turns them on', async () => {
        await act(async () => useSettings.setState({ sidebarSubagents: false }));
        await report([CALENDAR]);
        expect(subagentRows()).toEqual([]);
        expect(chatRow().hasAttribute('aria-expanded')).toBe(false);
    });

    test.each(['current', 'all-open'] as const)('fold with the arrow keys and stay folded when another one starts (%s)', async (sidebarScope) => {
        await act(async () => useSettings.setState({ sidebarScope }));
        await report([CALENDAR]);
        await until(() => subagentRows().length === 1);

        await pressKey(chatRow(), 'ArrowLeft');
        expect(chatRow().getAttribute('aria-expanded')).toBe('false');
        await report([CALENDAR, WEATHER]);
        expect(subagentRows()).toEqual([]);

        await pressKey(chatRow(), 'ArrowRight');
        expect(subagentRows()).toHaveLength(2);
    });

    test('open their conversation in the chat, and the row of the chat goes back to its own', async () => {
        await report([CALENDAR, WEATHER]);
        await until(() => subagentRows().length === 2);

        await clickOn(subagentRows()[0]!);
        await until(() => machine.requests('chat.subagent').length > 0);
        expect(machine.requests('chat.subagent')[0]).toMatchObject({ chatId: WIDGETS.id, toolUseId: 'calendar' });

        await clickOn(chatRow());
        expect(Object.keys(useSubagentView.getState().trails)).toEqual([]);
    });
});
