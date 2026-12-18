import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';
import { PROMPT_SAMPLES } from '@adecore/agents-react/testing';
import type { ChatApprovalItem, ChatInfo, ProjectView, Task } from '@ruimte/contracts';
import { act } from 'react';
import { useEndpoints } from '@/state/endpoints';
import { useTasks } from '@/state/tasks';
import { chatInfoOf } from '../../testing/chat-info';
import { mount, until, type Mounted } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { emptyCanvas } from '../../testing/project-fixtures';

const MAIN = emptyCanvas();
const LEAD: ProjectView = { kind: 'chat', id: 'lead', name: 'Release plan', node: {} };
// A hidden agent: it stands in no view, so its parent waits under "Needs you" in its place.
const HELPER_ID = 'helper';
const WRITE: ChatApprovalItem = {
    ...(PROMPT_SAMPLES.find((sample) => sample.label === 'Permission · Command')!.items[0] as ChatApprovalItem),
    id: 'write',
    requestId: 'write',
    createdAt: 1
};
const TASK: Task = {
    id: 'task-changelog',
    projectId: 'project',
    parentId: LEAD.id,
    childId: HELPER_ID,
    title: 'Draft the changelog',
    prompt: 'Draft the changelog',
    status: 'open',
    result: null,
    createdAt: 1,
    settledAt: null,
    wake: 'pending'
};

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;

function needsYouRow(): HTMLElement | null {
    return page.host.querySelector<HTMLElement>(`[data-sidebar-row="needs:${LEAD.id}"]`);
}

beforeEach(async () => {
    machine = new FakeMachine();
    const helper: ChatInfo = chatInfoOf(HELPER_ID, {
        status: 'needs-you',
        requests: [
            {
                itemId: WRITE.id,
                requestId: WRITE.requestId,
                kind: 'approval',
                createdAt: WRITE.createdAt,
                approval: { toolName: 'Bash', subject: 'bun test', description: null, command: 'bun test', canAllowAlways: false }
            }
        ]
    });
    const infos: Record<string, ChatInfo> = { [LEAD.id]: chatInfoOf(LEAD.id), [HELPER_ID]: helper };
    machine.answer('chat.list', () => ({ chats: Object.values(infos) }));
    machine.answer('chat.attach', ({ chatId }) => ({ info: infos[chatId] ?? chatInfoOf(chatId), items: chatId === HELPER_ID ? [WRITE] : [] }));
    workspace = await openFakeWorkspace(machine, { views: [MAIN, LEAD] }, { activeViewId: MAIN.id, views: {} });
    page = mount();
    await page.renderApp();
    await act(async () => {
        for (const [chatId, info] of Object.entries(infos)) {
            machine.emit('chat.status', { chatId, info });
        }
        useTasks.getState().putTask(useEndpoints.getState().activeId, TASK);
    });
    await until(() => needsYouRow() !== null);
});

afterEach(async () => {
    await page.unmount();
    workspace.close();
    useTasks.setState({ byEndpoint: {} });
});

describe('the card of a Needs you row', () => {
    test('shows what a hidden sub-agent asks for the chat that waits through it', async () => {
        const row = needsYouRow()!;
        // The card opens after a hover delay, which the fake clock passes.
        jest.useFakeTimers();
        try {
            await act(async () => {
                row.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true, pointerType: 'mouse' }));
                row.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' }));
                row.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
                row.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
                jest.advanceTimersByTime(1_000);
            });
        } finally {
            jest.useRealTimers();
        }

        await until(() => document.body.textContent?.includes('bun run check && bun test') === true);
        expect(machine.requests('chat.attach').some((request) => request.chatId === HELPER_ID)).toBe(true);
    });
});
