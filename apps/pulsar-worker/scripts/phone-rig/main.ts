import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { LoginStartQuerySchema, PushAlertContentSchema, type PushAlertContent } from '@ruimte/pulsar';
import { parseBrokerArgs } from '../../../pulsar-broker/src/config.ts';
import { startBroker } from '../../../pulsar-broker/src/server.ts';
import type { Env } from '../../src/env.ts';
import addressBook from '../../src/index.ts';
import { storeLoginCode } from '../../src/login.ts';
import { createSession } from '../../src/sessions.ts';
import { newPair } from '../../src/test/accounts.ts';
import { d1 } from '../../src/test/sqlite-d1.ts';
import { ALERT_HEADER } from './alert-header.ts';
import { emptyLog, run } from './run.ts';
import { boot, buildApp, BUNDLE_ID, openApp, ownSimulator } from './simulator.ts';
import { certificate, home, openBook, project, readKeys, readyFolders, readyProject, root } from './state.ts';

/*
 * The iPhone app of this checkout in a simulator, signed in to an account, address book, broker and machine of its own
 * on this Mac, so nothing touches anybody's account or the machine of `bun dev`. Nothing reaches pulsar.ruimte.app or
 * Apple: signing in answers at once with the rig's account, and a push goes into the simulator with `simctl push`.
 * While it runs, a second call only builds the app again and opens it.
 * Usage: bun run dev:phone [--simulator <udid>]
 */

const DAEMON_PORT = 4311;
const BROKER_PORT = 4312;
const BROKER_TLS_PORT = 4313;
const BOOK_PORT = 4314;
const BOOK_TLS_PORT = 4315;
const BOOK_ORIGIN = `https://localhost:${BOOK_TLS_PORT}`;
const START_TIMEOUT_MS = 30_000;

const { values } = parseArgs({ options: { simulator: { type: 'string' } } });

const simulator = values.simulator ?? (await ownSimulator());
const buildLog = join(root, 'build.log');

function healthy(): Promise<boolean> {
    return fetch(`http://127.0.0.1:${DAEMON_PORT}/health`).then(
        (response) => response.ok,
        () => false
    );
}

await Promise.all([readyFolders(), boot(simulator)]);

const tls = await certificate(simulator);

if (await healthy()) {
    await openApp(simulator, await buildApp(simulator, buildLog), BOOK_ORIGIN);
    console.log(`ready\tthe app is up to date in simulator ${simulator}, on the machine that already runs`);
    process.exit(0);
}

const keys = await readKeys();
const { sqlite, account } = openBook();
const unlimited = { limit: async () => ({ success: true }) };

const env: Env = {
    DB: d1(sqlite),
    PUBLIC_ORIGIN: BOOK_ORIGIN,
    GITHUB_CLIENT_ID: 'phone-rig',
    GITHUB_CLIENT_SECRET: 'phone-rig',
    STATEMENT_PRIVATE_KEY: keys.statement.der,
    APNS_SANDBOX_KEY: keys.apns,
    APNS_SANDBOX_KEY_ID: 'rig',
    APNS_TEAM_ID: 'rig',
    APNS_TOPIC: BUNDLE_ID,
    RATE_LIMIT_5: unlimited,
    RATE_LIMIT_10: unlimited,
    RATE_LIMIT_20: unlimited,
    RATE_LIMIT_30: unlimited,
    RATE_LIMIT_60: unlimited,
    RATE_LIMIT_120: unlimited,
    RATE_LIMIT_240: unlimited
};

const alerts = new Map<string, PushAlertContent>();

function categoryOf(alert: PushAlertContent): string | null {
    const kinds = new Set(alert.choices?.map((choice) => choice.kind));

    if (alert.kind === 'approval' && kinds.has('allow') && kinds.has('deny')) {
        return kinds.has('remember') ? 'ruimte.approval.remember' : 'ruimte.approval';
    }

    return alert.kind === 'turn' && alert.target === 'chat' ? 'ruimte.turn' : null;
}

/* `simctl push` starts no notification extension, so this writes what `NotificationService.swift` makes of the envelope. */
function opened(payload: string): string {
    const push = JSON.parse(payload) as { aps: Record<string, unknown>; ruimte?: { id: string; machineId: string } };
    const alert = push.ruimte && alerts.get(push.ruimte.id);

    if (!push.ruimte || !alert) {
        return payload;
    }

    const category = categoryOf(alert);

    return JSON.stringify({
        ...push,
        aps: {
            ...push.aps,
            alert: { title: alert.title, body: alert.body },
            'thread-id': push.ruimte.machineId,
            ...(category === null ? {} : { category }),
            ...(alert.kind === 'approval' || alert.timeSensitive ? { 'interruption-level': 'time-sensitive' } : {})
        }
    });
}

