import { describe, expect, test } from 'bun:test';
import { LOCAL_ENDPOINT_ID } from '@/state/endpoints';
import type { ConnectionState, TransportStatus } from '../transport-api/transport';
import { startWakeReconnect, type WakePage, type WakePool } from './wake';

function setup(statuses: Record<string, TransportStatus>) {
    const calls: string[] = [];
    const page = Object.assign(new EventTarget(), { visibilityState: 'hidden' as DocumentVisibilityState });
    const frame = new EventTarget();

    const pool: WakePool = {
        ids: () => Object.keys(statuses),
        statusOf: (endpointId): ConnectionState => ({ status: statuses[endpointId] ?? 'closed', attempts: 0, retryAt: null }),
        reconnect: (endpointId) => calls.push(`reconnect ${endpointId}`),
        retry: (endpointId, reason) => calls.push(`${reason} ${endpointId}`)
    };

    const stop = startWakeReconnect(pool, {
        page: { document: page, window: frame } as unknown as WakePage,
        networkChanged: () => calls.push('forget')
    });

    return { calls, page, frame, stop };
}

describe('waking up', () => {
    test('a page that turns visible tries every machine, and starts over with the one on this computer', () => {
        const { calls, page } = setup({ [LOCAL_ENDPOINT_ID]: 'closed', studio: 'closed' });
        page.dispatchEvent(new Event('visibilitychange'));
        expect(calls).toEqual([]);

        page.visibilityState = 'visible';
        page.dispatchEvent(new Event('visibilitychange'));
        expect(calls).toEqual([`reconnect ${LOCAL_ENDPOINT_ID}`, 'person studio']);
    });

    test('the machine on this computer keeps its link, or the try that is running', () => {
        for (const status of ['open', 'connecting'] as const) {
            const { calls, page } = setup({ [LOCAL_ENDPOINT_ID]: status });
            page.visibilityState = 'visible';
            page.dispatchEvent(new Event('visibilitychange'));
            expect(calls).toEqual([]);
        }
    });

    test('a window that gets the focus and a network that comes back try the other machines', () => {
        const { calls, frame } = setup({ [LOCAL_ENDPOINT_ID]: 'closed', studio: 'closed', attic: 'closed' });
        frame.dispatchEvent(new Event('focus'));
        expect(calls.splice(0)).toEqual(['person studio', 'person attic']);

        frame.dispatchEvent(new Event('online'));
        expect(calls).toEqual(['forget', 'network studio', 'network attic']);
    });

    test('nothing is tried once it stopped', () => {
        const { calls, page, frame, stop } = setup({ studio: 'closed' });
        stop();
        page.visibilityState = 'visible';
        page.dispatchEvent(new Event('visibilitychange'));
        frame.dispatchEvent(new Event('focus'));
        frame.dispatchEvent(new Event('online'));
        expect(calls).toEqual([]);
    });
});
