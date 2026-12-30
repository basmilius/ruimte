import { describe, expect, test } from 'bun:test';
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

test('the question of a reply is the paragraph it ends with', () => {
    expect(closingQuestion('All green.\n\nShall I merge it,\nor wait?\n')).toBe('Shall I merge it,\nor wait?');
    expect(closingQuestion('Pick one.\n\n```ruimte-ui\n<Choices />\n```')).toBeNull();
    expect(closingQuestion('')).toBeNull();
});
