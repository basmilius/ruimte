import { useChats } from '@adecore/agents-react/state';
import type { ViewChat } from '@ruimte/contracts';
import { useEffect } from 'react';
import { create } from 'zustand';
import { useEndpointId } from '@/state/current-endpoint';
import { endpointKey } from '@/state/keys';
import { transportFor } from '@/transport';
import { orNull } from '@/transport-api/transport';
import { useMachineAnswers } from '@/transport/features';

/* When a chat nobody opened since its machine started began, by `endpointKey`. Kept, since it never changes. */
export const useStoredStarts = create<Record<string, number>>(() => ({}));

/*
 * When each chat started, by id. A client knows this only of a chat its machine has loaded, so the rest is asked for.
 * One it cannot say, as of a design a teammate shared, takes the moment of the one started after it.
 */
export function useChatStarts(chats: readonly ViewChat[], now: number): ReadonlyMap<string, number> {
    const endpointId = useEndpointId();
    const activity = useChats((state) => state.activityByKey);
    const stored = useStoredStarts();
    const answers = useMachineAnswers(endpointId, 'chat.startTimes');
    const starts = new Map<string, number>();
    const missing: string[] = [];
    let later = now;

    for (const { id } of chats.toReversed()) {
        const key = endpointKey(endpointId, id);
        const known = activity[key]?.info.createdAt ?? stored[key];

        if (known === undefined) {
            missing.push(id);
        }

        later = known ?? later;
        starts.set(id, later);
    }

    const asked = JSON.stringify(missing);

    useEffect(() => {
        const chatIds = JSON.parse(asked) as string[];

        if (!answers || chatIds.length === 0) {
            return;
        }

        void orNull('chat.startTimes', transportFor(endpointId)?.request('chat.startTimes', { chatIds })).then((answer) => {
            const found = Object.entries(answer?.startedAt ?? {});

            if (found.length > 0) {
                useStoredStarts.setState(Object.fromEntries(found.map(([id, startedAt]) => [endpointKey(endpointId, id), startedAt])));
            }
        });
    }, [answers, asked, endpointId]);

    return starts;
}
