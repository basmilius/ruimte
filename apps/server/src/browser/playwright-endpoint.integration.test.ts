import { expect, jest, test } from 'bun:test';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import type { BrowserControlTarget } from '@ruimte/contracts';
import { deniedRuimtePorts } from '../ports/reserved-ports.ts';
import { BrowserControlChannel } from './control-channel.ts';
import { BrowserControl } from './control.ts';
import { PlaywrightEndpoint, PLAYWRIGHT_PROOF_MS } from './playwright-endpoint.ts';

const target: BrowserControlTarget = { projectId: 'project', kind: 'node', id: 'browser' };

function proof(path: string): { cdpEndpoint: string; cdpHeaders: { Authorization: string } } {
    return JSON.parse(readFileSync(path, 'utf8')).browser;
}

async function fixture() {
    const control = new BrowserControl(
        { holds: () => true, location: () => 'canvas', owner: async () => 'person', ownsSession: async () => false },
        { load: async () => [], replace: async () => {} },
        []
    );
    const holder = { id: 'desktop', access: { sessionId: null, reachability: 'loopback', desktop: true } as const, send() {} };
    const detach = control.connect(holder, () => {});
    await control.hold(holder, target.id, { target, version: 1, pageId: 'page', partition: 'persist:ruimte', route: 'local' });
    await control.set(holder, { target, version: 1, enabled: true, expectedGeneration: null, pageId: 'page', route: 'local' });
    const recipient = (await control.recipient(target))!;
    const channel = new BrowserControlChannel(control, () => deniedRuimtePorts([]));
    const endpoint = new PlaywrightEndpoint(channel);
    return {
        connect: (current: () => boolean = () => true) =>
            endpoint.connect(target, recipient.binding.generation, 'Test agent', () => current() && control.isCurrent(recipient)),
        revoke: () => control.set(holder, { version: 1, projectId: target.projectId, stopAll: true }),
        stop() {
            endpoint.stop();
            detach();
        }
    };
}

function client(endpoint: string, headers: Record<string, string>): WebSocket {
    const options: Bun.WebSocketOptions = { headers };
    return new WebSocket(endpoint, options as unknown as string[]);
}

function handshake(endpoint: string, headers: Record<string, string> = {}): Promise<string> {
    return new Promise((resolve) => {
        const socket = client(endpoint, headers);
        socket.addEventListener('open', () => {
            socket.close();
            resolve('open');
        });
        socket.addEventListener('error', () => resolve('rejected'));
    });
}

test('reserves one driver, requires a credential and consumes it on the first direct upgrade', async () => {
    const opened = await fixture();
    try {
        const path = await opened.connect();
        const { cdpEndpoint, cdpHeaders } = proof(path);
        const port = Number(new URL(cdpEndpoint).port);
        expect(deniedRuimtePorts([])).toContain(port);
        expect(statSync(path).mode & 0o777).toBe(0o600);
        expect(statSync(dirname(path)).mode & 0o777).toBe(0o700);
        expect((await fetch(new URL('/json/version', cdpEndpoint.replace('ws:', 'http:')))).status).toBe(404);
        expect(await handshake(cdpEndpoint)).toBe('rejected');
        expect(await handshake(cdpEndpoint, { ...cdpHeaders, Origin: 'http://example.test' })).toBe('rejected');
        expect(await handshake(cdpEndpoint, { ...cdpHeaders, 'X-Forwarded-For': '127.0.0.1' })).toBe('rejected');
        await expect(opened.connect()).rejects.toMatchObject({ code: 'browser-control-busy' });
        const socket = client(cdpEndpoint, cdpHeaders);
        try {
            const response = await new Promise<string>((resolve, reject) => {
                socket.addEventListener('error', () => reject(new Error('Connection rejected')));
                socket.addEventListener('message', ({ data }) => resolve(String(data)));
                socket.addEventListener('open', () => socket.send(JSON.stringify({ id: 1, method: 'Browser.getVersion' })));
            });
            expect(JSON.parse(response)).toMatchObject({ id: 1, result: { protocolVersion: '1.3' } });
            expect(existsSync(path)).toBe(false);
            expect(await handshake(cdpEndpoint, cdpHeaders)).toBe('rejected');
            const disconnected = new Promise((resolve) => socket.addEventListener('close', resolve));
            await opened.revoke();
            await disconnected;
            expect(await handshake(cdpEndpoint, cdpHeaders)).toBe('rejected');
        } finally {
            socket.close();
        }
    } finally {
        opened.stop();
    }
});

test('removes unused proofs on revocation and rejects a vanished calling session', async () => {
    const opened = await fixture();
    try {
        await expect(opened.connect(() => false)).rejects.toMatchObject({ code: 'browser-control-unavailable' });
        const path = await opened.connect();
        const { cdpEndpoint, cdpHeaders } = proof(path);
        await opened.revoke();
        expect(existsSync(path)).toBe(false);
        expect(await handshake(cdpEndpoint, cdpHeaders)).toBe('rejected');
    } finally {
        opened.stop();
    }
});

test('expires the unused proof after 60 seconds', async () => {
    jest.useFakeTimers();
    const endpoint = new PlaywrightEndpoint({
        reserve: async () => ({
            binding: { target, pageId: 'fake', version: 1, generation: 'fake', route: 'local' },
            drive: async () => {
                throw new Error('No command expected');
            },
            release() {}
        })
    });
    try {
        const path = await endpoint.connect(target, 'fake', 'Test agent', () => true);
        jest.advanceTimersByTime(PLAYWRIGHT_PROOF_MS - 1);
        expect(existsSync(path)).toBe(true);
        jest.advanceTimersByTime(1);
        expect(existsSync(path)).toBe(false);
    } finally {
        endpoint.stop();
        jest.useRealTimers();
    }
});
