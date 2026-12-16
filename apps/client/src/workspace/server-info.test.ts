import { afterEach, describe, expect, test } from 'bun:test';
import type { EndpointInfo } from '@ruimte/contracts';
import { LOCAL_ENDPOINT_ID } from '@/state/endpoints';
import { useServers } from '@/state/server';
import { connectFakeMachine, FakeMachine } from '../../testing/fake-machine';
import { startServerInfo } from './server-info';

function info(label: string): EndpointInfo {
    return {
        id: 'machine-1',
        label,
        nameSource: 'chosen',
        platform: 'darwin',
        version: '1.0.0',
        reachability: 'loopback',
        authenticated: false,
        features: ['endpoint.info']
    };
}

async function flush(): Promise<void> {
    for (let i = 0; i < 6; i++) {
        await Promise.resolve();
    }
}

describe('startServerInfo', () => {
    let release: (() => void) | null = null;
    let stop: (() => void) | null = null;

    afterEach(() => {
        stop?.();
        stop = null;
        release?.();
        release = null;
    });

    test('reuses endpointInfo from the protocol check on open and fetches fresh info on endpoint.changed', async () => {
        const machine = new FakeMachine();
        machine.connection = { ...machine.connection, endpointInfo: info('Studio') };
        machine.answer('endpoint.info', () => info('Studio Renamed'));
        machine.answer('server.hello', () => ({ platform: 'darwin', home: '/Users/test', version: '1.0.0', model: 'Mac Studio' }));

        release = connectFakeMachine(machine, LOCAL_ENDPOINT_ID);
        stop = startServerInfo();
        await flush();

        expect(machine.requests('endpoint.info')).toEqual([]);
        expect(useServers.getState().byEndpoint[LOCAL_ENDPOINT_ID]?.label).toBe('Studio');
        expect(machine.requests('server.hello')).toHaveLength(1);

        machine.emit('endpoint.changed', { id: 'machine-1', label: 'Studio Renamed', nameSource: 'chosen', icon: null });
        await flush();

        expect(machine.requests('endpoint.info')).toHaveLength(1);
        expect(useServers.getState().byEndpoint[LOCAL_ENDPOINT_ID]?.label).toBe('Studio Renamed');
    });

    test('reuses fresh endpointInfo after reconnect instead of issuing a duplicate request', async () => {
        const machine = new FakeMachine();
        machine.connection = { ...machine.connection, endpointInfo: info('First') };
        machine.answer('server.hello', () => ({ platform: 'darwin', home: '/Users/test', version: '1.0.0' }));

        release = connectFakeMachine(machine, LOCAL_ENDPOINT_ID);
        stop = startServerInfo();
        await flush();

        expect(machine.requests('endpoint.info')).toEqual([]);
        expect(useServers.getState().byEndpoint[LOCAL_ENDPOINT_ID]?.label).toBe('First');

        machine.connection = { ...machine.connection, endpointInfo: undefined };
        machine.drop();
        machine.connection = { ...machine.connection, endpointInfo: info('After Reconnect') };
        machine.reopen();
        await flush();

        expect(machine.requests('endpoint.info')).toEqual([]);
        expect(useServers.getState().byEndpoint[LOCAL_ENDPOINT_ID]?.label).toBe('After Reconnect');
    });
});
