import { afterEach, describe, expect, jest, test } from 'bun:test';
import { PROMPT_SAMPLES } from '@adecore/agents-react/testing';
import type { ChatApprovalItem, ChatAttachResult, ChatInfo, ChatSubagentItem, ProjectView } from '@ruimte/contracts';
import { act } from 'react';
import { useEndpoints } from '@/state/endpoints';
import { useTasks } from '@/state/tasks';
import { TransportError } from '@/transport-api/transport';
import { chatInfoOf } from '../../testing/chat-info';
import { mount, until, type Mounted } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { emptyCanvas } from '../../testing/project-fixtures';
import { taskOf } from '../../testing/task';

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
const HELPER_ROW: ChatSubagentItem = {
    id: 'agent-helper',
    kind: 'subagent',
    turnId: null,
    createdAt: 1,
    toolUseId: 'spawn-helper',
    description: 'Draft the changelog',
    subagentType: null,
    prompt: null,
    background: true,
    status: 'running',
    startedAt: 1,
    finishedAt: null,
    summary: null,
    result: null,
    usage: null,
    lastTool: null,
    itemsTruncated: false,
    origin: 'ruimte',
    childId: HELPER_ID
};
const TASK = taskOf('task-changelog', { parentId: LEAD.id, childId: HELPER_ID, title: 'Draft the changelog' });

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;

function needsYouRow(): HTMLElement | null {
    return page.host.querySelector<HTMLElement>(`[data-sidebar-row="needs:${LEAD.id}"]`);
}

async function hover(row: HTMLElement): Promise<void> {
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
}

async function open(activeViewId: string, attach: (chatId: string, info: ChatInfo) => ChatAttachResult): Promise<void> {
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
    machine.answer('chat.attach', ({ chatId }) => attach(chatId, infos[chatId] ?? chatInfoOf(chatId)));
    workspace = await openFakeWorkspace(machine, { views: [MAIN, LEAD] }, { activeViewId, views: {} });
    page = mount();
    await page.renderApp();
    await act(async () => {
        for (const [chatId, info] of Object.entries(infos)) {
            machine.emit('chat.status', { chatId, info });
        }
        useTasks.getState().putTask(useEndpoints.getState().activeId, TASK);
    });
    await until(() => needsYouRow() !== null);
}

afterEach(async () => {
    await page.unmount();
    workspace.close();
    useTasks.setState({ byEndpoint: {} });
});

describe('the card of a Needs you row', () => {
    test('shows what a hidden sub-agent asks for the chat that waits through it', async () => {
        await open(MAIN.id, (chatId, info) => ({ info, items: chatId === HELPER_ID ? [WRITE] : [] }));
        await hover(needsYouRow()!);

        await until(() => document.body.textContent?.includes('bun run check && bun test') === true);
        expect(machine.requests('chat.attach').some((request) => request.chatId === HELPER_ID)).toBe(true);
    });

    test('shows it too beside the open chat, whose own read of the sub-agent came before the machine had made it', async () => {
        let made = false;
        await open(LEAD.id, (chatId, info) => {
            if (chatId !== HELPER_ID) {
                return { info, items: [HELPER_ROW] };
            }

            if (!made) {
                throw new TransportError('chat-not-found', 'No such chat');
            }

            return { info, items: [WRITE] };
        });
        await until(() => machine.requests('chat.attach').some((request) => request.chatId === HELPER_ID));
        made = true;
        await hover(needsYouRow()!);

        // The open chat may draw a card of its own, inside the page.
        const hoverCard = () => [...document.querySelectorAll('.prompt-card')].find((card) => !page.host.contains(card));
        await until(() => hoverCard()?.textContent?.includes('bun run check && bun test') === true);
    });
});
