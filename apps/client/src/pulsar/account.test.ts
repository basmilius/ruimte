import { afterEach, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';
import { useUi } from '@/state/ui';
import { memoryStorage } from '../../testing/memory-storage';
import { linkPulsarProvider, refreshPulsarIdentities, startPulsarAccount, usePulsarAccount } from './account';
import type { PulsarPlatform } from './desktop';
import { beginWebLogin } from './web';

const NOW = Date.UTC(2026, 9, 1);
const REDIRECT = 'https://station.ruimte.app/pulsar/callback';

const account = { id: 'account-1', provider: 'github' as const, login: 'someone', displayName: null };
const identities = [{ provider: 'github' as const, login: 'someone', displayName: null, createdAt: NOW }];

const realFetch = globalThis.fetch;
const realLocation = Object.getOwnPropertyDescriptor(globalThis, 'location');
const realHistory = Object.getOwnPropertyDescriptor(globalThis, 'history');

function webPlatform(storage = memoryStorage()): PulsarPlatform {
    return {
        addressBook: async () => 'https://pulsar.test',
        keeper: {
            exchange: async () => {
                throw new Error('not used');
            },
            refresh: async () => ({ accessToken: 'a'.repeat(43), accessExpiresAt: NOW + 900_000, expiresAt: NOW + 86_400_000, account }),
            restore: async () => ({ account, expiresAt: NOW + 86_400_000 }),
            signOut: async () => undefined
        },
        web: { redirectUri: REDIRECT, storage }
    };
}

function setGlobal(name: 'location' | 'history', value: unknown): void {
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}

function restoreGlobal(name: 'location' | 'history', descriptor: PropertyDescriptor | undefined): void {
    if (descriptor) {
        Object.defineProperty(globalThis, name, descriptor);
    } else {
        Reflect.deleteProperty(globalThis, name);
    }
}

function standAt(address: string): void {
    setGlobal('location', new URL(address));
    setGlobal('history', { replaceState: () => undefined });
}

describe('the Ruimte account of this client', () => {
    let accountAnswer: () => Response;

    beforeEach(() => {
        setSystemTime(NOW);
        standAt('https://station.ruimte.app/');
        accountAnswer = () => Response.json({ account, identities });
        globalThis.fetch = (async (input: string) => {
            const path = new URL(input).pathname;
            if (path === '/v1/providers') {
                return Response.json({ providers: ['github', 'apple'] });
            }
            return path === '/v1/account'
                ? accountAnswer()
                : Response.json({ error: { code: 'provider-linked', message: 'No room for another provider' } }, { status: 409 });
        }) as unknown as typeof fetch;
    });

    afterEach(async () => {
        await startPulsarAccount(null);
        usePulsarAccount.setState(usePulsarAccount.getInitialState(), true);
        restoreGlobal('location', realLocation);
        restoreGlobal('history', realHistory);
        globalThis.fetch = realFetch;
        setSystemTime();
    });

    test('a provider that could not be added keeps its reason when the account section reads the account again', async () => {
        await startPulsarAccount(webPlatform());
        await linkPulsarProvider('apple');
        expect(usePulsarAccount.getState().error).toBe('No room for another provider');

        await refreshPulsarIdentities();

        expect(usePulsarAccount.getState()).toMatchObject({ error: 'No room for another provider', identities });
    });

    test('a read of the account that failed is taken back by the next one that works', async () => {
        await startPulsarAccount(webPlatform());
        accountAnswer = () => Response.json({ error: { code: 'rate-limited', message: 'Down for a moment' } }, { status: 429 });
        await refreshPulsarIdentities();
        expect(usePulsarAccount.getState().error).toBe('Down for a moment');

        accountAnswer = () => Response.json({ account, identities });
        await refreshPulsarIdentities();

        expect(usePulsarAccount.getState()).toMatchObject({ error: null, identities });
    });

    test.each([
        ['adding a provider', { link: 't'.repeat(43) }, true],
        ['a sign-in of the account section', { confirm: true }, true],
        ['a sign-in with a step of its own after it', {}, false]
    ])('coming back from %s that was canceled', async (_name, started, opensSection) => {
        const storage = memoryStorage();
        const start = new URL(await beginWebLogin(storage, { addressBookUrl: 'https://pulsar.test', redirectUri: REDIRECT, provider: 'apple', ...started }));
        standAt(`${REDIRECT}?error=access_denied&state=${start.searchParams.get('state')}`);

        await startPulsarAccount(webPlatform(storage));

        expect(usePulsarAccount.getState().status).toBe('signed-in');
        expect(usePulsarAccount.getState().error).toContain('canceled');
        expect(useUi.getState().settings.open).toBe(opensSection);
    });
});
