import { useChats } from '@adecore/agents-react/state';
import { CHAT_GLANCES_MAX, type ChatGlance, type ViewChat } from '@ruimte/contracts';
import { useEffect } from 'react';
import { create } from 'zustand';
import { useEndpointId } from '@/state/current-endpoint';
import { endpointKey } from '@/state/keys';
import { transportFor } from '@/transport';
import { orNull } from '@/transport-api/transport';
import { useMachineAnswers } from '@/transport/features';

interface StoredGlance extends ChatGlance {
    /* Where the chat was when it was asked for, so its next turn or crash asks again. Null for a chat its machine had not loaded. */
    at: string | null;
}

/* What the machine said of each chat, by `endpointKey`. Kept, so a list opens with the lines it had. */
export const useStoredGlances = create<Record<string, StoredGlance>>(() => ({}));

/*
 * When each chat started and what it last said, by id. A chat is asked for once, and again after each of its turns.
 * One the machine cannot say, as of a design a teammate shared, takes the moment of the one started after it.
 */
export function useDesignChatGlances(chats: readonly ViewChat[], now: number): ReadonlyMap<string, ChatGlance> {
    const endpointId = useEndpointId();
    const activity = useChats((state) => state.activityByKey);
    const stored = useStoredGlances();
    const answers = useMachineAnswers(endpointId, 'chat.glances');
    const glances = new Map<string, ChatGlance>();
    const due: [chatId: string, at: string | null][] = [];
    let later = now;

    for (const { id } of chats.toReversed()) {
        const key = endpointKey(endpointId, id);
        const info = activity[key]?.info;
        const glance = stored[key];
        const at = info === undefined ? null : `${info.usage.turns} ${info.status === 'error'}`;

        if (glance === undefined || (at !== null && glance.at !== at)) {
            due.push([id, at]);
        }

        later = info?.createdAt ?? glance?.startedAt ?? later;
        glances.set(id, { startedAt: later, line: glance?.line });
    }

    const asked = JSON.stringify(due.slice(0, CHAT_GLANCES_MAX));

    useEffect(() => {
        const askedAt = new Map(JSON.parse(asked) as typeof due);

        if (!answers || askedAt.size === 0) {
            return;
        }

        void orNull('chat.glances', transportFor(endpointId)?.request('chat.glances', { chatIds: [...askedAt.keys()] })).then((answer) => {
            const found = Object.entries(answer?.glances ?? {});

            if (found.length > 0) {
                useStoredGlances.setState(
                    Object.fromEntries(found.map(([id, glance]) => [endpointKey(endpointId, id), { ...glance, at: askedAt.get(id) ?? null }]))
                );
            }
        });
    }, [answers, asked, endpointId]);

    return glances;
}
