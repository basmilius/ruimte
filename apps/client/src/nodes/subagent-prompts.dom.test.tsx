import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { PROMPT_SAMPLES } from '@adecore/agents-react/testing';
import type { ChatApprovalItem, ChatItem, ChatNoteItem, ChatQuestionItem, ChatSubagentItem, ProjectView } from '@ruimte/contracts';
import { act } from 'react';
import { useEndpoints } from '@/state/endpoints';
import { useTasks } from '@/state/tasks';
import { usePromptFront } from '@/surface/canvas/prompt-stack';
import { chatInfoOf } from '../../testing/chat-info';
import { clickOn, layOutChat, mount, until, type Mounted } from '../../testing/dom';
import { buttonWithText } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { taskOf } from '../../testing/task';

const CHILD: ChatSubagentItem = {
    id: 'agent-reviewer',
    kind: 'subagent',
    turnId: null,
    createdAt: 1,
    toolUseId: 'spawn-reviewer',
    description: 'Review the changes',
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
    childId: 'reviewer'
};
const APPROVAL = PROMPT_SAMPLES.find((sample) => sample.label === 'Permission · Command')!.items[0] as ChatApprovalItem;
const QUESTION = PROMPT_SAMPLES.find((sample) => sample.label === 'Question · Single choice')!.items[0] as ChatQuestionItem;

type Surface = 'chat' | 'canvas';

let page: Mounted | undefined;
let workspace: FakeWorkspace | undefined;

afterEach(async () => {
    await page?.unmount();
    workspace?.close();
});

/* Opens the main chat on `surface` with `items` in its thread, while its child waits for an answer to `request`. */
async function open(
    surface: Surface,
    request: ChatApprovalItem | ChatQuestionItem,
    items: readonly ChatItem[]
): Promise<{ machine: FakeMachine; host: HTMLElement }> {
    const machine = new FakeMachine();
    const info = chatInfoOf('reviewer', {
        status: 'needs-you',
        requests: [{ requestId: request.requestId, itemId: request.id, kind: request.kind, createdAt: request.createdAt }]
    });
    machine.answer('chat.list', () => ({ chats: [info] }));
    machine.answer('chat.attach', ({ chatId }) =>
        chatId === 'reviewer'
            ? { info, items: [], history: { start: 10, cursor: 'older-items' }, pending: [request] }
            : { info: chatInfoOf(chatId), items: [...items] }
    );

    const view: ProjectView =
        surface === 'chat'
            ? { kind: 'chat', id: 'main-chat', name: 'Main', node: { provider: 'claude' } }
            : {
                  kind: 'canvas',
                  id: 'main-canvas',
                  name: 'Main',
                  nodes: [{ kind: 'chat', id: 'main-chat', title: 'Main agent', x: 0, y: 0, w: 480, h: 520 }],
                  texts: [],
                  edges: [],
                  layouts: []
              };

    workspace = await openFakeWorkspace(machine, { views: [view] }, { activeViewId: view.id, views: {} });
    page = mount();
    await page.renderApp();
    const { host } = page;
    await until(() => host.querySelector('.prompt-card') !== null);

    return { machine, host };
}

describe('sub-agent prompts in the main chat', () => {
    test.each([
        { request: APPROVAL, surface: 'chat' as const },
        { request: QUESTION, surface: 'canvas' as const }
    ])('answers a child $request.kind from its main $surface without opening the child conversation', async ({ request, surface }) => {
        const { machine, host } = await open(surface, request, [CHILD]);
        const card = host.querySelector('.prompt-card')!;
        expect(card.textContent).toContain('Review the changes');
        const button = (label: string) => buttonWithText(label, card);
        if (request.kind === 'approval') {
            await act(async () => machine.drop());
            expect(button('Allow')!.disabled).toBe(true);
            await clickOn(button('Allow'));
            expect(machine.requests('chat.approve')).toEqual([]);
            await act(async () => machine.reopen());
            await until(() => !button('Allow')!.disabled);
            await clickOn(button('Allow'));
            await until(() => machine.requests('chat.approve').length === 1);
            expect(machine.requests('chat.approve')[0]).toMatchObject({ chatId: 'reviewer', requestId: request.requestId, decision: 'allow' });
        } else {
            await clickOn([...card.querySelectorAll('[role="radio"]')].find((entry) => entry.textContent?.includes('All three')) ?? null);
            await clickOn(button('Answer'));
            await until(() => machine.requests('chat.answer').length === 1);
            expect(machine.requests('chat.answer')[0]).toMatchObject({ chatId: 'reviewer', requestId: request.requestId, answers: { endpoints: 'All three' } });
        }
        await act(async () => machine.emit('chat.status', { chatId: 'reviewer', info: chatInfoOf('reviewer') }));
        await until(() => host.querySelector('.prompt-card') === null);
        expect(machine.requests('chat.subagent')).toEqual([]);
    });
});

describe('the note a waiting child leaves its main chat', () => {
    const task = taskOf('task-reviewer', { projectId: 'project-atlas', parentId: 'main-chat', childId: 'reviewer', title: 'Review the changes' });
    const note: ChatNoteItem = {
        id: `waiting-reviewer-${APPROVAL.requestId}`,
        kind: 'note',
        turnId: null,
        createdAt: 2,
        level: 'info',
        text: 'Review the changes waits for a person to approve a command. This did not wake you.',
        from: 'reviewer'
    };

    const openWithNote = async (surface: Surface): Promise<HTMLElement> => {
        const { host } = await open(surface, APPROVAL, [CHILD, note]);
        await act(async () => useTasks.getState().putTask(useEndpoints.getState().activeId, task));
        await until(() => openButton(host) !== null);

        return host;
    };

    const openButton = (host: HTMLElement) => buttonWithText('Open to answer', host);

    let restoreLayout: () => void;

    beforeEach(() => {
        restoreLayout = layOutChat();
    });

    afterEach(async () => {
        await page?.unmount();
        restoreLayout();
        useTasks.getState().forget(useEndpoints.getState().activeId);
    });

    test('leads to the card in the main chat view', async () => {
        const host = await openWithNote('chat');
        await act(async () => (document.activeElement as HTMLElement | null)?.blur());
        await clickOn(openButton(host));

        expect(host.querySelector('.prompt-card')!.contains(document.activeElement)).toBe(true);
    });

    test('brings the card to the front of the canvas stack', async () => {
        const host = await openWithNote('canvas');
        await clickOn(openButton(host));

        await until(() => usePromptFront.getState().request === null);
    });
});
