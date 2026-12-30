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

/* How often each chat was cleared in this window, by `endpointKey`. A machine tells of a clear only who has the thread open, which a list does not. */
const useClears = create<Record<string, number>>(() => ({}));

export function noteChatCleared(endpointId: string, chatId: string): void {
    const key = endpointKey(endpointId, chatId);
    useClears.setState((clears) => ({ [key]: (clears[key] ?? 0) + 1 }));
}

const NONE_ANSWERED: Readonly<Record<string, string>> = {};

/* Where a chat is, so its next turn, crash or cleared thread asks again. */
function placeIn(info: FromMachine<ChatInfo> | undefined, clears: number): string {
    return [clears, info?.usage.turns, info?.status === 'error', info?.failure?.at, info?.agentSessionId].join(' ');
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
    const clears = useClears();
    const [answered, setAnswered] = useState(NONE_ANSWERED);
    const answers = connection.status === 'open' && machineAnswers(connection, 'chat.glances');

    // What a chat did while the link was gone may never be told, so every one is asked for again.
    if (!answers && answered !== NONE_ANSWERED) {
        setAnswered(NONE_ANSWERED);
    }

    const glances = new Map<string, ChatGlance>();
    const due: [chatId: string, place: string][] = [];
    let later = now;

    for (const { id } of chats.toReversed()) {
        const key = endpointKey(endpointId, id);
        const info = statuses[key]?.info;
        const glance = stored[key];
        const place = placeIn(info, clears[key] ?? 0);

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

            useStoredGlances.setState((before) => {
                const next = { ...before };

                for (const [id] of places) {
                    const glance = answer.glances[id];

                    if (glance === undefined) {
                        // Its record is gone, as after a delete that was undone, and its words with it.
                        delete next[endpointKey(endpointId, id)];
                    } else {
                        next[endpointKey(endpointId, id)] = glance;
                    }
                }

                return next;
            }, true);
            // Also the chats the machine left out, which it would leave out again.
            setAnswered((before) => ({ ...before, ...Object.fromEntries(places.map(([id, place]) => [endpointKey(endpointId, id), place])) }));
        });

        return () => {
            outdated = true;
        };
    }, [answers, asked, endpointId]);

    return glances;
}
