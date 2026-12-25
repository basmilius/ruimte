import { generateKeyPairSync } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LoginStartQuerySchema, PushAlertContentSchema, type PushAlertContent } from '@ruimte/pulsar';
import { parseBrokerArgs } from '../../../pulsar-broker/src/config.ts';
import { startBroker } from '../../../pulsar-broker/src/server.ts';
import type { Env } from '../../src/env.ts';
import addressBook from '../../src/index.ts';
import { storeLoginCode } from '../../src/login.ts';
import { createSession, type AccountRow } from '../../src/sessions.ts';
import { newPair } from '../../src/test/accounts.ts';
import { d1, migratedDatabase } from '../../src/test/sqlite-d1.ts';
import { ALERT_HEADER } from './alert-header.ts';

/*
 * An account, address book, broker and machine of its own on this Mac, so the iPhone app signs in and works in a
 * simulator without anybody's account. Nothing reaches pulsar.ruimte.app or Apple: "Sign in with GitHub" answers at
 * once with the rig's account, and a push goes into the simulator with `simctl push`.
 * Usage: bun run phone-rig <simulator udid>
 */

const BUNDLE_ID = 'app.ruimte.mobile';
const DAEMON_PORT = 4311;
const BROKER_PORT = 4312;
const BROKER_TLS_PORT = 4313;
const BOOK_PORT = 4314;
const BOOK_TLS_PORT = 4315;
const START_TIMEOUT_MS = 30_000;

const repository = join(import.meta.dir, '../../../..');
const root = join(tmpdir(), 'ruimte-phone-rig', String(Date.now()));
const simulator = process.argv[2];

if (simulator === undefined) {
    console.error('Usage: bun run phone-rig <simulator udid>');
    process.exit(2);
}

async function run(command: string[], input?: string): Promise<string> {
    const child = Bun.spawn(command, { stdin: input === undefined ? 'ignore' : new Blob([input]), stdout: 'pipe', stderr: 'pipe' });
    const [out, error, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);

    if (code !== 0) {
        throw new Error(`${command.slice(0, 3).join(' ')} failed: ${error.trim() || out.trim()}`);
    }

    return out;
}

