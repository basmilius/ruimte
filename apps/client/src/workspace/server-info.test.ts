import { afterEach, describe, expect, test } from 'bun:test';
import type { EndpointInfo } from '@ruimte/contracts';
import { clientRegistry } from '@/action-port/perform';
import { LOCAL_ENDPOINT_ID } from '@/state/endpoints';
import { useServers } from '@/state/server';
import { useSettings } from '@/state/settings';
import { connectFakeMachine, FakeMachine } from '../../testing/fake-machine';
import { settleAll } from '../../testing/settle';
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
        await settleAll();

        expect(machine.requests('endpoint.info')).toEqual([]);
        expect(useServers.getState().byEndpoint[LOCAL_ENDPOINT_ID]?.label).toBe('Studio');
        expect(machine.requests('server.hello')).toHaveLength(1);

        machine.emit('endpoint.changed', { id: 'machine-1', label: 'Studio Renamed', nameSource: 'chosen', icon: null });
        await settleAll();

        expect(machine.requests('endpoint.info')).toHaveLength(1);
        expect(useServers.getState().byEndpoint[LOCAL_ENDPOINT_ID]?.label).toBe('Studio Renamed');
    });

    test('reuses fresh endpointInfo after reconnect instead of issuing a duplicate request', async () => {
        const machine = new FakeMachine();
        machine.connection = { ...machine.connection, endpointInfo: info('First') };
        machine.answer('server.hello', () => ({ platform: 'darwin', home: '/Users/test', version: '1.0.0' }));

        release = connectFakeMachine(machine, LOCAL_ENDPOINT_ID);
        stop = startServerInfo();
        await settleAll();

        expect(machine.requests('endpoint.info')).toEqual([]);
        expect(useServers.getState().byEndpoint[LOCAL_ENDPOINT_ID]?.label).toBe('First');

        machine.connection = { ...machine.connection, endpointInfo: undefined };
        machine.drop();
        machine.connection = { ...machine.connection, endpointInfo: info('After Reconnect') };
        machine.reopen();
        await settleAll();

        expect(machine.requests('endpoint.info')).toEqual([]);
        expect(useServers.getState().byEndpoint[LOCAL_ENDPOINT_ID]?.label).toBe('After Reconnect');
    });

    test('hands this client steering choice to a machine that differs on connect, and leaves a later change of another client alone', async () => {
        await clientRegistry();
        useSettings.getState().update({ chatSteerByDefault: true });
        const machine = new FakeMachine();
        machine.connection = { ...machine.connection, endpointInfo: { ...info('Studio'), steerMessages: false } };
        machine.answer('endpoint.info', () => ({ ...info('Studio'), steerMessages: false }));
        machine.answer('endpoint.setIdentity', () => ({ ...info('Studio'), steerMessages: true }));
        machine.answer('server.hello', () => ({ platform: 'darwin', home: '/Users/test', version: '1.0.0' }));

        release = connectFakeMachine(machine, LOCAL_ENDPOINT_ID);
        stop = startServerInfo();
        await settleAll();

        expect(machine.requests('endpoint.setIdentity')).toEqual([expect.objectContaining({ steerMessages: true })]);

        machine.emit('endpoint.changed', { id: 'machine-1', label: 'Studio', nameSource: 'chosen', icon: null, steerMessages: false });
        await settleAll();

        expect(machine.requests('endpoint.setIdentity')).toHaveLength(1);
    });

    test.each([
        ['already has the choice', { steerMessages: true }],
        ['predates it', {}]
    ])('sends no steering choice to a machine that %s', async (_, kept) => {
        await clientRegistry();
        useSettings.getState().update({ chatSteerByDefault: true });
        const machine = new FakeMachine();
        machine.connection = { ...machine.connection, endpointInfo: { ...info('Studio'), ...kept } };
        machine.answer('server.hello', () => ({ platform: 'darwin', home: '/Users/test', version: '1.0.0' }));

        release = connectFakeMachine(machine, LOCAL_ENDPOINT_ID);
        stop = startServerInfo();
        await settleAll();

        expect(machine.requests('endpoint.setIdentity')).toEqual([]);
    });
});
