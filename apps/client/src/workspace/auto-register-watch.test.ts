import { afterEach, beforeEach, expect, jest, test } from 'bun:test';
import { usePulsarMachines } from '@/state/pulsar-machines';
import { startPulsarAccount } from '../pulsar/account';
import { REGISTER_RETRY_MIN_MS } from '../pulsar/auto-register';
import type { PulsarPlatform } from '../pulsar/desktop';
import { forgetAccountMachines } from './account-machines';
import { startAutoRegistration } from './auto-register-watch';

const account = { id: 'account-1', provider: 'github' as const, login: 'someone', displayName: null };
const NOW = Date.UTC(2026, 9, 1);
const realFetch = globalThis.fetch;

let online: boolean;
let listsAsked: number;
let stop: () => void;

const platform: PulsarPlatform = {
    addressBook: async () => 'https://pulsar.test',
    keeper: {
        exchange: async () => {
            throw new Error('not used');
        },
        refresh: async () => ({ accessToken: 'a'.repeat(43), accessExpiresAt: NOW + 86_400_000, expiresAt: NOW + 86_400_000, account }),
        restore: async () => ({ account, expiresAt: NOW + 86_400_000 }),
        signOut: async () => undefined
    }
};

async function settle(): Promise<void> {
    for (let i = 0; i < 10; i += 1) {
        jest.advanceTimersByTime(1);

        for (let turn = 0; turn < 20; turn += 1) {
            await Promise.resolve();
        }
    }
}

beforeEach(async () => {
    jest.useFakeTimers({ now: NOW });
    online = false;
    listsAsked = 0;
    globalThis.fetch = (async (input: string) => {
        if (new URL(input).pathname === '/v1/machines') {
            listsAsked += 1;
        }

        if (!online) {
            throw new TypeError('Failed to fetch');
        }

        return Response.json(new URL(input).pathname === '/v1/machines' ? { machines: [], removedMachineIds: [] } : { providers: ['github'] });
    }) as typeof fetch;
    forgetAccountMachines();
    await startPulsarAccount(platform);
    stop = startAutoRegistration();
});

afterEach(async () => {
    stop();
    await startPulsarAccount(null);
    forgetAccountMachines();
    globalThis.fetch = realFetch;
    jest.useRealTimers();
});

test('asks for the account list again after a start without a network, waiting longer each time', async () => {
    await settle();
    expect(listsAsked).toBe(1);
    expect(usePulsarMachines.getState().machines).toBeNull();

    jest.advanceTimersByTime(REGISTER_RETRY_MIN_MS);
    await settle();
    expect(listsAsked).toBe(2);

    online = true;
    jest.advanceTimersByTime(REGISTER_RETRY_MIN_MS);
    await settle();
    expect(listsAsked).toBe(2);

    jest.advanceTimersByTime(REGISTER_RETRY_MIN_MS);
    await settle();
    expect(listsAsked).toBe(3);
    expect(usePulsarMachines.getState().machines).toEqual([]);
});
