import { beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tempHomes } from '../temp-home-test-helpers.ts';
import { crossOriginHeaders, decideAccess, handleLocalTicketRequest, isOwner, originAllowed, preflightHeaders, reachabilityOf, withHeaders } from './access.ts';
import { AuthStore } from './auth-store.ts';
import { generateKeyPair } from './keys.ts';
import { admitClient } from './test-admit.ts';

let home: string;
let clock: number;
let store: AuthStore;

// Nothing here hands out a ticket unless a test says so.
const NO_TICKETS = { ticketAccess: async () => null };

const newHome = tempHomes('ruimte-auth-');

beforeEach(async () => {
    home = await newHome();
    clock = 1_000_000;
    store = new AuthStore(home, () => clock);
});

describe('AuthStore', () => {
    const statement = (publicKey: string) => ({
        publicKey,
        label: 'Laptop',
        nonce: 'n'.repeat(22),
        keepNonceUntil: clock + 150_000,
        accountId: 'owner'
    });

    test('a statement lets a key in once per nonce, and the client survives a new store on the same home', async () => {
        const { publicKey } = generateKeyPair();
        const admitted = await store.admitStatement(statement(publicKey));
        expect(admitted).toEqual({ sessionId: expect.any(String), created: true });
        expect(await store.admitStatement(statement(publicKey))).toEqual({ refused: 'replayed' });
        const sessionId = 'sessionId' in admitted ? admitted.sessionId : '';

        const again = new AuthStore(home, () => clock);
        expect(await again.sessionForPublicKey(publicKey)).toBe(sessionId);
        expect(await again.list(sessionId)).toEqual([
            { id: sessionId, label: 'Laptop', origin: 'statement', createdAt: clock, lastSeenAt: clock, current: true }
        ]);
        // The key is public, so it is the one credential written down as it stands.
        expect(await readFile(join(home, 'auth.json'), 'utf8')).toContain(publicKey);
    });

    test('a client a pairing link or a session token let in before account-only no longer reads as one', async () => {
        const [linked, labeled, admitted] = [generateKeyPair(), generateKeyPair(), generateKeyPair()];
        const record = { label: 'old', createdAt: 1, lastSeenAt: 1 };
        await writeFile(
            join(home, 'auth.json'),
            JSON.stringify({
                sessions: [
                    { ...record, id: 'link-of-before-statements', publicKey: linked.publicKey },
                    { ...record, id: 'link', publicKey: labeled.publicKey, origin: 'link' },
                    { ...record, id: 'token', tokenHash: 'ab'.repeat(32) },
                    { ...record, id: 'statement', publicKey: admitted.publicKey, origin: 'statement', account: 'owner' }
                ]
            })
        );
        expect((await store.list(null)).map((session) => session.id)).toEqual(['statement']);
        expect(await store.sessionForPublicKey(linked.publicKey)).toBeNull();
        expect(await store.sessionForPublicKey(labeled.publicKey)).toBeNull();
        expect(await store.sessionForPublicKey(admitted.publicKey)).toBe('statement');
    });

    test('a client that proves its key is seen now, and one revoked since it was looked up is not', async () => {
        const sessionId = await admitClient(store, generateKeyPair().publicKey);
        clock += 5_000;
        expect(await store.noteSeen(sessionId)).toEqual({ peer: null });
        expect((await store.list(null))[0]?.lastSeenAt).toBe(clock);
        expect(await store.revoke(sessionId)).toBe(true);
        expect(await store.revoke(sessionId)).toBe(false);
        expect(await store.noteSeen(sessionId)).toBeNull();
        expect(await store.standing(sessionId)).toBeNull();
    });

    test('recognizes only direct-client sessions vouched for by the currently bound account', async () => {
        const { publicKey } = generateKeyPair();
        const admitted = await store.admitStatement(statement(publicKey));
        const sessionId = 'sessionId' in admitted ? admitted.sessionId : '';
        expect(await store.ownsSession(sessionId)).toBe(false);
        await store.bindAccount('owner');
        expect(await store.ownsSession(sessionId)).toBe(true);
        await store.leaveAccount();
        expect(await store.ownsSession(sessionId)).toBe(false);
    });

    test('a revoked key gets nothing for its next statement, however good', async () => {
        const { publicKey } = generateKeyPair();
        await store.revoke(await admitClient(store, publicKey));
        expect(await store.admitStatement(statement(publicKey))).toEqual({ refused: 'revoked' });
        expect(await store.sessionForPublicKey(publicKey)).toBeNull();
    });

    test.each([
        ['leaving first', 'leave' as const],
        ['admitting first', 'admit' as const]
    ])('leaving the account holds against a statement admitted at the same time, %s', async (_order, first) => {
        await store.bindAccount('owner');
        const { publicKey } = generateKeyPair();
        const leave = () => store.leaveAccount();
        const admit = () => store.admitStatement(statement(publicKey));
        await (first === 'leave' ? Promise.all([leave(), admit()]) : Promise.all([admit(), leave()]));

        const reopened = new AuthStore(home, () => clock);
        expect(await reopened.accountBinding()).toBeNull();
        expect(await reopened.sessionForPublicKey(publicKey)).toBeNull();
    });

    test.each([
        ['revoking first', 'revoke' as const],
        ['admitting first', 'admit' as const]
    ])('a revoke holds against another key admitted at the same time, %s', async (_order, first) => {
        const revokedKey = generateKeyPair().publicKey;
        const otherKey = generateKeyPair().publicKey;
        const sessionId = await admitClient(store, revokedKey);
        const reloaded = new AuthStore(home, () => clock);
        const revoke = () => reloaded.revoke(sessionId);
        const admit = () => reloaded.admitStatement(statement(otherKey));
        await (first === 'revoke' ? Promise.all([revoke(), admit()]) : Promise.all([admit(), revoke()]));

        const reopened = new AuthStore(home, () => clock);
        expect(await reopened.sessionForPublicKey(revokedKey)).toBeNull();
        expect(await reopened.sessionForPublicKey(otherKey)).toEqual(expect.any(String));
        expect(await reopened.admitStatement({ ...statement(revokedKey), nonce: 'm'.repeat(22) })).toEqual({ refused: 'revoked' });
    });

    test('leaving takes every client on a machine that never wrote down which account it is on', async () => {
        const { publicKey } = generateKeyPair();
        const admitted = await store.admitStatement(statement(publicKey));
        expect(await store.accountBinding()).toBeUndefined();

        expect(await store.leaveAccount()).toEqual(['sessionId' in admitted ? admitted.sessionId : '']);
        expect(await store.sessionForPublicKey(publicKey)).toBeNull();
    });

    test('a push subscription that does not read costs only itself', async () => {
        const { publicKey } = generateKeyPair();
        const revoked = generateKeyPair().publicKey;
        await writeFile(
            join(home, 'auth.json'),
            JSON.stringify({
                sessions: [{ id: 'phone', label: 'Phone', publicKey, origin: 'statement', account: 'owner', createdAt: 1, lastSeenAt: 1, push: { handle: 7 } }],
                revokedKeys: [revoked],
                account: { id: 'owner', since: 1 }
            })
        );

        expect(await store.sessionForPublicKey(publicKey)).toBe('phone');
        expect(await store.pushSubscriptions()).toEqual([]);
        expect(await store.accountBinding()).toEqual({ id: 'owner', since: 1 });
        expect(await store.admitStatement(statement(revoked))).toEqual({ refused: 'revoked' });
    });

    test('a file that cannot be read for a moment is read again, and nothing is written over it', async () => {
        const path = join(home, 'auth.json');
        const sessionId = await admitClient(store, generateKeyPair().publicKey);
        const kept = await readFile(path, 'utf8');
        await rm(path);
        // A folder in its place is a file that is there and gives a read error.
        await mkdir(path);
        const reopened = new AuthStore(home, () => clock);
        await expect(reopened.admitStatement(statement(generateKeyPair().publicKey))).rejects.toMatchObject({ code: 'EISDIR' });

        await rm(path, { recursive: true });
        await writeFile(path, kept);
        expect(await reopened.standing(sessionId)).toEqual({ peer: null });
    });

    test('a file that does not fit lets nobody in, says so and is kept beside the one written after it', async () => {
        const warn = spyOn(console, 'warn').mockImplementation(() => undefined);

        try {
            const path = join(home, 'auth.json');
            const unreadable = JSON.stringify({ sessions: [{ id: 7 }], revokedKeys: ['revoked'], account: { id: 'owner', since: 1 } });
            await writeFile(path, unreadable);

            expect(await store.admitStatement(statement(generateKeyPair().publicKey))).toEqual({ refused: 'no-account' });
            expect(warn).toHaveBeenCalledTimes(1);
            expect(await readFile(path, 'utf8')).not.toBe(unreadable);
            expect(await readFile(`${path}.corrupt`, 'utf8')).toBe(unreadable);
        } finally {
            warn.mockRestore();
        }
    });
});

