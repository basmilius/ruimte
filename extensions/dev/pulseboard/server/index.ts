import { defineNotificationChannel, defineServer, onEvent, storage, unwrap } from '@ruimte/extension/server';
import { HISTORY } from './service';

/* The keys the client reads as `machine` storage, so a count shows without a call. */
export const CHAT_TURNS = 'chatTurns';
export const TERMINAL_TURNS = 'terminalTurns';
export const TOLD = 'told';

/* What Ruimte told the person through Pulseboard, as the view lists it. */
export interface Told {
    title: string;
    body: string;
    reason: 'needsYou' | 'done' | 'limit';
}

const TOLD_KEPT = 20;

// What runs now, so a status that is said twice counts once.
const running = new Set<string>();
// One write at a time: two events in a row would otherwise both read the same count.
let counted: Promise<void> = Promise.resolve();

function count(key: string, id: string, isRunning: boolean): void {
    if (!isRunning) {
        running.delete(id);

        return;
    }

    if (running.has(id)) {
        return;
    }

    running.add(id);
    counted = counted.then(async () => {
        unwrap(await storage.machine.set(key, (unwrap(await storage.machine.get<number>(key)) ?? 0) + 1));
    });
}

onEvent('chat.status', ({ chat, status }) => count(CHAT_TURNS, chat.id, status === 'running'));
onEvent('session.status', ({ node, status }) => count(TERMINAL_TURNS, node.id, status === 'running'));

// Pulseboard reaches nobody outside Ruimte: its channel is the list itself, newest first.
defineNotificationChannel({
    id: 'log',
    title: 'Pulseboard',
    deliver({ title, body, reason }) {
        counted = counted.then(async () => {
            unwrap(await storage.machine.set(TOLD, [{ title, body, reason }, ...(unwrap(await storage.machine.get<Told[]>(TOLD)) ?? [])].slice(0, TOLD_KEPT)));
        });

        return counted;
    }
});

const api = defineServer({
    async history() {
        return HISTORY;
    },
    /* The turns this machine saw start, once every count so far is written. */
    async counts() {
        await counted;

        return { chats: unwrap(await storage.machine.get<number>(CHAT_TURNS)) ?? 0, terminals: unwrap(await storage.machine.get<number>(TERMINAL_TURNS)) ?? 0 };
    }
});

export type PulseboardServer = typeof api;
export default api;
