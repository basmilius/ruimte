import type { Database } from 'bun:sqlite';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { createHash, generateKeyPairSync, randomBytes, sign, verify } from 'node:crypto';
import { MACHINE_ACTIVITY_NODE, pushCollapseIdMessage, pushMessage, type PushEnvelope } from '@ruimte/pulsar';
import { apnsPayload, deliverApns } from './apns.ts';
import type { Env } from './env.ts';
import { changePushDevice, registerPushDevice, sendPush, type PushDeliverySeams } from './push.ts';
import { fakeRateLimits } from './test/rate-limits.ts';
import { d1, migratedDatabase } from './test/sqlite-d1.ts';

const NOW = 1_900_000_000_000;
const access = 'a'.repeat(43);
const handle = 'h'.repeat(43);
const machineKey = generateKeyPairSync('ed25519');
const machinePublicKey = machineKey.publicKey.export({ format: 'jwk' }).x!;
let sqlite: Database;
let env: Env;
let delivered: PushEnvelope[];
let seams: PushDeliverySeams;

function request(body: unknown, method = 'POST', token = access): Request {
    return new Request('https://pulsar.test/v1/push', {
        method,
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        ...(method === 'DELETE' ? {} : { body: JSON.stringify(body) })
    });
}
function signed(changes: Partial<PushEnvelope> = {}): PushEnvelope {
    const push: PushEnvelope = {
        machineId: 'machine',
        handle,
        id: randomBytes(32).toString('base64url'),
        issuedAt: NOW,
        expiresAt: NOW + 110_000,
        collapseId: 'c'.repeat(43),
        pushType: 'alert',
        ephemeralKey: 'e'.repeat(43),
        nonce: 'n'.repeat(16),
        ciphertext: 'a'.repeat(22),
        signature: '',
        ...changes
    } as PushEnvelope;
    push.signature = sign(null, Buffer.from(pushMessage(push)), machineKey.privateKey).toString('base64url');
    return push;
}

