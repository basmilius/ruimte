import { describe, expect, test } from 'bun:test';
import { ActionRegistry } from '../index.ts';
import { describeWrites } from './harness.ts';

describeWrites('canvas');

describe('moving to another canvas', () => {
    test('a move to a new canvas takes its name, and a person, an agent or an extension moves items; a person says nothing about lines', async () => {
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
        for (const kind of ['agent', 'extension'] as const) {
            expect(
                await registry.execute('canvas.moveToView', { ...input, dropLines: true }, { actor: { kind, id: `${kind}-1` }, context: undefined })
            ).toMatchObject({ status: 'completed' });
        }
        expect(
            await registry.execute('canvas.moveToView', { ...input, dropLines: true }, { actor: { kind: 'person', id: 'person-1' }, context: undefined })
        ).toMatchObject({ status: 'failed', error: { code: 'forbidden-field' } });
        for (const kind of ['voice', 'automation'] as const) {
            expect(await registry.execute('canvas.moveToView', input, { actor: { kind, id: `${kind}-1` }, context: undefined })).toMatchObject({
                status: 'failed',
                error: { code: 'forbidden-action' }
            });
        }
    });
});