describe('access', () => {
    test('reachability from the address', () => {
        expect(reachabilityOf('127.0.0.1')).toBe('loopback');
        expect(reachabilityOf('::1')).toBe('loopback');
        expect(reachabilityOf('192.168.1.20')).toBe('lan');
        expect(reachabilityOf('::ffff:10.0.0.5')).toBe('lan');
        expect(reachabilityOf('203.0.113.9')).toBe('public');
    });

    test('origins: none, the desktop app, loopback and our own host pass, a stranger does not', () => {
        expect(originAllowed(null, 'box:4210')).toBe(true);
        expect(originAllowed('app://ruimte', '127.0.0.1:4210')).toBe(true);
        expect(originAllowed('app://elsewhere', '127.0.0.1:4210')).toBe(false);
        expect(originAllowed('http://localhost:5173', 'box:4210')).toBe(true);
        expect(originAllowed('http://box:4210', 'box:4210')).toBe(true);
        expect(originAllowed('https://evil.example', 'box:4210')).toBe(false);
        expect(originAllowed('https://app.example', null)).toBe(false);
        expect(originAllowed('not a url', 'box:4210')).toBe(false);
        expect(originAllowed('http://[::1]:5173', 'box:4210')).toBe(true);
        expect(originAllowed('http://127.0.0.2:5173', 'box:4210')).toBe(true);
        expect(originAllowed('http://[::2]:5173', 'box:4210')).toBe(false);
        expect(originAllowed('http://127.evil.example', 'box:4210')).toBe(false);
        expect(originAllowed('http://localhost.evil.example', 'box:4210')).toBe(false);
    });

    test('the local secret gets in, a loopback address alone does not', async () => {
        const options = { localSecret: 'the-local-secret', tickets: NO_TICKETS };
        const request = (token?: string, origin?: string) =>
            new Request('http://box:4210/ws', {
                headers: { host: 'box:4210', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(origin ? { origin } : {}) }
            });

        // A tunnel or a reverse proxy makes every visitor loopback, so the address is no proof.
        expect(await decideAccess(request(), '127.0.0.1', options, 'socket')).toMatchObject({ ok: false, status: 401 });
        expect(await decideAccess(request('the-local-secret'), '127.0.0.1', options, 'socket')).toEqual({
            ok: true,
            access: { reachability: 'loopback', sessionId: null }
        });
        expect(await decideAccess(request('the-local-secre'), '127.0.0.1', options, 'socket')).toMatchObject({ ok: false, status: 401 });
        expect(await decideAccess(request(), '192.168.1.20', options, 'socket')).toMatchObject({ ok: false, status: 401 });
        expect(await decideAccess(request(undefined, 'https://evil.example'), '127.0.0.1', options, 'socket')).toMatchObject({ ok: false, status: 403 });
        expect(await decideAccess(request('bogus'), '192.168.1.20', options, 'socket')).toMatchObject({ ok: false, status: 401 });
    });

    test('the local secret in the URL gets in nowhere', async () => {
        const options = { localSecret: 'the-local-secret', tickets: NO_TICKETS };
        const request = (path: string) => new Request(`http://box:4210${path}?token=the-local-secret`, { headers: { host: 'box:4210' } });

        expect(await decideAccess(request('/ws'), '127.0.0.1', options, 'socket')).toMatchObject({ ok: false, status: 401 });
        expect(await decideAccess(request('/fs/file'), '127.0.0.1', options, 'bytes')).toMatchObject({ ok: false, status: 401 });
        expect(await decideAccess(request('/machine/registration'), '127.0.0.1', options, 'local')).toMatchObject({ ok: false, status: 403 });
    });

    test('a ticket gets in where the secret does', async () => {
        const options = {
            localSecret: 'the-local-secret',
            tickets: { ticketAccess: async (ticket: string) => (ticket === 'good-ticket' ? { sessionId: 'session-7' } : null) }
        };
        const request = (token: string) => new Request(`http://box:4210/ws?token=${token}`, { headers: { host: 'box:4210' } });

        expect(await decideAccess(request('good-ticket'), '192.168.1.20', options, 'socket')).toEqual({
            ok: true,
            access: { reachability: 'lan', sessionId: 'session-7' },
            ticket: 'good-ticket'
        });
        expect(await decideAccess(request('stale-ticket'), '192.168.1.20', options, 'socket')).toMatchObject({ ok: false, status: 401 });
    });

    test('the secret travels as a bearer as well, which is how `ruimte login` sends it', async () => {
        const options = { localSecret: 'the-local-secret', tickets: NO_TICKETS };
        const request = new Request('http://127.0.0.1:4210/machine/registration', { method: 'POST', headers: { authorization: 'Bearer the-local-secret' } });
        expect(await decideAccess(request, '127.0.0.1', options, 'local')).toMatchObject({ ok: true, access: { sessionId: null } });
    });

    test('what only the app on this machine may ask takes the local secret itself, never a ticket that stands in for it', async () => {
        const options = { localSecret: 'the-local-secret', tickets: { ticketAccess: async () => ({ sessionId: null }) } };
        const request = new Request('http://127.0.0.1:4210/machine/registration', { method: 'POST', headers: { authorization: 'Bearer local-ticket' } });
        expect(await decideAccess(request, '127.0.0.1', options, 'bytes')).toMatchObject({ ok: true, access: { sessionId: null } });
        expect(await decideAccess(request, '127.0.0.1', options, 'local')).toMatchObject({ ok: false, status: 403 });
    });

    test('the local secret trades for a ticket from the Authorization header only', async () => {
        const options = { localSecret: 'the-local-secret', tickets: NO_TICKETS };
        const tickets = { issueLocalTicket: () => ({ ticket: 'local-ticket', expiresIn: 1000 }) };
        const trade = (init: RequestInit, query = '') =>
            handleLocalTicketRequest(new Request(`http://127.0.0.1:4210/auth/local-ticket${query}`, init), options, tickets);

        const traded = trade({ method: 'POST', headers: { authorization: 'Bearer the-local-secret' } });
        expect(traded.status).toBe(200);
        expect(await traded.json()).toEqual({ ticket: 'local-ticket', expiresIn: 1000 });
        expect(trade({ method: 'POST' }, '?token=the-local-secret').status).toBe(401);
        expect(trade({ method: 'POST', headers: { authorization: 'Bearer something-else' } }).status).toBe(401);
        expect(trade({ method: 'GET', headers: { authorization: 'Bearer the-local-secret' } }).status).toBe(405);
        expect(trade({ method: 'POST', headers: { authorization: 'Bearer the-local-secret', origin: 'https://evil.example' } }).status).toBe(403);
    });

    test('a page on an origin the socket takes is told it may read the answer, and nobody else is', () => {
        const request = (origin?: string) =>
            new Request('http://127.0.0.1:4210/fs/file', { headers: { host: '127.0.0.1:4210', ...(origin ? { origin } : {}) } });
        expect(crossOriginHeaders(request('app://ruimte'))).toMatchObject({ 'access-control-allow-origin': 'app://ruimte', vary: 'origin' });
        expect(crossOriginHeaders(request('http://localhost:4212'))?.['access-control-allow-origin']).toBe('http://localhost:4212');
        expect(crossOriginHeaders(request('https://evil.example'))).toBeNull();
        expect(crossOriginHeaders(request())).toBeNull();
        const preflight = preflightHeaders(crossOriginHeaders(request('app://ruimte'))!);
        expect(preflight['access-control-allow-headers']).toContain('authorization');
        expect(preflight['access-control-allow-private-network']).toBe('true');
        expect(Object.values(preflight)).not.toContain('*');
    });

    test('headers go on a response in place, or on a copy when its headers are fixed', async () => {
        const plain = withHeaders(new Response('bytes'), { vary: 'origin' });
        expect(plain.headers.get('vary')).toBe('origin');
        const fixed = withHeaders(Response.redirect('http://127.0.0.1:4210/', 302), { vary: 'origin' });
        expect(fixed.status).toBe(302);
        expect(fixed.headers.get('vary')).toBe('origin');
        expect(fixed.headers.get('location')).toBe('http://127.0.0.1:4210/');
    });

    test('only a client on the local secret is the owner', () => {
        expect(isOwner({ reachability: 'loopback', sessionId: null })).toBe(true);
        expect(isOwner({ reachability: 'loopback', sessionId: 'in-over-a-tunnel' })).toBe(false);
        expect(isOwner({ reachability: 'lan', sessionId: 's1' })).toBe(false);
        expect(isOwner(undefined)).toBe(false);
    });
});
