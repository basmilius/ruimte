import { expect, test } from 'bun:test';
import { ActionRegistry } from '../index.ts';

test('canvas.moveToView trims the name of the new canvas it moves to', async () => {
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
});