/*
 * What would have gone to Apple goes into the simulator, and into a file to look at afterwards. While a file named
 * `offline` stands in the root every push fails, to see the machine try again.
 */
async function deliver(request: Request): Promise<Response> {
    const payload = await request.text();
    const type = request.headers.get('apns-push-type') ?? 'alert';

    if (await Bun.file(join(root, 'offline')).exists()) {
        console.log(`push\t${type} refused, ${join(root, 'offline')} exists`);

        return Response.json({ reason: 'ServiceUnavailable' }, { status: 503 });
    }

    await Bun.write(join(root, 'pushes', `${Date.now()}-${type}.json`), payload);

    // Since iOS 27.3 `simctl push` refuses a push that shows nothing.
    if (type === 'liveactivity' || type === 'background') {
        console.log(`push\t${type} kept as a file, simctl delivers none`);

        return new Response(null, { status: 200 });
    }

    return run(['xcrun', 'simctl', 'push', simulator, BUNDLE_ID, '-'], opened(payload)).then(
        () => {
            console.log(`push\t${type}`);

            return new Response(null, { status: 200 });
        },
        (e: unknown) => {
            console.error(`push\t${type} failed: ${e instanceof Error ? e.message : String(e)}`);

            return Response.json({ reason: 'InternalServerError' }, { status: 500 });
        }
    );
}

const realFetch = globalThis.fetch;

globalThis.fetch = Object.assign(
    (input: string | URL | Request, init?: RequestInit) => {
        const request = new Request(input, init);

        return new URL(request.url).hostname === 'api.sandbox.push.apple.com' ? deliver(request) : realFetch(input, init);
    },
    { preconnect: realFetch.preconnect }
);

const context = { waitUntil: () => undefined, passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;

function book(request: Request): Promise<Response> {
    return Promise.resolve(addressBook.fetch!(request as never, env, context));
}

async function answer(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/auth/github/start') {
        const query = LoginStartQuerySchema.parse(Object.fromEntries(url.searchParams));
        const back = new URL(query.redirect_uri);

        back.searchParams.set('code', await storeLoginCode(env.DB, account.id, query.redirect_uri, query.code_challenge));
        back.searchParams.set('state', query.state);

        return Response.redirect(back.toString(), 302);
    }

    const words = request.headers.get(ALERT_HEADER);

    if (url.pathname === '/v1/push' && words !== null) {
        const { id } = (await request.clone().json()) as { id: string };
        alerts.set(id, PushAlertContentSchema.parse(JSON.parse(decodeURIComponent(words))));
    }

    const response = await book(request);

    if (url.pathname === '/v1/device/start' && response.ok) {
        const { userCode } = (await response.clone().json()) as { userCode: string };
        const person = await createSession(env.DB, account, 'Phone rig', newPair().publicKey);

        await book(
            new Request(new URL('/v1/device/approve', url), {
                method: 'POST',
                headers: { authorization: `Bearer ${person.accessToken}`, 'content-type': 'application/json' },
                body: JSON.stringify({ userCode })
            })
        );
    }

    if (response.status >= 400) {
        console.log(`book\t${request.method} ${url.pathname} ${response.status}`);
    }

    return response;
}

const broker = startBroker(parseBrokerArgs(['--port', String(BROKER_PORT), '--ip-connections-per-minute', '600']));

Bun.serve({ hostname: '127.0.0.1', port: BOOK_PORT, fetch: answer });
Bun.serve({ hostname: '127.0.0.1', port: BOOK_TLS_PORT, tls, fetch: answer });

interface Relay {
    upstream: WebSocket;
    waiting: (string | Uint8Array<ArrayBuffer>)[];
}

