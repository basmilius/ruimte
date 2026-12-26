import { expect, test } from 'bun:test';
import { viewFileHandlers } from './view-files.ts';

test.each(['open', 'scene'] as const)('%s keeps no hold on a view for a client that went while it was read', async (request) => {
    const held = new Set<string>();
    const { promise: read, resolve: land } = Promise.withResolvers<void>();
    const handlers = viewFileHandlers<string, never>({
        open: async (_projectId, _viewId, clientId) => {
            await read;
            held.add(clientId);

            return 'document';
        },
        save: async () => 1,
        close: (_projectId, _viewId, clientId) => void held.delete(clientId),
        copy: async () => undefined
    });
    const ref = { projectId: 'project-1', viewId: 'view-1' };
    const stays = { id: 'stays', closed: false, send: () => undefined };
    const goes = { id: 'goes', closed: false, send: () => undefined };
    const ask = (client: typeof stays) => (request === 'open' ? handlers.open(ref, client) : handlers.scene(ref, client, (document) => document));
    const asked = [ask(stays), ask(goes)];

    goes.closed = true;
    land();
    await Promise.all(asked);

    expect([...held]).toEqual(['stays']);
});
