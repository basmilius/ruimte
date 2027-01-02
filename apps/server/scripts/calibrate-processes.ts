import { appendFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { ChatListResult, ProcessesAlerts, ProcessesSampleEvent, SessionListResult } from '@ruimte/contracts';
import { ruimteHome } from '@ruimte/service/runtime';
import { readLocalSecret } from '../src/auth/local-secret.ts';

/*
 * Samples process metrics and agent status every two seconds for stuck-warning calibration. Output
 * is JSONL under `$RUIMTE_HOME/processes`; `--port`, `--minutes` and `--home` override the defaults.
 */
const { values } = parseArgs({
    args: process.argv.slice(2),
    options: {
        port: { type: 'string', default: '4210' },
        minutes: { type: 'string', default: '60' },
        home: { type: 'string', default: ruimteHome() }
    },
    strict: true
});

const folder = join(values.home, 'processes');
await mkdir(folder, { recursive: true });
const file = join(folder, `calibration-${new Date().toISOString().replace(/[:.]/g, '-')}.jsonl`);

const secret = await readLocalSecret(values.home);

if (secret === null) {
    console.error(`There is no local key in ${values.home}, so no daemon runs from that home`);
    process.exit(1);
}

// The local secret goes in the Authorization header, the only place the daemon takes it from.
const socketOptions: Bun.WebSocketOptions = { headers: { authorization: `Bearer ${secret}` } };
const socket = new WebSocket(`ws://127.0.0.1:${values.port}/ws`, socketOptions as unknown as string[]);
const pending = new Map<string, { resolve(result: unknown): void; reject(reason: Error): void }>();
let alerts: ProcessesAlerts['alerts'] = [];
let lines = 0;

function request<T>(type: string, payload: unknown): Promise<T> {
    return new Promise((resolve, reject) => {
        const id = crypto.randomUUID();
        pending.set(id, { resolve: (result) => resolve(result as T), reject });
        socket.send(JSON.stringify({ id, type, payload }));
    });
}

async function record(sample: ProcessesSampleEvent): Promise<void> {
    const [sessions, chats] = await Promise.all([request<SessionListResult>('session.list', {}), request<ChatListResult>('chat.list', {})]);
    const line = {
        at: sample.at,
        machine: sample.machine,
        groups: sample.groups.map((group) => ({
            id: group.id,
            cpu: group.cpu,
            memory: group.memory,
            disk: group.diskRead === null && group.diskWrite === null ? null : (group.diskRead ?? 0) + (group.diskWrite ?? 0),
            processes: group.processes.map((row) => ({ pid: row.pid, name: row.name, family: row.family, cpu: row.cpu, memory: row.memory }))
        })),
        terminals: sessions.sessions.map((session) => ({ id: session.sessionId, exited: session.exited, agent: session.agent })),
        chats: chats.chats.map((chat) => ({ id: chat.chatId, provider: chat.provider, status: chat.status })),
        alerts
    };
    await appendFile(file, `${JSON.stringify(line)}\n`);
    lines++;
}

socket.onmessage = (message) => {
    const frame = JSON.parse(String(message.data)) as {
        id?: string;
        ok?: boolean;
        result?: unknown;
        error?: { message: string };
        event?: string;
        payload?: unknown;
    };
    const asked = frame.id === undefined ? undefined : pending.get(frame.id);
    if (asked) {
        pending.delete(frame.id!);
        if (frame.ok) {
            asked.resolve(frame.result);
        } else {
            asked.reject(new Error(frame.error?.message ?? 'The daemon refused a request without a reason'));
        }
    } else if (frame.event === 'processes.sample') {
        void record(frame.payload as ProcessesSampleEvent);
    } else if (frame.event === 'processes.alerts') {
        alerts = (frame.payload as ProcessesAlerts).alerts;
    }
};
socket.onclose = () => {
    console.log(`The socket closed after ${lines} samples; ${file}`);
    process.exit(0);
};

await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error(`Nothing answers on port ${values.port}`));
});
alerts = (await request<ProcessesAlerts>('processes.listAlerts', {})).alerts;
await request('processes.subscribe', { scope: 'ruimte', sort: 'cpu' });
console.log(`Logging to ${file} for ${values.minutes} minutes`);
setTimeout(
    () => {
        socket.close();
    },
    Number(values.minutes) * 60_000
);
