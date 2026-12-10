import { describe, expect, test } from 'bun:test';
import { ACTION_ACTOR_KINDS, ACTION_DEFINITIONS, ActionRegistry, mayMoveGroup } from '../index.ts';
import { describeWrites } from './harness.ts';

describeWrites('canvas');

describe('moving to another canvas', () => {
    test('only a person moves a group with everything in it; Voice keeps moving one node at a time', () => {
        expect(ACTION_ACTOR_KINDS.filter(mayMoveGroup)).toEqual(['person']);
        expect(ACTION_DEFINITIONS['node.moveToView'].actors).toEqual(['person', 'voice']);
    });

    test('a move to a new canvas takes its name, and the selection moves for a person alone', async () => {
        const registry = new ActionRegistry<void>({
            'canvas.moveToView': (input) => ({
                output: {
                    viewId: input.viewId,
                    view: 'Board',
                    targetViewId: 'fresh',
                    target: input.newViewName ?? 'Archive',
                    created: input.newViewName !== null,
                    movedIds: input.ids,
                    droppedEdges: { context: 0, target: 0, origin: 0, other: 0 }
                }
            })
        });
        const input = { viewId: 'board', ids: ['chat-1'], targetViewId: null, newViewName: '  Split off ' };

        expect(await registry.execute('canvas.moveToView', input, { actor: { kind: 'person', id: 'person-1' }, context: undefined })).toMatchObject({
            status: 'completed',
            output: { target: 'Split off', created: true, movedIds: ['chat-1'] }
        });
        for (const kind of ['voice', 'agent', 'automation', 'extension'] as const) {
            expect(await registry.execute('canvas.moveToView', input, { actor: { kind, id: `${kind}-1` }, context: undefined })).toMatchObject({
                status: 'failed',
                error: { code: 'forbidden-action' }
            });
        }
    });
});