Bun.serve<Relay>({
    hostname: '127.0.0.1',
    port: BROKER_TLS_PORT,
    tls,
    fetch(request, server) {
        // The broker signs the name it was dialed under, which the app compares with its own.
        const options = { headers: { host: request.headers.get('host') ?? '' } };
        const upstream = new WebSocket(`ws://127.0.0.1:${BROKER_PORT}`, options as unknown as string[]);

        return server.upgrade(request, { data: { upstream, waiting: [] } }) ? undefined : new Response('Not found', { status: 404 });
    },
    websocket: {
        open(socket) {
            const { upstream, waiting } = socket.data;

            const flush = (): void => {
                for (const message of waiting.splice(0)) {
                    upstream.send(message);
                }
            };

            upstream.onopen = flush;
            upstream.onmessage = (event) => socket.send(event.data as string);
            upstream.onclose = () => socket.close();
        },
        message(socket, message) {
            const { upstream, waiting } = socket.data;

            if (upstream.readyState === WebSocket.OPEN) {
                upstream.send(message);
            } else {
                waiting.push(message as string);
            }
        },
        close(socket) {
            socket.data.upstream.close();
        }
    }
});

// Whatever started the rig may be an agent of an installed Ruimte, whose variables name that machine.
const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('RUIMTE_')));

const daemonEnv = {
    ...inherited,
    RUIMTE_HOME: home,
    RUIMTE_PULSAR_URL: `http://127.0.0.1:${BOOK_PORT}`,
    RUIMTE_PULSAR_TEST_STATEMENT_KEY: keys.statement.publicKey,
    PHONE_RIG_ADDRESS_BOOK: `http://127.0.0.1:${BOOK_PORT}`
};

const server = join(import.meta.dir, '../../../server');

const daemon = Bun.spawn(
    [
        ...['bun', '--conditions=source', '--watch', '--preload', join(import.meta.dir, 'local-address-book.ts'), 'src/main.ts'],
        ...['--port', String(DAEMON_PORT), '--label', 'Phone rig', '--no-hooks', '--no-stun', '--no-lan', '--no-price-fetch', '--no-model-fetch'],
        ...['--broker', `ws://127.0.0.1:${BROKER_PORT}`, '--broker-advertise', `wss://localhost:${BROKER_TLS_PORT}`]
    ],
    { cwd: server, env: daemonEnv, stdout: await emptyLog(join(root, 'daemon.log')), stderr: 'inherit' }
);

async function stop(code: number): Promise<void> {
    daemon.kill('SIGTERM');
    await daemon.exited;
    await broker.stop();
    process.exit(code);
}

process.on('SIGINT', () => void stop(0));
process.on('SIGTERM', () => void stop(0));

async function untilHealthy(): Promise<void> {
    const deadline = Date.now() + START_TIMEOUT_MS;

    while (Date.now() < deadline) {
        if (await healthy()) {
            return;
        }

        await Bun.sleep(250);
    }

    throw new Error(`the machine did not start; see ${join(root, 'daemon.log')}`);
}

/* Puts the machine on the rig's account; one that is on it already stays there. */
async function register(): Promise<void> {
    if (sqlite.query('SELECT 1 FROM machine WHERE account_id = ?').get(account.id) !== null) {
        return;
    }

    await run([
        'env',
        ...Object.entries(daemonEnv).map(([name, value]) => `${name}=${value}`),
        ...['bun', '--conditions=source', join(server, 'src/main.ts'), 'login', '--port', String(DAEMON_PORT)]
    ]);
}

async function openProject(): Promise<void> {
    const secret = (await readFile(join(home, 'local.key'), 'utf8')).trim();
    const options = { headers: { authorization: `Bearer ${secret}` } };
    // Bun's WebSocket takes headers, the DOM's type does not.
    const socket = new WebSocket(`ws://127.0.0.1:${DAEMON_PORT}/ws`, options as unknown as string[]);

    await new Promise<void>((resolve, reject) => {
        socket.onopen = () => socket.send(JSON.stringify({ id: '1', type: 'project.open', payload: { folder: project, name: 'Phone rig' } }));
        socket.onerror = () => reject(new Error('the machine closed the socket'));

        socket.onmessage = (event) => {
            const frame = JSON.parse(String(event.data)) as { id?: string; ok?: boolean; error?: { message: string } };

            if (frame.id === '1') {
                if (frame.ok) {
                    resolve();
                } else {
                    reject(new Error(frame.error?.message));
                }
            }
        };
    });
    // Left open: the project closes with its last client.
}

async function startMachine(): Promise<void> {
    await untilHealthy();
    await register();
    await readyProject();
    await openProject();
}

try {
    const [app] = await Promise.all([buildApp(simulator, buildLog), startMachine()]);

    await openApp(simulator, app, BOOK_ORIGIN);
} catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    await stop(1);
}

console.log(`root\t${root}`);
console.log(`ready\tthe app is open in simulator ${simulator}`);
console.log('again\trun this once more to build and open the app after a change');
console.log('stop\tCtrl+C');
await daemon.exited;