beforeEach(() => {
    sqlite = migratedDatabase();
    sqlite.query('INSERT INTO account (id, provider, subject, created_at) VALUES (?, ?, ?, ?)').run('account', 'github', 'subject', NOW);
    sqlite
        .query('INSERT INTO session (id, account_id, access_hash, access_expires_at, refresh_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run('session', 'account', createHash('sha256').update(access).digest('base64url'), Number.MAX_SAFE_INTEGER, 'refresh', Number.MAX_SAFE_INTEGER, NOW);
    sqlite
        .query('INSERT INTO machine (account_id, id, name, public_key, created_at) VALUES (?, ?, ?, ?, ?)')
        .run('account', 'machine', 'Computer', machinePublicKey, NOW);
    sqlite
        .query('INSERT INTO push_device (handle, account_id, session_id, token, environment, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(handle, 'account', 'session', 'ab'.repeat(32), 'sandbox', NOW);
    env = {
        DB: d1(sqlite),
        PUBLIC_ORIGIN: 'https://pulsar.test',
        APNS_SANDBOX_KEY: 'injected',
        APNS_SANDBOX_KEY_ID: 'test',
        APNS_TEAM_ID: 'test',
        APNS_TOPIC: 'app.ruimte.mobile',
        ...fakeRateLimits()
    };
    sqlite.query('UPDATE push_device SET start_machine_id = ?, start_collapse_id = ?').run('machine', 'c'.repeat(43));
    delivered = [];
    seams = {
        now: () => NOW,
        send: async (_env, _target, push) => {
            delivered.push(push);
            return { ok: true, status: 200 };
        }
    };
});

afterEach(() => {
    sqlite.close();
});

describe('push authorization and routing', () => {
    test('device registration rotates tokens without moving the session-bound handle', async () => {
        const response = await registerPushDevice(request({ token: 'cd'.repeat(32), environment: 'sandbox' }), env);
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ handle });
        expect(sqlite.query('SELECT token FROM push_device').get()).toEqual({ token: 'cd'.repeat(32) });
        expect((await registerPushDevice(request({ token: 'cd'.repeat(32), environment: 'sandbox' }, 'POST', 'b'.repeat(43)), env)).status).toBe(401);
    });

    test('only the registering session can change or delete activity/device tokens', async () => {
        const collapseId = 'c'.repeat(43);
        expect((await changePushDevice(request({ machineId: 'machine', collapseId, token: 'ef'.repeat(32) }, 'PUT'), env, handle, 'update')).status).toBe(204);
        expect((await changePushDevice(request({ token: 'ab'.repeat(32), machineId: 'machine', collapseId }, 'PUT'), env, handle, 'start')).status).toBe(204);
        expect(sqlite.query('SELECT token FROM push_activity').get()).toEqual({ token: 'ef'.repeat(32) });
        const otherAccess = 'b'.repeat(43);
        sqlite
            .query('INSERT INTO session (id, account_id, access_hash, access_expires_at, refresh_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .run(
                'other',
                'account',
                createHash('sha256').update(otherAccess).digest('base64url'),
                Number.MAX_SAFE_INTEGER,
                'refresh-other',
                Number.MAX_SAFE_INTEGER,
                NOW
            );
        expect(
            (await changePushDevice(request({ machineId: 'machine', collapseId, token: 'aa'.repeat(32) }, 'PUT', otherAccess), env, handle, 'update')).status
        ).toBe(404);
        expect((await changePushDevice(request(null, 'DELETE', otherAccess), env, handle, null)).status).toBe(404);
        expect((await changePushDevice(request(null, 'DELETE'), env, handle, null)).status).toBe(204);
        expect(sqlite.query('SELECT * FROM push_activity').all()).toEqual([]);
    });

    test('signatures bind every routing and ciphertext field and replays deliver only once', async () => {
        const push = signed();
        expect((await sendPush(request({ ...push, ciphertext: 'z'.repeat(22) }), env, seams)).status).toBe(403);
        expect((await sendPush(request(push), env, seams)).status).toBe(204);
        expect((await sendPush(request(push), env, seams)).status).toBe(400);
        expect(delivered).toEqual([push]);
    });

    test('revoked sessions, expired sessions, foreign accounts and removed machines cannot receive', async () => {
        sqlite.query('UPDATE session SET revoked_at = ?').run(NOW);
        expect((await sendPush(request(signed()), env, seams)).status).toBe(401);
        sqlite.query('UPDATE session SET revoked_at = NULL, expires_at = ?').run(NOW - 1);
        expect((await sendPush(request(signed()), env, seams)).status).toBe(401);
        sqlite.query('UPDATE session SET expires_at = ?').run(Number.MAX_SAFE_INTEGER);
        sqlite.query('INSERT INTO account (id, provider, subject, created_at) VALUES (?, ?, ?, ?)').run('foreign', 'github', 'foreign-subject', NOW);
        sqlite.query('UPDATE push_device SET account_id = ?').run('foreign');
        expect((await sendPush(request(signed()), env, seams)).status).toBe(401);
        sqlite.query('UPDATE push_device SET account_id = ?').run('account');
        sqlite.query('DELETE FROM machine').run();
        expect((await sendPush(request(signed()), env, seams)).status).toBe(401);
        expect(delivered).toEqual([]);
    });

    test('old/future/expired or overlong validity windows are refused', async () => {
        for (const changes of [{ expiresAt: NOW }, { issuedAt: NOW + 31_000 }, { issuedAt: NOW - 121_000 }, { expiresAt: NOW + 121_000 }]) {
            expect((await sendPush(request(signed(changes)), env, seams)).status).toBe(400);
        }
        expect(delivered).toEqual([]);
    });

    test('a handle is limited after sixty deliveries', async () => {
        for (let i = 0; i < 60; i++) {
            expect((await sendPush(request(signed()), env, seams)).status).toBe(204);
        }
        expect((await sendPush(request(signed()), env, seams)).status).toBe(429);
        expect(delivered.length).toBe(60);
    });

    test('a machine is limited after 120 deliveries across handles below their own limits', async () => {
        const handles = [handle, 'j'.repeat(43), 'k'.repeat(43)];
        for (const [index, deviceHandle] of handles.entries()) {
            if (index === 0) {
                continue;
            }
            sqlite
                .query(
                    'INSERT INTO session (id, account_id, access_hash, access_expires_at, refresh_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
                )
                .run(`session-${index}`, 'account', `access-${index}`, Number.MAX_SAFE_INTEGER, `refresh-${index}`, Number.MAX_SAFE_INTEGER, NOW);
            sqlite
                .query('INSERT INTO push_device (handle, account_id, session_id, token, environment, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
                .run(deviceHandle, 'account', `session-${index}`, 'ab'.repeat(32), 'sandbox', NOW);
        }
        for (let i = 0; i < 120; i++) {
            expect((await sendPush(request(signed({ handle: handles[i % handles.length]! })), env, seams)).status).toBe(204);
        }
        const response = await sendPush(request(signed({ handle: handles[0]! })), env, seams);
        expect(response.status).toBe(429);
        expect(await response.json()).toMatchObject({ error: { code: 'rate-limited' } });
        expect(delivered).toHaveLength(120);
    });

    test('missing APNs configuration never sends and an unregistered token is deleted', async () => {
        expect((await sendPush(request(signed()), { ...env, APNS_SANDBOX_KEY: undefined }, seams)).status).toBe(503);
        expect(delivered).toEqual([]);
        await sendPush(request(signed()), env, { ...seams, send: async () => ({ ok: false, status: 410 }) });
        expect(sqlite.query('SELECT handle FROM push_device').all()).toEqual([]);
    });

    test('registration checks the requested environment without overwriting the other device', async () => {
        const register = (environment: string) => request({ token: 'cd'.repeat(32), environment });
        expect((await registerPushDevice(register('production'), env)).status).toBe(503);
        expect(sqlite.query('SELECT environment, token FROM push_device').all()).toEqual([{ environment: 'sandbox', token: 'ab'.repeat(32) }]);
        const both = { ...env, APNS_PRODUCTION_KEY: 'production-key', APNS_PRODUCTION_KEY_ID: 'production-id' };
        expect((await registerPushDevice(register('production'), both)).status).toBe(200);
        expect(sqlite.query('SELECT environment, token FROM push_device ORDER BY environment').all()).toEqual([
            { environment: 'production', token: 'cd'.repeat(32) },
            { environment: 'sandbox', token: 'ab'.repeat(32) }
        ]);
    });

    test('a shared Worker requires credentials for the registered device environment', async () => {
        const productionOnly = {
            ...env,
            APNS_SANDBOX_KEY: undefined,
            APNS_SANDBOX_KEY_ID: undefined,
            APNS_PRODUCTION_KEY: 'production-key',
            APNS_PRODUCTION_KEY_ID: 'production-id'
        };
        expect((await sendPush(request(signed()), productionOnly, seams)).status).toBe(503);
        sqlite.query("UPDATE push_device SET environment = 'production'").run();
        expect((await sendPush(request(signed()), env, seams)).status).toBe(503);
        expect(delivered).toEqual([]);
        expect((await sendPush(request(signed()), productionOnly, seams)).status).toBe(204);
        expect(delivered).toHaveLength(1);
    });

    test('push-to-start is restricted to the selected conversation and opt-out revokes both routes', async () => {
        const activity = { title: 'Build', phase: 'running' as const, startedAt: NOW };
        const token = 'ef'.repeat(32);
        expect((await changePushDevice(request({ token, machineId: 'machine', collapseId: 'c'.repeat(43) }, 'PUT'), env, handle, 'start')).status).toBe(204);
        expect(
            (await sendPush(request(signed({ pushType: 'liveactivity', activity, collapseId: 'x'.repeat(43) } as Partial<PushEnvelope>)), env, seams)).status
        ).toBe(404);
        expect((await sendPush(request(signed({ pushType: 'liveactivity', activity } as Partial<PushEnvelope>)), env, seams)).status).toBe(204);
        await changePushDevice(request({ machineId: 'machine', collapseId: 'c'.repeat(43), token }, 'PUT'), env, handle, 'update');
        await changePushDevice(request({ token: null }, 'PUT'), env, handle, 'start');
        expect((await sendPush(request(signed({ pushType: 'liveactivity', activity } as Partial<PushEnvelope>)), env, seams)).status).toBe(404);
        expect((await changePushDevice(request({ machineId: 'machine', collapseId: 'c'.repeat(43), token }, 'PUT'), env, handle, 'update')).status).toBe(404);
        expect(delivered.length).toBe(1);
    });

    test('foreground and push starts share one claim; releasing a failed local start permits another start', async () => {
        sqlite.query('UPDATE push_device SET start_token = ?').run('ef'.repeat(32));
        const body = { machineId: 'machine', collapseId: 'c'.repeat(43), token: null, reserve: true };
        const first = await changePushDevice(request(body, 'PUT'), env, handle, 'update', seams);
        expect(await first.json()).toEqual({ reserved: true });
        expect(await (await changePushDevice(request(body, 'PUT'), env, handle, 'update', seams)).json()).toEqual({ reserved: false });
        const activity = { title: 'Build', phase: 'running' as const, startedAt: NOW };
        const push = () => signed({ pushType: 'liveactivity', activity } as Partial<PushEnvelope>);
        await sendPush(request(push()), env, seams);
        expect(delivered.length).toBe(0);
        await changePushDevice(request({ ...body, reserve: false, release: true }, 'PUT'), env, handle, 'update', seams);
        await sendPush(request(push()), env, seams);
        expect(delivered.length).toBe(1);
    });

    test('foreign registration is refused and an early end is delivered after the update token arrives', async () => {
        expect(
            (await changePushDevice(request({ token: 'ab'.repeat(32), machineId: 'foreign', collapseId: 'c'.repeat(43) }, 'PUT'), env, handle, 'start')).status
        ).toBe(404);
        sqlite.query('UPDATE push_device SET start_token = ?').run('ef'.repeat(32));
        const activity = { title: 'Build', phase: 'running' as const, startedAt: NOW };
        await sendPush(request(signed({ pushType: 'liveactivity', activity } as Partial<PushEnvelope>)), env, seams);
        await sendPush(request(signed({ pushType: 'liveactivity', activity: { ...activity, phase: 'done' } } as Partial<PushEnvelope>)), env, seams);
        expect(delivered.length).toBe(1);
        expect(sqlite.query('SELECT pending_push FROM push_activity_start').get()).not.toBeNull();
        await changePushDevice(request({ machineId: 'machine', collapseId: 'c'.repeat(43), token: 'ab'.repeat(32) }, 'PUT'), env, handle, 'update', seams);
        expect(delivered.at(-1)).toMatchObject({ activity: { phase: 'done' } });
        expect(sqlite.query('SELECT * FROM push_activity_start').all()).toEqual([]);
        expect(sqlite.query('SELECT * FROM push_activity').all()).toEqual([]);
        await sendPush(request(signed({ pushType: 'liveactivity', activity } as Partial<PushEnvelope>)), env, seams);
        expect(delivered.length).toBe(3);
    });

    test('another machine cannot update an activity even when it knows its collapse id', async () => {
        sqlite
            .query('INSERT INTO machine (account_id, id, name, public_key, created_at) VALUES (?, ?, ?, ?, ?)')
            .run('account', 'other-machine', 'Other', machinePublicKey, NOW);
        sqlite
            .query('INSERT INTO push_activity (handle, collapse_id, token, updated_at, machine_id) VALUES (?, ?, ?, ?, ?)')
            .run(handle, 'c'.repeat(43), 'ef'.repeat(32), NOW, 'machine');
        const push = signed({
            machineId: 'other-machine',
            pushType: 'liveactivity',
            activity: { title: 'Wrong machine', phase: 'running', startedAt: NOW }
        } as Partial<PushEnvelope>);
        expect((await sendPush(request(push), env, seams)).status).toBe(404);
        expect(delivered).toEqual([]);
    });

    test('live activities select update tokens and only approved content goes to APNs', async () => {
        sqlite
            .query('INSERT INTO push_activity (handle, collapse_id, token, updated_at, machine_id) VALUES (?, ?, ?, ?, ?)')
            .run(handle, 'c'.repeat(43), 'ef'.repeat(32), NOW, 'machine');
        const push = signed({ pushType: 'liveactivity', activity: { title: 'Build app', phase: 'done', startedAt: NOW - 10_000 } } as Partial<PushEnvelope>);
        let selected: unknown;
        expect(
            (
                await sendPush(request(push), env, {
                    ...seams,
                    send: async (_env, target) => {
                        selected = target;
                        return { ok: true, status: 200 };
                    }
                })
            ).status
        ).toBe(204);
        expect(selected).toEqual({ token: 'ef'.repeat(32), environment: 'sandbox', startsActivity: false });
        expect(apnsPayload(push, false)).toMatchObject({
            aps: { event: 'end', 'content-state': { title: 'Build app', phase: 'done', startedAt: NOW - 10_000 }, 'dismissal-date': NOW / 1000 + 900 }
        });
    });
});

test('APNs provider signs with the configured topic and environment, and enforces the 4 KB payload', async () => {
    const key = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const apnsEnv = { ...env, APNS_SANDBOX_KEY: key };
    let called: { url: string; headers: Headers; body: string } | null = null;
    const send = (async (url: string | URL | Request, init?: RequestInit) => {
        called = { url: String(url), headers: new Headers(init?.headers), body: String(init?.body) };
        return new Response(null, { status: 200 });
    }) as typeof fetch;
    expect(await deliverApns(apnsEnv, { token: 'ab'.repeat(32), environment: 'sandbox', startsActivity: false }, signed(), NOW, send)).toEqual({
        ok: true,
        status: 200
    });
    expect(called!.url).toStartWith('https://api.sandbox.push.apple.com/3/device/');
    expect(called!.headers.get('apns-topic')).toBe('app.ruimte.mobile');
    expect(called!.headers.get('apns-push-type')).toBe('alert');
    expect(called!.headers.get('authorization')).toStartWith('bearer ey');
    expect(JSON.parse(called!.body).aps['mutable-content']).toBe(1);
    expect(
        await deliverApns(
            apnsEnv,
            { token: 'ab'.repeat(32), environment: 'production', startsActivity: false },
            signed({ ciphertext: 'a'.repeat(5000) }),
            NOW,
            send
        )
    ).toEqual({ ok: false, status: 413 });
});

test('APNs selects and caches each environment key independently, including rotation', async () => {
    const sandbox = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const production = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const rotated = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const apnsEnv = {
        ...env,
        APNS_SANDBOX_KEY: sandbox.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
        APNS_SANDBOX_KEY_ID: 'sandbox-id',
        APNS_PRODUCTION_KEY: production.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
        APNS_PRODUCTION_KEY_ID: 'production-id'
    };
    const seen = new Map<string, string>();
    for (const environment of ['sandbox', 'production', 'sandbox', 'production'] as const) {
        const selected = environment === 'sandbox' ? sandbox : production;
        const send = (async (url: string | URL | Request, init?: RequestInit) => {
            expect(String(url)).toStartWith(environment === 'sandbox' ? 'https://api.sandbox.push.apple.com/' : 'https://api.push.apple.com/');
            const token = new Headers(init?.headers).get('authorization')!.slice('bearer '.length);
            const [header, payload, signature] = token.split('.');
            expect(JSON.parse(Buffer.from(header!, 'base64url').toString()).kid).toBe(`${environment}-id`);
            expect(JSON.parse(Buffer.from(payload!, 'base64url').toString()).iss).toBe(env.APNS_TEAM_ID);
            expect(
                verify(
                    'sha256',
                    Buffer.from(`${header}.${payload}`),
                    { key: selected.publicKey, dsaEncoding: 'ieee-p1363' },
                    Buffer.from(signature!, 'base64url')
                )
            ).toBe(true);
            if (seen.has(environment)) {
                expect(token).toBe(seen.get(environment)!);
            }
            seen.set(environment, token);
            return new Response(null, { status: 200 });
        }) as typeof fetch;
        expect((await deliverApns(apnsEnv, { token: 'ab'.repeat(32), environment, startsActivity: false }, signed(), NOW, send)).ok).toBe(true);
    }
    apnsEnv.APNS_SANDBOX_KEY = rotated.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    apnsEnv.APNS_SANDBOX_KEY_ID = 'rotated-id';
    const rotatedSend = (async (_url: string | URL | Request, init?: RequestInit) => {
        const token = new Headers(init?.headers).get('authorization')!.slice('bearer '.length);
        const [header, payload, signature] = token.split('.');
        expect(JSON.parse(Buffer.from(header!, 'base64url').toString()).kid).toBe('rotated-id');
        expect(token).not.toBe(seen.get('sandbox')!);
        expect(
            verify('sha256', Buffer.from(`${header}.${payload}`), { key: rotated.publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature!, 'base64url'))
        ).toBe(true);
        return new Response(null, { status: 200 });
    }) as typeof fetch;
    expect((await deliverApns(apnsEnv, { token: 'ab'.repeat(32), environment: 'sandbox', startsActivity: false }, signed(), NOW, rotatedSend)).ok).toBe(true);
});

describe('the shared APNs provider token', () => {
    const authorizationOf = async (apnsEnv: Env): Promise<string> => {
        let authorization = '';
        const send = (async (_url: string | URL | Request, init?: RequestInit) => {
            authorization = new Headers(init?.headers).get('authorization')!;
            return new Response(null, { status: 200 });
        }) as typeof fetch;
        await deliverApns(apnsEnv, { token: 'ab'.repeat(32), environment: 'sandbox', startsActivity: false }, signed(), NOW, send);
        return authorization;
    };
    const withNewKey = (): Env => ({
        ...env,
        APNS_SANDBOX_KEY: generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
    });
    const insert = (issuedAt: number, token: string) =>
        sqlite
            .query('INSERT INTO apns_provider_tokens (environment, key_id, team_id, issued_at, token) VALUES (?, ?, ?, ?, ?)')
            .run('sandbox', 'test', 'test', issuedAt, token);

    test('an isolate takes the token another one issued, so the provider token does not change per isolate', async () => {
        insert(NOW - 10 * 60_000, 'shared-token');

        expect(await authorizationOf(withNewKey())).toBe('bearer shared-token');
    });

    test('a token that aged out is replaced once, and the next isolate takes the new one', async () => {
        insert(NOW - 55 * 60_000, 'old-token');
        const first = await authorizationOf(withNewKey());
        const stored = sqlite.query('SELECT issued_at, token FROM apns_provider_tokens').get() as { issued_at: number; token: string };

        expect(first).toStartWith('bearer ey');
        expect(stored).toEqual({ issued_at: NOW, token: first.slice('bearer '.length) });
        expect(await authorizationOf(withNewKey())).toBe(first);
    });

    test('a push still goes out on a token of its own while the database does not answer', async () => {
        const broken = {
            ...withNewKey(),
            DB: {
                prepare: () => ({ bind: () => ({ first: () => Promise.reject(new Error('D1 down')), run: () => Promise.reject(new Error('D1 down')) }) })
            } as unknown as D1Database
        };

        expect(await authorizationOf(broken)).toStartWith('bearer ey');
    });
});

describe('automatic activity routing', () => {
    const collapse = (machineId: string) => createHash('sha256').update(pushCollapseIdMessage(machineId, MACHINE_ACTIVITY_NODE)).digest('base64url');
    const activity = { title: 'Computer', phase: 'running' as const, startedAt: NOW, runningCount: 2, attentionCount: 0 };

    test('device opts in once and accepts a machine summary without selecting a conversation', async () => {
        const start = await changePushDevice(request({ token: 'cd'.repeat(32), scope: 'machines' }, 'PUT'), env, handle, 'start');
        expect(start.status).toBe(204);
        const push = signed({ pushType: 'liveactivity', collapseId: collapse('machine'), activity });
        expect((await sendPush(request(push), env, seams)).status).toBe(204);
        expect(delivered).toMatchObject([{ id: push.id, activity, collapseId: collapse('machine') }]);
        expect(
            (await changePushDevice(request({ machineId: 'machine', collapseId: collapse('machine'), token: 'ef'.repeat(32) }, 'PUT'), env, handle, 'update'))
                .status
        ).toBe(204);
        expect((await sendPush(request(signed({ pushType: 'liveactivity', collapseId: 'x'.repeat(43), activity })), env, seams)).status).toBe(404);
    });

    test('counts are signed and another account cannot register or send a summary', async () => {
        sqlite.query("UPDATE push_device SET activity_scope = 'machines', start_token = ?").run('cd'.repeat(32));
        const push = signed({ pushType: 'liveactivity', collapseId: collapse('machine'), activity });
        if (push.pushType !== 'liveactivity') {
            throw new Error('Expected activity');
        }
        push.activity = { ...push.activity, runningCount: 100 };
        expect((await sendPush(request(push), env, seams)).status).toBe(403);
        expect(
            (await sendPush(request(signed({ machineId: 'stranger', pushType: 'liveactivity', collapseId: collapse('stranger'), activity })), env, seams))
                .status
        ).toBe(401);
        expect(
            (await changePushDevice(request({ machineId: 'stranger', collapseId: collapse('stranger'), token: 'ef'.repeat(32) }, 'PUT'), env, handle, 'update'))
                .status
        ).toBe(404);
    });

    test('turning activities off revokes automatic starts and the APNs payload carries both counts', async () => {
        await changePushDevice(request({ token: 'cd'.repeat(32), scope: 'machines' }, 'PUT'), env, handle, 'start');
        await changePushDevice(request({ token: null }, 'PUT'), env, handle, 'start');
        const push = signed({ pushType: 'liveactivity', collapseId: collapse('machine'), activity });
        expect((await sendPush(request(push), env, seams)).status).toBe(404);
        expect(apnsPayload(push, true)).toMatchObject({ aps: { event: 'start', 'content-state': activity } });
    });
});

test('the latest count is retained while an automatic activity waits for its update token', async () => {
    const collapseId = createHash('sha256').update(pushCollapseIdMessage('machine', MACHINE_ACTIVITY_NODE)).digest('base64url');
    sqlite.query("UPDATE push_device SET activity_scope = 'machines', start_token = ?").run('cd'.repeat(32));
    for (const runningCount of [1, 2, 3]) {
        await sendPush(
            request(
                signed({
                    pushType: 'liveactivity',
                    collapseId,
                    activity: { title: 'Computer', phase: 'running', startedAt: NOW, runningCount, attentionCount: 0 }
                })
            ),
            env,
            seams
        );
    }
    expect(delivered.length).toBe(1);
    const update = request({ machineId: 'machine', collapseId, token: 'ef'.repeat(32), startedAt: NOW }, 'PUT');
    expect((await changePushDevice(update, env, handle, 'update', seams)).status).toBe(204);
    expect(delivered.length).toBe(2);
    expect(delivered.at(-1)).toMatchObject({ activity: { runningCount: 3 } });
    expect(sqlite.query('SELECT pending_push FROM push_activity_start').get()).toEqual({ pending_push: null });
});

test('read synchronization uses a silent, low-priority device push and a separate collapse key', async () => {
    const push = signed({ pushType: 'background' });
    expect((await sendPush(request(push), env, seams)).status).toBe(204);
    expect(delivered).toEqual([push]);
    const key = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const send = (async (_url: string | URL | Request, init?: RequestInit) => {
        const headers = new Headers(init?.headers);
        expect(headers.get('apns-push-type')).toBe('background');
        expect(headers.get('apns-priority')).toBe('5');
        expect(headers.get('apns-topic')).toBe('app.ruimte.mobile');
        expect(headers.get('apns-collapse-id')).toBe(`read-${push.collapseId}`);
        expect(JSON.parse(String(init?.body)).aps).toEqual({ 'content-available': 1 });
        return new Response(null, { status: 200 });
    }) as typeof fetch;
    expect(
        (await deliverApns({ ...env, APNS_SANDBOX_KEY: key }, { token: 'ab'.repeat(32), environment: 'sandbox', startsActivity: false }, push, NOW, send)).ok
    ).toBe(true);
});

test('an unconfirmed legacy activity start cannot block a new run or flush its old end', async () => {
    const collapseId = createHash('sha256').update(pushCollapseIdMessage('machine', MACHINE_ACTIVITY_NODE)).digest('base64url');
    sqlite.query("UPDATE push_device SET activity_scope = 'machines', start_token = ?").run('cd'.repeat(32));
    const oldEnd = signed({ pushType: 'liveactivity', collapseId, activity: { title: 'Computer', phase: 'done', startedAt: NOW - 60_000 } });
    sqlite
        .query('INSERT INTO push_activity_start (handle, machine_id, collapse_id, expires_at, pending_push) VALUES (?, ?, ?, ?, ?)')
        .run(handle, 'machine', collapseId, NOW + 8 * 60 * 60_000, JSON.stringify(oldEnd));
    const next = signed({ pushType: 'liveactivity', collapseId, activity: { title: 'Computer', phase: 'running', startedAt: NOW } });
    expect((await sendPush(request(next), env, seams)).status).toBe(204);
    expect(delivered.map((push) => push.id)).toEqual([next.id]);
    expect(sqlite.query('SELECT expires_at, pending_push FROM push_activity_start').get()).toEqual({ expires_at: NOW + 120_000, pending_push: null });
    expect((await changePushDevice(request({ machineId: 'machine', collapseId, token: 'ef'.repeat(32) }, 'PUT'), env, handle, 'update', seams)).status).toBe(
        204
    );
    expect(delivered.map((push) => push.id)).toEqual([next.id]);
});

test('an undelivered start can retry after its APNs delivery window', async () => {
    const collapseId = createHash('sha256').update(pushCollapseIdMessage('machine', MACHINE_ACTIVITY_NODE)).digest('base64url');
    sqlite.query("UPDATE push_device SET activity_scope = 'machines', start_token = ?").run('cd'.repeat(32));
    const activity = { title: 'Computer', phase: 'running' as const, startedAt: NOW };
    await sendPush(request(signed({ pushType: 'liveactivity', collapseId, activity })), env, seams);
    await sendPush(request(signed({ pushType: 'liveactivity', collapseId, activity })), env, seams);
    expect(delivered.length).toBe(1);
    const later = NOW + 121_000;
    const retry = signed({ pushType: 'liveactivity', collapseId, activity, issuedAt: later, expiresAt: later + 120_000 });
    expect((await sendPush(request(retry), env, { ...seams, now: () => later })).status).toBe(204);
    expect(delivered.length).toBe(2);
});

describe('an automatic activity whose update token does not come', () => {
    const collapseId = createHash('sha256').update(pushCollapseIdMessage('machine', MACHINE_ACTIVITY_NODE)).digest('base64url');
    const MINUTE = 60_000;
    let starts: number[];
    let updates: PushEnvelope[];
    let startResult: { ok: boolean; status: number };
    let updateResult: { ok: boolean; status: number };
    let duringStart: () => Promise<void>;

    const at = (now: number): PushDeliverySeams => ({
        now: () => now,
        send: async (_env, target, push) => {
            if (target.startsActivity) {
                starts.push((now - NOW) / MINUTE);
                await duringStart();

                return startResult;
            }

            updates.push(push);

            return updateResult;
        }
    });

    const send = async (
        minute: number,
        activity: { startedAt?: number; phase?: 'running' | 'done'; runningCount?: number },
        fields: { updateOnly?: true } = {}
    ): Promise<number> => {
        const now = NOW + minute * MINUTE;
        const push = signed({
            pushType: 'liveactivity',
            collapseId,
            issuedAt: now,
            expiresAt: now + 110_000,
            activity: { title: 'Computer', phase: 'running', startedAt: NOW, ...activity },
            ...fields
        });

        // The fake limiter never forgets, and these pushes are minutes apart.
        return (await sendPush(request(push), { ...env, ...fakeRateLimits() }, at(now))).status;
    };

    const change = async (minute: number, activity: Parameters<typeof send>[1] = {}): Promise<void> => {
        expect(await send(minute, activity)).toBe(204);
    };

    const refresh = async (minute: number): Promise<void> => {
        expect(await send(minute, {}, { updateOnly: true })).toBe(204);
    };

    const putToken = async (minute: number, token: string | null): Promise<number> => {
        const body = { machineId: 'machine', collapseId, token, startedAt: NOW };

        return (await changePushDevice(request(body, 'PUT'), env, handle, 'update', at(NOW + minute * MINUTE))).status;
    };

    const register = async (minute: number): Promise<void> => {
        expect(await putToken(minute, 'ef'.repeat(32))).toBe(204);
    };

    /* Runs once, when the next push has found no activity and has not claimed a start yet. */
    const beforeNextClaim = (run: () => Promise<unknown>): void => {
        const database = env.DB;

        env.DB = {
            prepare: (sql: string) => {
                const statement = database.prepare(sql);

                if (!sql.includes('push_receipt')) {
                    return statement;
                }

                env.DB = database;

                return {
                    bind: (...values: unknown[]) => ({
                        run: async () => {
                            await run();

                            return statement.bind(...values).run();
                        }
                    })
                };
            }
        } as unknown as D1Database;
    };

    beforeEach(() => {
        starts = [];
        updates = [];
        startResult = { ok: true, status: 200 };
        updateResult = { ok: true, status: 200 };
        duringStart = async () => {};
        sqlite.query("UPDATE push_device SET activity_scope = 'machines', start_token = ?").run('cd'.repeat(32));
    });

    test('is started again after 2 minutes and then every 15, with a change every 30 seconds for 2 hours', async () => {
        for (let minute = 0; minute < 120; minute += 0.5) {
            await change(minute, { runningCount: 1 + ((minute * 2) % 2) });
        }

        expect(starts).toEqual([0, 2, 17, 32, 47, 62, 77, 92, 107]);
    });

    test('starts a new round at once, which may be tried again after 2 minutes', async () => {
        await change(0);
        await change(2);
        await change(3, { startedAt: NOW + 3 * MINUTE });
        await change(4, { startedAt: NOW + 3 * MINUTE });
        await change(5, { startedAt: NOW + 3 * MINUTE });
        expect(starts).toEqual([0, 2, 3, 5]);
    });

    test('starts a replacement at once when a token that did come is refused', async () => {
        await change(0);
        await change(2);
        await register(3);
        updateResult = { ok: false, status: 410 };
        await change(4);
        expect(starts).toEqual([0, 2, 4]);
    });

    test.each(['running', 'done'] as const)('sends the latest held push once the token comes late, also when it is %s', async (phase) => {
        await change(0);
        await change(2);
        await change(5, { runningCount: 2 });
        await change(10, { phase, runningCount: 3 });
        await register(16);
        expect(starts).toEqual([0, 2]);
        expect(updates).toMatchObject([{ activity: { phase, runningCount: 3 } }]);
    });

    test('is started once by a refresh after the claim when a change is held', async () => {
        await change(0);
        await change(2);
        await change(6);
        for (const minute of [16, 26, 36, 46, 56]) {
            await refresh(minute);
        }

        expect(starts).toEqual([0, 2, 26]);
    });

    test('is not started by a refresh without a held change, nor by one after a held end', async () => {
        await change(0);
        await change(2);
        await refresh(12);
        await refresh(22);
        await change(23);
        await change(24, { phase: 'done' });
        await refresh(40);
        expect(starts).toEqual([0, 2, 23]);
    });

    test('is started once when two refreshes meet', async () => {
        await change(0);
        await change(2);
        await change(6);
        beforeNextClaim(() => refresh(20));
        await refresh(20);
        await refresh(40);
        expect(starts).toEqual([0, 2, 20]);
    });

    test.each([
        { delivery: 'takes', status: 200, registered: 204 },
        { delivery: 'does not take', status: 503, registered: 500 }
    ])('is not started by a refresh when its token comes in between and APNs $delivery the held change', async ({ status, registered }) => {
        await change(0);
        await change(2);
        await change(6);
        updateResult = { ok: status === 200, status };
        beforeNextClaim(async () => expect(await putToken(20, 'ef'.repeat(32))).toBe(registered));
        await refresh(20);
        expect(updates).toHaveLength(1);
        expect(starts).toEqual([0, 2]);
    });

    test('is not brought back by a refresh once a person dismissed it, and its claim stays', async () => {
        await change(0);
        await change(2);
        await change(6);
        updateResult = { ok: false, status: 503 };
        expect(await putToken(7, 'ef'.repeat(32))).toBe(500);
        expect(await putToken(8, null)).toBe(204);
        expect(sqlite.query('SELECT expires_at, pending_push FROM push_activity_start').get()).toEqual({ expires_at: NOW + 17 * MINUTE, pending_push: null });
        await refresh(18);
        await refresh(28);
        expect(starts).toEqual([0, 2]);
    });

    test('keeps a newer change that came while the start of a refresh failed', async () => {
        await change(0);
        await change(2);
        await change(6);
        startResult = { ok: false, status: 503 };
        duringStart = () => change(20, { runningCount: 5 });
        expect(await send(20, {}, { updateOnly: true })).toBe(500);
        await register(21);
        expect(updates).toMatchObject([{ activity: { runningCount: 5 } }]);
    });

    test('is started by the next refresh when APNs did not take the start of the last one', async () => {
        await change(0);
        await change(2);
        await change(6);
        startResult = { ok: false, status: 503 };
        expect(await send(20, {}, { updateOnly: true })).toBe(500);
        startResult = { ok: true, status: 200 };
        await refresh(22);
        await refresh(42);
        expect(starts).toEqual([0, 2, 20, 22]);
    });

    test('is started again every 2 minutes when it belongs to one conversation', async () => {
        sqlite.query('UPDATE push_device SET activity_scope = NULL, start_collapse_id = ?').run(collapseId);
        for (let minute = 0; minute < 6; minute++) {
            await change(minute);
        }

        expect(starts).toEqual([0, 2, 4]);
        expect(sqlite.query('SELECT started_at FROM push_activity_start').get()).toEqual({ started_at: null });
    });

    test('takes over an old eight-hour lease of the same round', async () => {
        sqlite
            .query('INSERT INTO push_activity_start (handle, machine_id, collapse_id, expires_at, started_at) VALUES (?, ?, ?, ?, ?)')
            .run(handle, 'machine', collapseId, NOW + 8 * 60 * MINUTE, NOW);
        await change(0);
        expect(starts).toEqual([0]);
    });

    test('is not reserved by the app while a repeated start is out', async () => {
        await change(0);
        await change(2);
        const reserve = async (minute: number): Promise<unknown> => {
            const body = { machineId: 'machine', collapseId, token: null, reserve: true, startedAt: NOW };

            return (await changePushDevice(request(body, 'PUT'), env, handle, 'update', at(NOW + minute * MINUTE))).json();
        };

        expect(await reserve(3)).toEqual({ reserved: false });
        expect(await reserve(17)).toEqual({ reserved: true });
    });
});

test('a verified pending activity can end after its original delivery window', async () => {
    const key = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const later = NOW + 600_000;
    const push = signed({ pushType: 'liveactivity', activity: { title: 'Computer', phase: 'done', startedAt: NOW - 1000 } });
    const send = (async (_url: string | URL | Request, init?: RequestInit) => {
        expect(Number(new Headers(init?.headers).get('apns-expiration'))).toBe((later + 120_000) / 1000);
        const payload = JSON.parse(String(init?.body));
        expect(payload.aps.timestamp).toBe(NOW / 1000);
        expect(payload.aps.event).toBe('end');
        expect(payload.aps['content-state'].startedAt).toBe(NOW - 1000);
        return new Response(null, { status: 200 });
    }) as typeof fetch;
    expect(
        (await deliverApns({ ...env, APNS_SANDBOX_KEY: key }, { token: 'ab'.repeat(32), environment: 'sandbox', startsActivity: false }, push, later, send)).ok
    ).toBe(true);
});

test('an expired activity token starts a replacement instead of blocking every later run', async () => {
    const collapseId = createHash('sha256').update(pushCollapseIdMessage('machine', MACHINE_ACTIVITY_NODE)).digest('base64url');
    sqlite.query("UPDATE push_device SET activity_scope = 'machines', start_token = ?").run('cd'.repeat(32));
    sqlite
        .query('INSERT INTO push_activity (handle, machine_id, collapse_id, token, updated_at) VALUES (?, ?, ?, ?, ?)')
        .run(handle, 'machine', collapseId, 'ef'.repeat(32), NOW - 600000);
    sqlite.query('UPDATE push_activity SET started_at = ?').run(NOW);
    const starts: boolean[] = [];
    const send: PushDeliverySeams['send'] = async (_env, target) => {
        starts.push(target.startsActivity);
        return target.startsActivity ? { ok: true, status: 200 } : { ok: false, status: 400, reason: 'BadDeviceToken' };
    };
    const push = signed({
        pushType: 'liveactivity',
        collapseId,
        activity: { title: 'Computer', phase: 'needs-you', startedAt: NOW, runningCount: 1, attentionCount: 1 }
    });
    expect((await sendPush(request(push), env, { now: () => NOW, send })).status).toBe(204);
    expect(starts).toEqual([false, true]);
    expect(sqlite.query('SELECT * FROM push_activity').all()).toEqual([]);
    expect(sqlite.query('SELECT expires_at FROM push_activity_start').get()).toEqual({ expires_at: NOW + 120000 });
});

describe('an update-only activity push', () => {
    const collapseId = createHash('sha256').update(pushCollapseIdMessage('machine', MACHINE_ACTIVITY_NODE)).digest('base64url');
    const refresh = (changes: Partial<PushEnvelope> = {}) =>
        signed({
            pushType: 'liveactivity',
            collapseId,
            activity: { title: 'Computer', phase: 'running', startedAt: NOW, runningCount: 1, attentionCount: 0 },
            updateOnly: true,
            ...changes
        } as Partial<PushEnvelope>);
    let starts: boolean[];
    let result: { ok: boolean; status: number };
    const recording: PushDeliverySeams = {
        now: () => NOW,
        send: async (_env, target) => {
            starts.push(target.startsActivity);

            return result;
        }
    };

    const register = (): void => {
        sqlite
            .query('INSERT INTO push_activity (handle, machine_id, collapse_id, token, updated_at, started_at) VALUES (?, ?, ?, ?, ?, ?)')
            .run(handle, 'machine', collapseId, 'ef'.repeat(32), NOW, NOW);
    };

    beforeEach(() => {
        starts = [];
        result = { ok: true, status: 200 };
        sqlite.query("UPDATE push_device SET activity_scope = 'machines', start_token = ?").run('cd'.repeat(32));
    });

    test('updates the activity that is there', async () => {
        register();
        expect((await sendPush(request(refresh()), env, recording)).status).toBe(204);
        expect(starts).toEqual([false]);
    });

    test('starts nothing once the activity was swiped away', async () => {
        expect((await sendPush(request(refresh()), env, recording)).status).toBe(204);
        expect(starts).toEqual([]);
        expect(sqlite.query('SELECT * FROM push_activity_start').all()).toEqual([]);
    });

    test('forgets a token APNs no longer knows and starts no replacement', async () => {
        register();
        result = { ok: false, status: 410 };
        expect((await sendPush(request(refresh()), env, recording)).status).toBe(204);
        expect(starts).toEqual([false]);
        expect(sqlite.query('SELECT * FROM push_activity').all()).toEqual([]);
    });

    test('is refused when the field is taken off on the way', async () => {
        const { updateOnly: _updateOnly, ...stripped } = refresh() as Extract<PushEnvelope, { pushType: 'liveactivity' }>;
        expect((await sendPush(request(stripped), env, recording)).status).toBe(403);
        expect(starts).toEqual([]);
    });
});

test('a provider failure retains the activity token and never starts a duplicate', async () => {
    const collapseId = 'c'.repeat(43);
    sqlite
        .query('INSERT INTO push_activity (handle, machine_id, collapse_id, token, updated_at) VALUES (?, ?, ?, ?, ?)')
        .run(handle, 'machine', collapseId, 'ef'.repeat(32), NOW);
    const starts: boolean[] = [];
    const send: PushDeliverySeams['send'] = async (_env, target) => {
        starts.push(target.startsActivity);
        return { ok: false, status: 403, reason: 'ExpiredProviderToken' };
    };
    const push = signed({ pushType: 'liveactivity', collapseId, activity: { title: 'Computer', phase: 'running', startedAt: NOW } });
    expect((await sendPush(request(push), env, { now: () => NOW, send })).status).toBe(500);
    expect(starts).toEqual([false]);
    expect(sqlite.query('SELECT COUNT(*) AS count FROM push_activity').get()).toEqual({ count: 1 });
});

test('APNs rejection reasons reach the token recovery decision', async () => {
    const key = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const send = (async () => Response.json({ reason: 'BadDeviceToken' }, { status: 400 })) as unknown as typeof fetch;
    const result = await deliverApns(
        { ...env, APNS_SANDBOX_KEY: key },
        { token: 'ab'.repeat(32), environment: 'sandbox', startsActivity: false },
        signed(),
        NOW,
        send
    );
    expect(result).toEqual({ ok: false, status: 400, reason: 'BadDeviceToken' });
});

test('a new machine work round replaces a token even when APNs would accept the old token', async () => {
    const collapseId = createHash('sha256').update(pushCollapseIdMessage('machine', MACHINE_ACTIVITY_NODE)).digest('base64url');
    sqlite.query("UPDATE push_device SET activity_scope = 'machines', start_token = ?").run('cd'.repeat(32));
    const round = (startedAt: number, phase: 'running' | 'done' = 'running') =>
        signed({
            pushType: 'liveactivity',
            collapseId,
            activity: { title: 'Computer', phase, startedAt }
        });
    const register = (startedAt: number, token: string | null, release = false) =>
        changePushDevice(request({ machineId: 'machine', collapseId, startedAt, token, release }, 'PUT'), env, handle, 'update', seams);
    await sendPush(request(round(NOW - 1000)), env, seams);
    await register(NOW - 1000, 'ef'.repeat(32));
    const starts: boolean[] = [];
    const send: PushDeliverySeams['send'] = async (_env, target) => {
        starts.push(target.startsActivity);
        return { ok: true, status: 200 };
    };
    await sendPush(request(round(NOW)), env, { ...seams, send });
    expect(starts).toEqual([true]);
    await register(NOW, 'ab'.repeat(32));
    await register(NOW - 1000, 'ef'.repeat(32));
    await register(NOW - 1000, null, true);
    await changePushDevice(request({ machineId: 'machine', collapseId, token: null, release: true }, 'PUT'), env, handle, 'update');
    expect(sqlite.query('SELECT token, started_at FROM push_activity').get()).toEqual({ token: 'ab'.repeat(32), started_at: NOW });
    expect(sqlite.query('SELECT started_at FROM push_activity_start').get()).toEqual({ started_at: NOW });
    await sendPush(request(round(NOW - 1000, 'done')), env, { ...seams, send });
    expect(starts).toEqual([true]);
    await sendPush(request(round(NOW)), env, { ...seams, send });
    expect(starts).toEqual([true, false]);
    await register(NOW, null, true);
    expect(sqlite.query('SELECT * FROM push_activity').all()).toEqual([]);
    expect(sqlite.query('SELECT * FROM push_activity_start').all()).toEqual([]);
    await register(NOW, 'ab'.repeat(32));
    expect(sqlite.query('SELECT * FROM push_activity').all()).toEqual([]);
});

test('an old round cannot queue its end or register while the new round waits for a token', async () => {
    const collapseId = createHash('sha256').update(pushCollapseIdMessage('machine', MACHINE_ACTIVITY_NODE)).digest('base64url');
    sqlite.query("UPDATE push_device SET activity_scope = 'machines', start_token = ?").run('cd'.repeat(32));
    const round = (startedAt: number, phase: 'running' | 'done') =>
        signed({ pushType: 'liveactivity', collapseId, activity: { title: 'Computer', phase, startedAt } });
    await sendPush(request(round(NOW - 1000, 'running')), env, seams);
    await sendPush(request(round(NOW - 1000, 'done')), env, seams);
    await sendPush(request(round(NOW, 'running')), env, seams);
    await sendPush(request(round(NOW - 1000, 'done')), env, seams);
    await sendPush(request(round(NOW - 1000, 'running')), env, seams);
    expect(delivered).toHaveLength(2);
    expect(sqlite.query('SELECT pending_push, started_at FROM push_activity_start').get()).toEqual({ pending_push: null, started_at: NOW });
    await changePushDevice(request({ machineId: 'machine', collapseId, token: 'ef'.repeat(32), startedAt: NOW - 1000 }, 'PUT'), env, handle, 'update', seams);
    expect(sqlite.query('SELECT * FROM push_activity').all()).toEqual([]);
    await changePushDevice(request({ machineId: 'machine', collapseId, token: 'ab'.repeat(32), startedAt: NOW }, 'PUT'), env, handle, 'update', seams);
    expect(delivered).toHaveLength(2);
    expect(sqlite.query('SELECT started_at FROM push_activity').get()).toEqual({ started_at: NOW });
});

test('activity cards deliver signed agent rows and reject a substituted session link', async () => {
    sqlite.query('UPDATE push_device SET start_token = ?').run('cd'.repeat(32));
    const push = signed({
        pushType: 'liveactivity',
        activity: {
            title: 'Mac',
            phase: 'needs-you',
            startedAt: NOW,
            runningCount: 1,
            attentionCount: 1,
            agents: [
                { nodeId: 'review', title: 'Write tests', target: 'chat', phase: 'needs-you', startedAt: NOW - 1000 },
                { nodeId: 'build', title: 'Refactor transport', target: 'terminal', phase: 'running' }
            ]
        }
    });
    expect((await sendPush(request(push), env, seams)).status).toBe(204);
    expect(apnsPayload(delivered[0]!, true)).toMatchObject({
        aps: { 'content-state': { agents: push.pushType === 'liveactivity' ? push.activity.agents : [] } }
    });
    if (push.pushType !== 'liveactivity') {
        throw new Error('Expected activity fixture');
    }
    push.activity.agents![0]!.nodeId = 'other-session';
    expect((await sendPush(request(push), env, seams)).status).toBe(403);
});