/* The app takes only https and wss, so the simulator trusts a root of this run. */
async function certificate(): Promise<{ key: string; cert: string }> {
    const file = (name: string): string => join(root, 'tls', name);

    await mkdir(join(root, 'tls'), { recursive: true });
    await run([
        'openssl',
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-days',
        '7',
        '-subj',
        '/CN=Ruimte phone rig',
        '-keyout',
        file('ca.key'),
        '-out',
        file('ca.pem')
    ]);
    await run(['openssl', 'req', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=localhost', '-keyout', file('key.pem'), '-out', file('request.pem')]);
    await Bun.write(file('leaf.cnf'), 'subjectAltName=DNS:localhost\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n');
    await run([
        'openssl',
        'x509',
        '-req',
        '-days',
        '7',
        '-in',
        file('request.pem'),
        '-CA',
        file('ca.pem'),
        '-CAkey',
        file('ca.key'),
        '-CAcreateserial',
        '-extfile',
        file('leaf.cnf'),
        '-out',
        file('cert.pem')
    ]);
    await run(['xcrun', 'simctl', 'keychain', simulator!, 'add-root-cert', file('ca.pem')]);

    return { key: await readFile(file('key.pem'), 'utf8'), cert: await readFile(file('cert.pem'), 'utf8') };
}

function pkcs8(type: 'ed25519' | 'ec'): { publicKey: string; der: string; pem: string } {
    const pair = type === 'ed25519' ? generateKeyPairSync('ed25519') : generateKeyPairSync('ec', { namedCurve: 'P-256' });

    return {
        publicKey: pair.publicKey.export({ format: 'jwk' }).x ?? '',
        der: pair.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url'),
        pem: pair.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString()
    };
}

const statementKey = pkcs8('ed25519');
const unlimited = { limit: async () => ({ success: true }) };
const account: AccountRow = { id: crypto.randomUUID(), provider: 'github', login: 'phone-rig', displayName: 'Phone Rig' };
const sqlite = migratedDatabase();

const env: Env = {
    DB: d1(sqlite),
    PUBLIC_ORIGIN: `https://localhost:${BOOK_TLS_PORT}`,
    GITHUB_CLIENT_ID: 'phone-rig',
    GITHUB_CLIENT_SECRET: 'phone-rig',
    STATEMENT_PRIVATE_KEY: statementKey.der,
    APNS_SANDBOX_KEY: pkcs8('ec').pem,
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

sqlite
    .query('INSERT INTO account (id, provider, subject, login, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(account.id, 'github', 'phone-rig', account.login, Date.now());
sqlite
    .query('INSERT INTO identity (provider, subject, account_id, login, display_name, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run('github', 'phone-rig', account.id, account.login, account.displayName, Date.now());

const person = await createSession(env.DB, account, 'Phone rig', newPair().publicKey);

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

    if (type === 'liveactivity') {
        console.log('push\tliveactivity kept as a file, simctl delivers none');

        return new Response(null, { status: 200 });
    }

    return run(['xcrun', 'simctl', 'push', simulator!, BUNDLE_ID, '-'], opened(payload)).then(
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

const tls = await certificate();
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
const home = join(root, 'home');

const daemonEnv = {
    ...inherited,
    RUIMTE_HOME: home,
    RUIMTE_PULSAR_URL: `http://127.0.0.1:${BOOK_PORT}`,
    RUIMTE_PULSAR_TEST_STATEMENT_KEY: statementKey.publicKey,
    PHONE_RIG_ADDRESS_BOOK: `http://127.0.0.1:${BOOK_PORT}`
};

const server = join(repository, 'apps/server');

const daemon = Bun.spawn(
    [
        ...['bun', '--conditions=source', '--preload', join(import.meta.dir, 'local-address-book.ts'), 'src/main.ts'],
        ...['--port', String(DAEMON_PORT), '--label', 'Phone rig', '--no-hooks', '--no-stun', '--no-lan', '--no-price-fetch', '--no-model-fetch'],
        ...['--broker', `ws://127.0.0.1:${BROKER_PORT}`, '--broker-advertise', `wss://localhost:${BROKER_TLS_PORT}`]
    ],
    { cwd: server, env: daemonEnv, stdout: Bun.file(join(root, 'daemon.log')), stderr: 'inherit' }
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
        const response = await realFetch(`http://127.0.0.1:${DAEMON_PORT}/health`).catch(() => null);

        if (response?.ok) {
            return;
        }

        await Bun.sleep(250);
    }

    throw new Error(`the machine did not start; see ${join(root, 'daemon.log')}`);
}

async function openProject(folder: string): Promise<void> {
    const secret = (await readFile(join(home, 'local.key'), 'utf8')).trim();
    const options = { headers: { authorization: `Bearer ${secret}` } };
    // Bun's WebSocket takes headers, the DOM's type does not.
    const socket = new WebSocket(`ws://127.0.0.1:${DAEMON_PORT}/ws`, options as unknown as string[]);

    await new Promise<void>((resolve, reject) => {
        socket.onopen = () => socket.send(JSON.stringify({ id: '1', type: 'project.open', payload: { folder, name: 'Phone rig' } }));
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

try {
    await run(['xcrun', 'simctl', 'spawn', simulator, 'defaults', 'write', BUNDLE_ID, 'ruimte.debug.addressBook', env.PUBLIC_ORIGIN]);
    await untilHealthy();
    await run([
        'env',
        ...Object.entries(daemonEnv).map(([name, value]) => `${name}=${value}`),
        'bun',
        '--conditions=source',
        join(server, 'src/main.ts'),
        'login',
        '--port',
        String(DAEMON_PORT)
    ]);

    const project = join(root, 'project');

    await mkdir(project, { recursive: true });
    await Bun.write(join(project, 'README.md'), '# Phone rig\n\nA throwaway project.\n');
    await run(['git', '-C', project, 'init', '--quiet']);
    await openProject(project);
} catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    await stop(1);
}

console.log(`root\t${root}`);
console.log(`ready\txcrun simctl launch ${simulator} ${BUNDLE_ID}`);
console.log('stop\tCtrl+C');
await daemon.exited;
