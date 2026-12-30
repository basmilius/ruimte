import { describe, expect, test } from 'bun:test';
import { compileUiBlock } from '@adecore/intelligent-ui';
import type { ChatQueuedMessage } from '@ruimte/contracts';
import { chatInfoOf } from '../../testing/chat-info';
import { closingQuestion, heldTasks } from './held-tasks';

const TASK: ChatQueuedMessage = { id: 'task', text: 'Tag the release', createdAt: 1 };
const MISSED: ChatQueuedMessage = { id: 'missed', text: 'Use main', createdAt: 1, steering: true, undelivered: 'unsent' };

describe('the tasks that wait for the person', () => {
    test.each([
        ['a question', { queueAsked: { turnId: 'turn' } }, ['task']],
        ['a pause', { queueStops: true }, ['task']],
        ['a stop', { queuePaused: true }, ['task']],
        ['nothing', {}, []],
        ['a limit the machine waits out', { queuePaused: true, resumeAt: 5 }, []],
        ['a pause while a turn runs', { queueStops: true, activeTurnId: 'turn' }, []]
    ])('behind %s', (_name, patch, ids) => {
        expect(heldTasks(chatInfoOf('chat', { queue: [TASK], ...patch })).map(({ id }) => id)).toEqual(ids);
    });

    test('a message the agent never got waits without a pause', () => {
        expect(heldTasks(chatInfoOf('chat', { queue: [MISSED] }))).toEqual([MISSED]);
    });
});

describe('the question of a reply', () => {
    test('is the paragraph it ends with', () => {
        expect(closingQuestion({ text: 'All green.\n\nShall I merge it,\nor wait?\n' })).toEqual({ text: 'Shall I merge it,\nor wait?', options: [] });
        expect(closingQuestion({ text: 'Look.\n\n```ts\nrun();\n```' })).toEqual({ text: null, options: [] });
        expect(closingQuestion({ text: '' })).toEqual({ text: null, options: [] });
    });

    const source = '<Choices><Choice primary context="Merge it into main">Merge it</Choice><Choice>Wait</Choice></Choices>';
    const fence = `\`\`\`ruimte-ui\n${source}\n\`\`\``;

    function offering(before: string, after = ''): Parameters<typeof closingQuestion>[0] {
        const block = { ...compileUiBlock(source, { id: 'pick', final: true }), start: before.length, end: before.length + fence.length };

        return { text: before + fence + after, ui: [block] };
    }

    test.each([
        ['before it', offering('All green.\n\nWhat now?\n\n')],
        ['before it, with a word after', offering('What now?\n\n', '\n\nBoth keep the tests.')],
        ['after it', offering('All green.\n\n', '\n\nWhat now?')]
    ])('comes with the labels of the choices it offers, %s', (_place, reply) => {
        expect(closingQuestion(reply)).toEqual({ text: 'What now?', options: ['Merge it', 'Wait'] });
    });

    test('offers nothing the person chose already', () => {
        const answer = { choiceId: 'pick', label: 'Wait' };
        expect(closingQuestion({ ...offering('What now?\n\n'), uiAnswers: { pick: answer } } as never).options).toEqual([]);
    });
});
