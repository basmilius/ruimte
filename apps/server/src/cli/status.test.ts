import { describe, expect, test } from 'bun:test';
import type { MachineStatus } from '@ruimte/contracts';
import { statusLines } from './machine-status.ts';
import { runStatus } from './status.ts';

const STATUS: MachineStatus = {
    version: '0.14.0',
    service: true,
    label: 'droplet',
    onAccount: true,
    broker: { url: 'wss://broker.ruimte.app', connected: true },
    lan: { port: 4220, addresses: ['192.168.1.20', '100.101.102.103'] },
    lanDoorFixed: false
};

async function run(answer: (input: string, init: RequestInit) => Promise<Response>, port = 4210) {
    const out: string[] = [];
    const err: string[] = [];
    const code = await runStatus({
        port,
        home: '/home/ruimte/.ruimte',
        readSecret: async () => 'secret',
        fetch: answer,
        out: (line) => out.push(line),
        err: (line) => err.push(line)
    });
    return { code, out, err };
}

describe('ruimte status', () => {
    test('asks the daemon on the local secret and prints one line per way in', async () => {
        const asked: Array<[string, RequestInit]> = [];
        const { code, out } = await run(async (input, init) => {
            asked.push([input, init]);
            return Response.json(STATUS);
        });
        expect(code).toBe(0);
        const [url, init] = asked[0]!;
        expect(url).toBe('http://127.0.0.1:4210/machine/status');
        expect((init.headers as Record<string, string>).authorization).toBe('Bearer secret');
        expect(out).toEqual([
            'Ruimte 0.14.0 on port 4210, as the background service',
            'Name      droplet',
            'Account   on an account',
            'Broker    wss://broker.ruimte.app, connected',
            'Network   192.168.1.20:4220, 100.101.102.103:4220'
        ]);
    });

    test('a machine nobody can reach from elsewhere says so, and names the way onto an account', () => {
        const lines = statusLines(
            { ...STATUS, service: false, onAccount: false, broker: { url: null, connected: false }, lan: null, lanDoorFixed: true },
            4290
        );
        expect(lines).toEqual([
            'Ruimte 0.14.0 on port 4290, started by hand',
            'Name      droplet',
            'Account   none yet, `ruimte login --port 4290` puts it on yours',
            'Broker    off',
            'Network   closed by --no-lan',
            '',
            'No client elsewhere can reach this machine: the broker is off, and nothing on the local network can reach it either.'
        ]);
        expect(
            statusLines({ ...STATUS, broker: { url: 'wss://broker.ruimte.app', connected: false }, lan: { port: 4220, addresses: [] } }, 4210).slice(3)
        ).toEqual(['Broker    wss://broker.ruimte.app, not connected yet', 'Network   open on port 4220, but this machine has no address on a local network']);
    });

    test('keep awake says whether it holds, and the closed lid what stands between it and holding', () => {
        const awake = (keepAwake: MachineStatus['keepAwake']): string[] => statusLines({ ...STATUS, keepAwake }, 4210).slice(5);
        const lid = { on: true, rule: true, holding: false };
        expect(awake(undefined)).toEqual([]);
        expect(awake({ mode: 'off', onBattery: false, holding: false, lid: null })).toEqual(['Awake     off']);
        expect(awake({ mode: 'working', onBattery: false, holding: true, lid: { ...lid, holding: true } })).toEqual([
            'Awake     while agents work, on the power adapter only; holding now',
            'Lid       sleep is off, so this Mac stays awake with the lid closed'
        ]);
        expect(awake({ mode: 'always', onBattery: true, holding: true, lid })).toEqual([
            'Awake     always, on battery too; holding now',
            'Lid       on, not holding now: it holds while keep awake does, on the power adapter, or on battery from 20% up'
        ]);
        expect(awake({ mode: 'always', onBattery: false, holding: true, lid: { ...lid, on: false } })[1]).toBe(
            'Lid       allowed but off, so a closed lid sleeps this Mac'
        );
        expect(awake({ mode: 'always', onBattery: false, holding: true, lid: { ...lid, rule: false } })[1]).toBe(
            'Lid       a closed lid sleeps this Mac; `ruimte closed-lid install` lets keep awake hold it'
        );
    });

    test('the reach check says how others reach it, each server that was asked, and what to do', () => {
        const reach: NonNullable<MachineStatus['reach']> = {
            checkedAt: Date.UTC(2026, 9, 21, 9, 30),
            cause: 'vpn-blocks-udp',
            severity: 'relayed',
            facts: {
                broker: { url: 'wss://broker.ruimte.app', connected: true },
                granted: true,
                probes: [
                    { kind: 'stun', url: 'stun:turn.ruimte.app:3478', transport: 'udp', outcome: 'unreachable', error: 'No answer in time' },
                    { kind: 'turn', url: 'turns:turn.ruimte.app:5349', transport: 'tls', outcome: 'ok' }
                ],
                lanDoor: { wanted: true, listening: true, port: 4220, addresses: 2 },
                tunnel: 'utun4'
            }
        };
        expect(statusLines({ ...STATUS, reach }, 4210).slice(5)).toEqual([
            'Reach     reachable through the relay only, checked 2026-10-21T09:30:00.000Z',
            'Route     through utun4, a VPN or an exit node',
            '          STUN UDP stun:turn.ruimte.app:3478: no answer (No answer in time)',
            '          TURN TLS turns:turn.ruimte.app:5349: answers',
            '',
            'Traffic leaves through utun4, a VPN or exit node that drops UDP, so connections only work through the relay over TCP.',
            'Let Ruimte bypass the VPN (split tunneling), turn off the exit node, or allow UDP through it.'
        ]);
    });

    test('--json prints the answer whole and --check asks for a fresh check', async () => {
        const asked: string[] = [];
        const out: string[] = [];
        const code = await runStatus({
            port: 4210,
            home: '/home/ruimte/.ruimte',
            readSecret: async () => 'secret',
            fetch: async (input) => {
                asked.push(input);
                return Response.json({ ...STATUS, reach: null });
            },
            out: (line) => out.push(line),
            json: true,
            check: true
        });
        expect(code).toBe(0);
        expect(asked).toEqual(['http://127.0.0.1:4210/machine/status?check=1']);
        expect(JSON.parse(out.join('\n'))).toEqual({ ...STATUS, reach: null });
    });

    test('no home, no daemon, another home or an older daemon ends with 1 and a sentence', async () => {
        const out: string[] = [];
        const err: string[] = [];
        const noHome = await runStatus({
            port: 4210,
            home: '/nowhere',
            readSecret: async () => null,
            out: (line) => out.push(line),
            err: (line) => err.push(line)
        });
        expect(noHome).toBe(1);
        expect(err[0]).toBe(
            'No Ruimte machine has started with /nowhere as its home. Start it with `ruimte service install`, or with `ruimte` in another terminal.'
        );

        const unreadable = await runStatus({
            port: 4210,
            home: '/root/.ruimte',
            readSecret: async () => Promise.reject(new Error('EACCES: permission denied')),
            err: (line) => err.push(line)
        });
        expect(unreadable).toBe(1);
        expect(err[1]).toBe('The local secret in /root/.ruimte cannot be read: EACCES: permission denied');

        const down = await run(async () => Promise.reject(new Error('connection refused')), 4290);
        expect(down).toMatchObject({
            code: 1,
            err: [
                'No Ruimte machine answers on port 4290. Start it with `ruimte service install --port 4290`, or with `ruimte --port 4290` in another terminal.'
            ]
        });
        expect((await run(async () => new Response('Forbidden', { status: 403 }))).err[0]).toContain('Set RUIMTE_HOME');
        expect((await run(async () => new Response('Not found', { status: 404 }))).err[0]).toContain('older than `ruimte status`');
    });
});
