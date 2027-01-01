import { readdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { ChatEvent, ChatInfo, DirectCompression } from '@ruimte/contracts';
import { leanChatEvent } from '../src/chat/lean-events.ts';
import { directChannel, type RawDataChannel } from '../src/pulsar/data-channel.ts';
import type { SessionEvent } from '../src/wire.ts';

/*
 * What the live events of real chats take on the wire, per kind of client, before and after `leanChats` and
 * `deflate-raw-windows`. The logs are replayed over the daemon's own `directChannel` one frame at a time, the
 * way a chat streams, once chat after chat and once with every chat taking turns.
 *
 *   bun --conditions=source apps/server/scripts/measure-chat-wire.ts [chats folder, default ~/.ruimte/chats] > wire.json
 *
 * It only reads the logs and prints totals, never text of a chat.
 */

interface Client {
    readonly name: string;
    readonly compression: DirectCompression | null;
    readonly lean: boolean;
    /* Whether a status shares the window of its chat, which a machine of before never did. */
    readonly statusJoins: boolean;
}

const CLIENTS: readonly Client[] = [
    { name: 'local before', compression: null, lean: false, statusJoins: false },
    { name: 'local after', compression: null, lean: true, statusJoins: true },
    { name: 'desktop before', compression: 'deflate-raw-stream', lean: false, statusJoins: false },
    { name: 'desktop after', compression: 'deflate-raw-windows', lean: true, statusJoins: true },
    { name: 'ios before', compression: 'deflate-raw', lean: false, statusJoins: false },
    { name: 'ios after', compression: 'deflate-raw-windows', lean: true, statusJoins: true },
    // What an app of now gets from a machine of before, and a machine of now from an app of before.
    { name: 'windows alone', compression: 'deflate-raw-windows', lean: false, statusJoins: true },
    { name: 'lean alone', compression: 'deflate-raw-stream', lean: true, statusJoins: true }
];

interface Logged {
    seq: number;
    event: ChatEvent;
}

let skipped = 0;

interface Totals {
    bytes: number;
    frames: number;
    cpuMs: number;
    byKind: Record<string, number>;
}

/* The lines of a log, without one a crash cut short or the machine is still writing. */
function linesOf(log: string): Logged[] {
    return log.split('\n').flatMap((line) => {
        if (line === '') {
            return [];
        }

        try {
            return [JSON.parse(line) as Logged];
        } catch {
            skipped += 1;
            return [];
        }
    });
}

/* What `announceStatus` of `@adecore/agents` compares before it sends a status. */
function statusKeyOf(info: ChatInfo): string {
    return JSON.stringify([
        info.status,
        info.limit ?? null,
        info.failure ?? null,
        info.resumeAt ?? null,
        info.resumeAtReset ?? null,
        info.delegating ?? false,
        info.subagents ?? [],
        info.background?.map((task) => task.id) ?? [],
        info.requests?.map((request) => request.requestId) ?? [],
        info.goal === undefined ? null : [info.goal.status, info.goal.objective],
        info.queuePaused === true,
        info.queueStops === true,
        info.queueAsked?.turnId ?? null,
        info.queueHeld ?? null,
        info.queue ?? []
    ]);
}

/* The events of one chat as its clients got them, with the status the daemon sends every client when what a chat is doing moves. */
function eventsOf(chatId: string, log: string): SessionEvent[] {
    const events: SessionEvent[] = [];
    let said = '';

    for (const { seq, event } of linesOf(log)) {
        events.push({ event: 'chat.event', payload: { chatId, event, seq } });

        if (event.type !== 'info') {
            continue;
        }

        const { info } = event;
        const state = statusKeyOf(info);

        if (state !== said) {
            said = state;
            events.push({ event: 'chat.status', payload: { chatId, info } });
        }
    }

    return events;
}

function takingTurns(chats: readonly (readonly SessionEvent[])[]): SessionEvent[] {
    const longest = Math.max(0, ...chats.map((events) => events.length));

    return Array.from({ length: longest }, (_, i) => chats.flatMap((events) => events[i] ?? [])).flat();
}

function kindOf(event: SessionEvent): string {
    if (event.event !== 'chat.event') {
        return event.event;
    }

    const inner = event.payload.event;

    return inner.type === 'item' ? `item:${inner.item.kind}` : inner.type;
}

/* The channel reads the source of a frame from how its text begins, so a status that names its event first gets no window. */
function frameOf(event: SessionEvent, { lean, statusJoins }: Client): string {
    const sent = lean ? leanChatEvent(event) : event;

    return JSON.stringify(event.event === 'chat.status' && !statusJoins ? { ...sent, type: 'event' } : { type: 'event', ...sent });
}

async function replay(events: readonly SessionEvent[], client: Client): Promise<Totals> {
    const totals: Totals = { bytes: 0, frames: events.length, cpuMs: 0, byKind: {} };
    const raw: RawDataChannel = {
        readyState: 'open',
        bufferedAmount: 0,
        bufferedAmountLowThreshold: 0,
        send: (piece) => {
            totals.bytes += typeof piece === 'string' ? Buffer.byteLength(piece) : piece.byteLength;
        },
        close: () => undefined,
        onMessage: () => undefined,
        onState: () => undefined,
        onBufferedAmountLow: () => undefined
    };
    const channel = directChannel(raw);

    if (client.compression !== null) {
        channel.deflate(client.compression);
    }

    const before = process.cpuUsage();

    for (const event of events) {
        const sent = totals.bytes;
        channel.send(frameOf(event, client));

        while (channel.bufferedAmount() > 0) {
            await new Promise((resolve) => setImmediate(resolve));
        }

        const kind = kindOf(event);
        totals.byKind[kind] = (totals.byKind[kind] ?? 0) + totals.bytes - sent;
    }

    const used = process.cpuUsage(before);
    totals.cpuMs = Math.round((used.user + used.system) / 1000);
    channel.close(1000, 'done');

    return totals;
}

const folder = process.argv[2] ?? join(homedir(), '.ruimte', 'chats');
const names = (await readdir(folder)).filter((name) => name.endsWith('.log'));
const logs = await Promise.all(names.map((name) => readFile(join(folder, name), 'utf8')));
const chats = logs.map((log, i) => eventsOf(`chat-${i}`, log)).filter((events) => events.length > 0);
const results: Record<string, { oneByOne: Totals; takingTurns: Totals }> = {};

for (const client of CLIENTS) {
    results[client.name] = { oneByOne: await replay(chats.flat(), client), takingTurns: await replay(takingTurns(chats), client) };
}

console.log(JSON.stringify({ chats: chats.length, skippedLines: skipped, results }, null, 2));
