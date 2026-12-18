import { defineCommand, defineSidebarCard, defineView, defineVoiceAction, getServer, onEvent, storage } from '@ruimte/extension/client';
import type { PulseboardServer } from '../server/index';

// Turns that ended while this computer had Ruimte open, in `computer` storage, where the view reads it.
const FINISHED = 'finished';

/* A count this computer cannot read starts again from none. */
async function finished(): Promise<number> {
    const stored = await storage.computer.get<number>(FINISHED);

    return stored.ok ? (stored.value ?? 0) : 0;
}

const view = defineView({ id: 'activity', title: 'Pulseboard', icon: 'activity', component: () => import('./ActivityView') });

defineSidebarCard({ id: 'now', title: 'Pulseboard', component: () => import('./NowCard') });
defineCommand({ id: 'open', title: 'Pulseboard: open the activity', run: () => view.open() });

// One count at a time, so two turns that end together are both counted.
let counting = Promise.resolve();

// A count this computer refused to keep is one turn short, which is no reason to stop the next.
onEvent('chat.turnFinished', () => {
    counting = counting.then(async () => {
        await storage.computer.set(FINISHED, (await finished()) + 1);
    });
});

defineVoiceAction({
    id: 'activity',
    description: 'Says how many turns the agents of this machine started, and how many ended while this computer watched',
    run: async () => {
        const ended = await finished();
        const counts = await getServer<PulseboardServer>().counts();

        if (!counts.ok) {
            return `${ended} turns ended here. The machine could not say how many it started.`;
        }

        return `The machine started ${counts.value.chats} turns in chats and ${counts.value.terminals} in terminals. ${ended} ended while this computer watched.`;
    }
});
