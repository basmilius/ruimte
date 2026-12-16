import { describe, expect, test } from 'bun:test';
import type { ConnectionState } from '@/transport/index';
import { LOCAL_ENDPOINT_ID } from '../state/endpoints';
import { describeConnection, describeLastSeen, describeMachine, describeRoute, tooltipMachines } from './connection-info';

describe('describeConnection', () => {
    test.each<[string, ConnectionState, number | null, string]>([
        ['an open socket is connected', { status: 'open', attempts: 0, retryAt: null }, 0, 'Connected'],
        ['an open relayed socket says so', { status: 'open', attempts: 0, retryAt: null, relayed: true }, 0, 'Connected via relay'],
        [
            'a pending retry counts the attempt and the wait',
            { status: 'closed', attempts: 3, retryAt: 4_500 },
            1_000,
            'Reconnecting, attempt 3, next try in 4s'
        ],
        ['the countdown never goes past zero', { status: 'closed', attempts: 1, retryAt: 500 }, 9_000, 'Reconnecting, attempt 1, next try in 0s'],
        ['without a clock the countdown is left out', { status: 'closed', attempts: 3, retryAt: 4_500 }, null, 'Reconnecting, attempt 3'],
        ['a retry on the wire drops the countdown', { status: 'connecting', attempts: 2, retryAt: null }, 0, 'Reconnecting, attempt 2'],
        ['the first connect is no reconnect', { status: 'connecting', attempts: 0, retryAt: null }, 0, 'Connecting'],
        ['a socket that never retried is disconnected', { status: 'closed', attempts: 0, retryAt: null }, 0, 'Disconnected'],
        ['nothing scheduled anymore is disconnected', { status: 'closed', attempts: 4, retryAt: null }, 0, 'Disconnected']
    ])('%s', (_name, connection, now, expected) => {
        expect(describeConnection(connection, now)).toBe(expected);
    });
});

describe('the route of a direct connection', () => {
    test('names the door on the local network, the broker, or a relay, and nothing over a socket', () => {
        const open = { status: 'open', attempts: 0, retryAt: null } as const;
        expect(describeRoute({ ...open, signaled: 'lan' })).toBe('Local network');
        expect(describeRoute({ ...open, signaled: 'broker' })).toBe('Through your account');
        expect(describeRoute({ ...open, signaled: 'broker', relayed: true })).toBe('Via relay');
        expect(describeRoute({ ...open, signaled: null })).toBeNull();
        expect(describeRoute({ status: 'closed', attempts: 1, retryAt: null, signaled: 'lan' })).toBeNull();

        expect(describeConnection({ ...open, signaled: 'lan' }, 0)).toBe('Connected on the local network');
        expect(describeConnection({ ...open, signaled: 'broker' }, 0)).toBe('Connected through your account');
    });
});

describe('describeMachine', () => {
    test.each([
        ['names the local Mac after the machine, not after the endpoint', 'This machine', 'bas-mbp', 'loopback', 'darwin', 'This Mac'],
        ['falls back to the hostname on another platform', 'This machine', 'workshop', 'loopback', 'linux', 'workshop'],
        ['pairs the endpoint with the hostname when they differ', 'Studio', 'mac-studio', 'lan', 'darwin', 'Studio · mac-studio'],
        ['says a name once when both agree', 'Studio', 'Studio', 'lan', 'darwin', 'Studio'],
        ['keeps the endpoint name before the machine has answered', 'Studio', null, null, null, 'Studio']
    ] as const)('%s', (_name, endpointLabel, machineLabel, reachability, platform, expected) => {
        expect(describeMachine({ endpointLabel, machineLabel, reachability, platform })).toBe(expected);
    });
});

describe('a machine without a link', () => {
    test('is not connected rather than disconnected', () => {
        expect(describeConnection({ status: 'closed', attempts: 0, retryAt: null, noLink: true }, 0)).toBe('Not connected');
    });

    test('says when it was last connected, and nothing when it never was', () => {
        expect(describeLastSeen(0, 5 * 60_000)).toBe('Last connected 5m ago');
        expect(describeLastSeen(null, 5 * 60_000)).toBeNull();
    });
});

describe('the machines the connection tooltip lists', () => {
    const rows = [{ id: LOCAL_ENDPOINT_ID }, { id: 'vps' }, { id: 'macbook' }];

    test('a station build lists no local row, even with a link for it in the pool', () => {
        expect(tooltipMachines(rows, [LOCAL_ENDPOINT_ID, 'vps', 'macbook'], false).map((row) => row.id)).toEqual(['vps', 'macbook']);
    });

    test('an app with a daemon behind it lists this machine too, and only machines with a link', () => {
        expect(tooltipMachines(rows, [LOCAL_ENDPOINT_ID, 'vps'], true).map((row) => row.id)).toEqual([LOCAL_ENDPOINT_ID, 'vps']);
    });
});
