import { expect, test } from 'bun:test';
import { wakePrompt } from '@adecore/agents/coordination';
import type { ChatQuestionItem, Task } from '@ruimte/contracts';
import { taskWords } from './words.ts';

const CHATS = new Set(['chat-a', 'chat-c']);
const TASK_WORDS = taskWords((childId) => CHATS.has(childId));

function task(id: string, overrides: Partial<Task> = {}): Task {
    return {
        id,
        projectId: 'project',
        parentId: 'chat-lead',
        childId: `chat-${id}`,
        title: `Title ${id}`,
        prompt: 'do it',
        status: 'done',
        result: { text: `result of ${id}`, source: 'turn', at: 1 },
        createdAt: 1,
        settledAt: 2,
        wake: 'pending',
        ...overrides
    };
}

function question(questions: ChatQuestionItem['questions']): ChatQuestionItem {
    return { id: 'question-r1', kind: 'question', createdAt: 1, turnId: null, requestId: 'r1', questions, answers: null, state: 'pending' };
}

test("a child's question is answered with agent_answer and its fields", () => {
    const one = question([{ id: 'q1', header: 'Pick', question: 'Which?', choices: [], multiSelect: true }]);
    const two = question([
        { id: 'q1', header: 'Pick', question: 'Which?', choices: [], multiSelect: false },
        { id: 'q2', header: 'Why', question: 'Why?', choices: [], multiSelect: false }
    ]);
    expect(TASK_WORDS.answerCall?.('chat-a', one)).toBe(
        'agent_answer with id "chat-a", request "r1" and answer "<a choice label as written, or your own words>", several labels in one answer separated by a comma'
    );
    expect(TASK_WORDS.answerCall?.('chat-a', two)).toBe(
        `agent_answer with id "chat-a", request "r1" and answers '{"q1":"...","q2":"..."}', one answer per question id`
    );
});

test('a wake says how to give a settled chat more work', () => {
    const prompt = wakePrompt([task('a')], TASK_WORDS);
    expect(prompt).toEndWith('task_list with id a reads its result. task_new on this node gives it more work in the same chat, with what it already knows.');
});

test('a wake offers no task_new for a terminal or for an agent on another machine', () => {
    expect(wakePrompt([task('shell')], TASK_WORDS)).not.toContain('task_new');
    expect(wakePrompt([task('a', { machine: 'machine-b' })], TASK_WORDS)).not.toContain('task_new');

    const mixed = wakePrompt([task('shell'), task('c')], TASK_WORDS);
    expect(mixed).toContain('task_list with id shell reads its result.\n\n');
    expect(mixed).toContain('task_list with id c reads its result. task_new on this node');
});
