import { useChats } from '@adecore/agents-react/state';
import { CHAT_GLANCES_MAX, type ChatGlance, type ChatInfo, type FromMachine, type ViewChat } from '@ruimte/contracts';
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { useEndpointId } from '@/state/current-endpoint';
import { endpointKey } from '@/state/keys';
import { transportFor } from '@/transport';
import { orNull } from '@/transport-api/transport';
import { machineAnswers } from '@/transport/features';
import { useEndpointConnection } from '@/transport/status';

/* What the machine last said of each chat, by `endpointKey`. Kept, so a list opens with the lines it had while it asks again. */
export const useStoredGlances = create<Record<string, ChatGlance>>(() => ({}));

/* Where a chat is, so its next turn, crash or cleared thread asks again. Null for a chat its machine has not loaded. */
function placeIn(info: FromMachine<ChatInfo> | undefined): string | null {
    return info === undefined ? null : [info.usage.turns, info.status === 'error', info.failure?.at, info.agentSessionId].join(' ');
}

/*
 * When each chat started and what it last said, by id. Every chat is asked for as the list opens, and again once it
 * moved on or a lost link is back. One the machine cannot say, as of a design a teammate shared, takes the moment of
 * the one started after it.
 */
export function useDesignChatGlances(chats: readonly ViewChat[], now: number): ReadonlyMap<string, ChatGlance> {
    const endpointId = useEndpointId();
    const connection = useEndpointConnection(endpointId);
    // Not `activityByKey`, whose count of turns may be behind.
    const statuses = useChats((state) => state.statusByKey);
    const stored = useStoredGlances();
    const [answered, setAnswered] = useState<Readonly<Record<string, string | null>>>({});
    const answers = connection.status === 'open' && machineAnswers(connection, 'chat.glances');
    const glances = new Map<string, ChatGlance>();
    const due: [chatId: string, place: string | null][] = [];
    let later = now;

    for (const { id } of chats.toReversed()) {
        const key = endpointKey(endpointId, id);
        const info = statuses[key]?.info;
        const glance = stored[key];
        const place = placeIn(info);

        if (answered[key] !== place) {
            due.push([id, place]);
        }

        later = info?.createdAt ?? glance?.startedAt ?? later;
        glances.set(id, { startedAt: later, line: glance?.line });
    }

    const asked = JSON.stringify(due.slice(0, CHAT_GLANCES_MAX));

    useEffect(() => {
        const places = JSON.parse(asked) as typeof due;

        if (!answers || places.length === 0) {
            return;
        }

        // An answer from before a chat moved on would put back words that are gone.
        let outdated = false;

        void orNull('chat.glances', transportFor(endpointId)?.request('chat.glances', { chatIds: places.map(([id]) => id) })).then((answer) => {
            if (outdated || answer === null) {
                return;
            }

            useStoredGlances.setState(Object.fromEntries(Object.entries(answer.glances).map(([id, glance]) => [endpointKey(endpointId, id), glance])));
            // Also the chats the machine left out, which it would leave out again.
            setAnswered((before) => ({ ...before, ...Object.fromEntries(places.map(([id, place]) => [endpointKey(endpointId, id), place])) }));
        });

        return () => {
            outdated = true;
        };
    }, [answers, asked, endpointId]);

    return glances;
}
