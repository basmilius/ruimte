import type { Machine } from '@ruimte/pulsar';
import type { Endpoint } from '@/state/endpoints';

const KEY = 'A'.repeat(43);

/* A machine this client opened through the account. */
export function openedMachine(id: string, overrides: Partial<Endpoint> = {}): Endpoint {
    return {
        id,
        label: `Row ${id}`,
        httpBaseUrl: '',
        wsBaseUrl: '',
        reachability: 'public',
        daemonId: id,
        daemonPublicKey: KEY,
        pairedBy: 'statement',
        ...overrides
    };
}

export function accountMachine(id: string, overrides: Partial<Machine> = {}): Machine {
    return {
        id,
        name: `Account ${id}`,
        icon: null,
        publicKey: KEY,
        brokerUrl: 'wss://broker.example.com',
        lastSeenAt: null,
        ...overrides
    };
}
