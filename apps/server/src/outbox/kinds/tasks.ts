import { BackgroundLimitWorkSchema, DeliverWaitingWorkSchema, GiveTaskWorkSchema, WakeParentWorkSchema } from '@adecore/agents/coordination';
import { defineOutboxKind } from '../kind.ts';

export const wakeParentKind = defineOutboxKind(WakeParentWorkSchema, {
    parked: {
        chat: 'target',
        alert: true,
        text: (_entry, _title, reason) => `Could not give this chat the results of its tasks: ${reason}`
    }
});

export const giveTaskKind = defineOutboxKind(GiveTaskWorkSchema, {
    parked: { text: (_entry, title, reason) => `Could not give ${title} its task: ${reason}` }
});

export const backgroundLimitKind = defineOutboxKind(BackgroundLimitWorkSchema, {
    parked: {
        text: (_entry, title, reason) => `Could not end the task of ${title} after its background commands ran too long: ${reason}`
    }
});

/* A note about a waiting child was only news. */
export const deliverWaitingKind = defineOutboxKind(DeliverWaitingWorkSchema);
