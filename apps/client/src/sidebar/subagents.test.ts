import { describe, expect, test } from 'bun:test';
import type { ChatInfo, ChatSubagentSummary, Task } from '@ruimte/contracts';
import { endpointKey } from '@/state/keys';
import { chatInfoOf } from '../../testing/chat-info';
import { subagentsUnder } from './subagents';

const TASK: Task = {
    id: 'one',
    projectId: 'project',
    parentId: 'lead',
    childId: 'helper',
    title: 'Weather',
    prompt: 'Weather',
    status: 'open',
    result: null,
    createdAt: 1,
    settledAt: null,
    wake: 'pending'
};

const TASK_ROW: ChatSubagentSummary = { id: 'task-one', toolUseId: 'task-one', title: 'Weather', status: 'running', origin: 'ruimte', childId: 'helper' };

function native(id: string, status: ChatSubagentSummary['status'], parentToolUseId?: string): ChatSubagentSummary {
    return { id, toolUseId: id, title: id, status, ...(parentToolUseId === undefined ? {} : { parentToolUseId }) };
}

function under(subagents: ChatSubagentSummary[], { task, helper = {} }: { task?: Task; helper?: Partial<ChatInfo> } = {}, foldedChats: string[] = []) {
    return subagentsUnder(
        { id: 'lead', kind: 'chat' },
        {
            chats: {
                [endpointKey('mac', 'lead')]: { info: chatInfoOf('lead', { subagents }) },
                [endpointKey('mac', 'helper')]: { info: chatInfoOf('helper', helper) }
            },
            sessions: {},
            tasks: task === undefined ? undefined : { [task.id]: task },
            endpointId: 'mac',
            foldedChats
        }
    );
}

describe('the sub-agents under a chat', () => {
    test('are absent for a chat without any, so its row does not fold', () => {
        expect(under([])).toEqual({});
    });

    test('list one level, where a settled one stays at work while an agent below it runs', () => {
        const { subagents } = under([
            native('outer', 'done'),
            native('middle', 'done', 'outer'),
            native('inner', 'running', 'middle'),
            native('other', 'done')
        ]);

        expect(subagents?.map(({ title, word }) => [title, word])).toEqual([
            ['outer', 'running'],
            ['other', 'done']
        ]);
    });

    test('keep a nested one whose parent left the list', () => {
        expect(under([native('inner', 'running', 'gone')]).subagents?.map(({ title }) => title)).toEqual(['inner']);
    });

    test('say of a task what its own chat and its record say', () => {
        expect(under([TASK_ROW], { task: TASK, helper: { status: 'needs-you' } }).subagents?.[0]?.wait).toMatchObject({ kind: 'needs-you' });
        expect(under([TASK_ROW], { task: { ...TASK, paused: { kind: 'usage' } } }).subagents?.[0]).toMatchObject({ word: 'paused', wait: { kind: 'paused' } });
        expect(under([{ ...TASK_ROW, status: 'failed' }], { task: { ...TASK, status: 'cancelled' } }).subagents?.[0]).toMatchObject({
            word: 'cancelled',
            wait: null
        });
    });

    test('are folded only for the chat a person folded', () => {
        expect(under([native('a', 'running')], {}, [endpointKey('mac', 'lead')]).subagentsFolded).toBe(true);
        expect(under([native('a', 'running')], {}, [endpointKey('linux', 'lead')]).subagentsFolded).toBe(false);
    });
});
