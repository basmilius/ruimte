import { describe, expect, test } from 'bun:test';
import { voiceReplyOf } from './replies.ts';

const words = {
    activity: (key: string) => key,
    machine: (endpointId: string) => endpointId,
    color: () => ''
};

describe('Voice replies', () => {
    test('the timeline names a replaced diagram and says how a cancel ended, never by an id', () => {
        const replaced = voiceReplyOf('diagram.replaceContent', { viewId: 'view-1', view: 'Flow', rev: 2, nodes: 1, groups: 0, edges: 0 }, words);
        const cancelled = voiceReplyOf(
            'operation.cancel',
            { operations: [{ operationId: 'git:run-1', status: 'over', detail: 'It was no longer running.' }] },
            words
        );
        expect(replaced.entry?.detail).toBe('Flow');
        expect(cancelled.entry?.detail).toBe('It was no longer running.');
    });

    test('an approval a chat waits on is answered with chat.approve', () => {
        expect(voiceReplyOf('chat.inspect', { chat: 'Shop', approvals: [{ requestId: 'r1' }] }, words).message).toBe(
            '“Shop” waits for 1 approval. Answer one with chat.approve only when the user has decided on it.'
        );
    });
});
