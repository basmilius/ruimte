import { CodedError } from '@adecore/agents';
import type { Area } from '../area.ts';
import type { DraftStore } from '../chat/draft-store.ts';
import type { ClientAccess } from '../wire.ts';

export interface DraftDeps {
    drafts: DraftStore;
    /* What the person's other devices call this one. */
    deviceOf(access: ClientAccess | undefined): Promise<string | undefined>;
}

/* The person's own devices alone: a peer may ask neither request and hears no event, and no tool or extension reaches the store. */
export function draftArea({ drafts, deviceOf }: DraftDeps): Area {
    return {
        name: 'draft',
        sources: [drafts],
        handlers: (dispatcher) => {
            dispatcher.register('draft.list', () => ({ drafts: drafts.list() }));

            dispatcher.register('draft.set', async (payload, client) => {
                const result = drafts.set(client.id, await deviceOf(client.access), payload);

                if (result === null) {
                    throw new CodedError('node-not-found', `No open project here has a chat ${payload.chatId}`);
                }

                return result;
            });
        }
    };
}
