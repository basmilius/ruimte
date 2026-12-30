import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { forgetTicket, rememberLocalSecret, rememberTicket } from '@/transport-api/credentials';
import { endpoint } from '../../testing/fake-link';
import { memoryStorage } from '../../testing/memory-storage';
import {
    LOCAL_ENDPOINT_ID,
    endpointForDaemon,
    endpointIdOfMachine,
    localMachineLabel,
    machineInSentence,
    parseStoredEndpoints,
    storedLocalDirect,
    socketUrlFor,
    useEndpoints,
    type Endpoint
} from './endpoints';

function row(id: string, overrides: Partial<Endpoint> = {}): Endpoint {
    return endpoint(id, { httpBaseUrl: `http://${id}:4210`, wsBaseUrl: `ws://${id}:4210`, pairedBy: 'statement', ...overrides });
}

// The store writes through the global, which Bun has none of, so a test that needs one puts a memory one there.
const previousStorage = globalThis.localStorage;

afterEach(() => {
    globalThis.localStorage = previousStorage;
});

describe('endpoints', () => {
    test('the row for this machine says what the machine is, and falls back to saying nothing more', () => {
        expect(localMachineLabel('  Mac mini  ')).toBe('This Mac mini');
        expect(localMachineLabel(null)).toBe('This machine');
        expect(localMachineLabel('')).toBe('This machine');
        expect(machineInSentence(LOCAL_ENDPOINT_ID, 'This Mac mini', 'default')).toBe('this Mac mini');
        expect(machineInSentence('attic', 'This Mac mini', 'default')).toBe('This Mac mini');
        expect(machineInSentence(LOCAL_ENDPOINT_ID, 'This Old House', 'chosen')).toBe('This Old House');
    });

    test('socketUrlFor puts the ticket in the query and leaves a row without one bare', () => {
        const base = { id: 'x', wsBaseUrl: 'ws://box:4210' };
        expect(socketUrlFor(base)).toBe('ws://box:4210/ws');
        rememberTicket('x', 'ticket 9');
        expect(socketUrlFor(base)).toBe('ws://box:4210/ws?token=ticket%209');
        forgetTicket('x');
        expect(socketUrlFor(base)).toBe('ws://box:4210/ws');
    });

    test('the local row never puts the secret the desktop shell read in its URL, only the ticket it traded it for', () => {
        const local = {
            id: 'local',
            label: 'This machine',
            httpBaseUrl: 'http://127.0.0.1:4211',
            wsBaseUrl: 'ws://127.0.0.1:4211',
            reachability: 'loopback' as const,
            daemonId: null,
            daemonPublicKey: null
        };
        expect(socketUrlFor(local)).toBe('ws://127.0.0.1:4211/ws');
        rememberLocalSecret('local', 'secret-1');
        expect(socketUrlFor(local)).toBe('ws://127.0.0.1:4211/ws');
        rememberTicket('local', 'local-ticket');
        expect(socketUrlFor(local)).toBe('ws://127.0.0.1:4211/ws?token=local-ticket');
        forgetTicket('local');
        rememberLocalSecret('local', null);
        expect(socketUrlFor(local)).toBe('ws://127.0.0.1:4211/ws');
    });
});

describe('the stored endpoint list', () => {
    test('a row from a pairing link is dropped, a row of the account is reached directly, and the blob asks to be written again', () => {
        const legacy = JSON.stringify({
            version: 3,
            endpoints: [
                { id: '10.0.0.4:4210', label: 'box', httpBaseUrl: 'http://10.0.0.4:4210', wsBaseUrl: 'ws://10.0.0.4:4210', reachability: 'lan', token: 't' },
                { ...row('linked'), pairedBy: 'link', token: null },
                { ...row('studio', { httpBaseUrl: '', wsBaseUrl: '', daemonPublicKey: 'key' }), token: null, direct: false }
            ],
            activeId: '10.0.0.4:4210'
        });
        const parsed = parseStoredEndpoints(legacy);
        expect(parsed.migrated).toBe(true);
        expect(parsed.endpoints).toEqual([row('studio', { httpBaseUrl: '', wsBaseUrl: '', daemonPublicKey: 'key', direct: true })]);
    });

    test('a blob of this version is taken as it stands, and the local row is never read back', () => {
        const stored = JSON.stringify({ version: 4, endpoints: [row('box', { direct: true }), { ...row('stale'), id: LOCAL_ENDPOINT_ID }], activeId: 'box' });
        const parsed = parseStoredEndpoints(stored);
        expect(parsed.migrated).toBe(false);
        expect(parsed.endpoints.map((endpoint) => endpoint.id)).toEqual(['box']);
    });

    test('a row from before the daemon key pins nothing yet', () => {
        const { daemonPublicKey: _none, ...before } = row('box');
        const parsed = parseStoredEndpoints(JSON.stringify({ version: 4, endpoints: [before], activeId: 'box' }));
        expect(parsed.endpoints[0]).toEqual({ ...before, daemonPublicKey: null, direct: true });
    });

    test('nothing stored and a blob that will not parse both end up empty', () => {
        expect(parseStoredEndpoints(null)).toEqual({ endpoints: [], activeId: null, migrated: false });
        expect(parseStoredEndpoints('{ not json')).toEqual({ endpoints: [], activeId: null, migrated: false });
    });
});

describe('one row per daemon', () => {
    beforeEach(() => {
        useEndpoints.setState({ endpoints: [row(LOCAL_ENDPOINT_ID, { daemonId: null })], activeId: LOCAL_ENDPOINT_ID, mismatched: {} });
    });

    test('a row that answers as another machine is marked, and forgetting it clears the mark', () => {
        useEndpoints.getState().add(row('daemon-a'));
        useEndpoints.getState().noteMismatch('daemon-a', 'daemon-b');
        expect(useEndpoints.getState().mismatched['daemon-a']).toBe('daemon-b');
        useEndpoints.getState().remove('daemon-a');
        expect(useEndpoints.getState().mismatched).toEqual({});
    });

    test('a machine added again keeps its place in the list and the key it pinned', () => {
        useEndpoints.getState().add(row('daemon-a', { label: 'old', daemonPublicKey: 'pinned-key' }));
        useEndpoints.getState().add(row('daemon-b'));
        useEndpoints.getState().add(row('daemon-a', { label: 'new', daemonPublicKey: null }));

        const rows = useEndpoints.getState().endpoints;
        expect(rows.map((endpoint) => endpoint.id)).toEqual([LOCAL_ENDPOINT_ID, 'daemon-a', 'daemon-b']);
        expect(rows[1]?.label).toBe('new');
        expect(rows[1]?.daemonPublicKey).toBe('pinned-key');
    });

    test('a daemon is found whatever address its row sits on, and never the row that is asking', () => {
        useEndpoints.setState({ endpoints: [row(LOCAL_ENDPOINT_ID, { daemonId: 'daemon-here' }), row('daemon-a')] });

        expect(endpointForDaemon('daemon-here')?.id).toBe(LOCAL_ENDPOINT_ID);
        expect(endpointForDaemon('daemon-a')?.id).toBe('daemon-a');
        expect(endpointForDaemon('daemon-a', 'daemon-a')).toBeNull();
        expect(endpointForDaemon('daemon-c')).toBeNull();
    });
});

describe('a direct connection per machine', () => {
    beforeEach(() => {
        globalThis.localStorage = memoryStorage() as unknown as Storage;
        useEndpoints.setState({ endpoints: [row(LOCAL_ENDPOINT_ID, { daemonId: null }), row('daemon-a')], activeId: LOCAL_ENDPOINT_ID, mismatched: {} });
    });

    test('is a choice for this machine, kept beside the list, and every other machine is always reached directly', () => {
        expect(useEndpoints.getState().endpoints.every((endpoint) => endpoint.direct !== true)).toBe(true);
        useEndpoints.getState().setDirect(LOCAL_ENDPOINT_ID, true);

        const raw = localStorage.getItem('ruimte.endpoints');
        expect(parseStoredEndpoints(raw).endpoints.find((endpoint) => endpoint.id === 'daemon-a')?.direct).toBe(true);
        expect(storedLocalDirect(raw)).toBe(true);

        useEndpoints.getState().setDirect(LOCAL_ENDPOINT_ID, false);
        expect(storedLocalDirect(localStorage.getItem('ruimte.endpoints'))).toBe(false);
        expect(storedLocalDirect(null)).toBe(false);
    });

    test('a machine that forgot this client gets a statement on the next attempt again, and this machine never does', () => {
        useEndpoints.getState().settleStatement('daemon-a');
        useEndpoints.getState().requireStatement('daemon-a');
        useEndpoints.getState().requireStatement(LOCAL_ENDPOINT_ID);
        const rows = parseStoredEndpoints(localStorage.getItem('ruimte.endpoints')).endpoints;
        expect(rows.find((endpoint) => endpoint.id === 'daemon-a')?.needsStatement).toBe(true);
        expect(useEndpoints.getState().endpoints.find((endpoint) => endpoint.id === LOCAL_ENDPOINT_ID)?.needsStatement).toBeUndefined();
        useEndpoints.getState().settleStatement('daemon-a');
        expect(useEndpoints.getState().endpoints.find((endpoint) => endpoint.id === 'daemon-a')?.needsStatement).toBe(false);
    });

    test('survives the account opening the same machine again', () => {
        useEndpoints.getState().setDirect('daemon-a', true);
        useEndpoints.getState().add(row('daemon-a', { label: 'again' }));
        expect(useEndpoints.getState().endpoints.find((endpoint) => endpoint.id === 'daemon-a')?.direct).toBe(true);
    });

    test('remembers the door on the local network, and writes only when it moved', () => {
        const door = { port: 4220, addresses: ['192.168.1.20'] };
        useEndpoints.getState().learnLan('daemon-a', door);
        const raw = localStorage.getItem('ruimte.endpoints');
        expect(parseStoredEndpoints(raw).endpoints.find((endpoint) => endpoint.id === 'daemon-a')?.lan).toEqual(door);

        const before = useEndpoints.getState().endpoints;
        useEndpoints.getState().learnLan('daemon-a', { port: 4220, addresses: ['192.168.1.20'] });
        expect(useEndpoints.getState().endpoints).toBe(before);

        useEndpoints.getState().learnLan('daemon-a', null);
        expect(useEndpoints.getState().endpoints.find((endpoint) => endpoint.id === 'daemon-a')?.lan).toBeNull();
    });
});

describe('another window writing the list', () => {
    /* What another window of the same origin leaves in the storage both read. */
    const written = (endpoints: Endpoint[], activeId: string, localDirect = false): void => {
        localStorage.setItem('ruimte.endpoints', JSON.stringify({ version: 4, endpoints, activeId, localDirect }));
    };

    beforeEach(() => {
        globalThis.localStorage = memoryStorage() as unknown as Storage;
        useEndpoints.setState({
            endpoints: [row(LOCAL_ENDPOINT_ID, { daemonId: 'daemon-here' }), row('daemon-a')],
            activeId: 'daemon-a',
            mismatched: {}
        });
    });

    test('takes the rows it opened, and this window stays on its own machine', () => {
        written([row('daemon-a'), row('daemon-b')], LOCAL_ENDPOINT_ID);
        useEndpoints.getState().reload();
        const state = useEndpoints.getState();
        expect(state.endpoints.map((endpoint) => endpoint.id)).toEqual([LOCAL_ENDPOINT_ID, 'daemon-a', 'daemon-b']);
        expect(state.activeId).toBe('daemon-a');
    });

    test('keeps what this page learned about its own machine, with the switch the other window set', () => {
        written([row('daemon-a')], 'daemon-a', true);
        useEndpoints.getState().reload();
        const local = useEndpoints.getState().endpoints.find((endpoint) => endpoint.id === LOCAL_ENDPOINT_ID);
        expect(local?.daemonId).toBe('daemon-here');
        expect(local?.direct).toBe(true);
    });

    test('goes back to its own machine when the active row was forgotten', () => {
        written([], LOCAL_ENDPOINT_ID);
        useEndpoints.getState().reload();
        expect(useEndpoints.getState().activeId).toBe(LOCAL_ENDPOINT_ID);
    });
});

describe('the row of a machine named by its daemon id', () => {
    test('is the row keyed on it, and this computer under local whatever its daemon is called', () => {
        const before = useEndpoints.getState().endpoints;
        useEndpoints.setState({
            endpoints: [row(LOCAL_ENDPOINT_ID, { daemonId: 'daemon-here', reachability: 'loopback' }), row('daemon-b', { daemonId: 'daemon-b' })]
        });
        expect(endpointIdOfMachine('daemon-b')).toBe('daemon-b');
        expect(endpointIdOfMachine('daemon-here')).toBe(LOCAL_ENDPOINT_ID);
        // A machine without a row keeps the name it was given.
        expect(endpointIdOfMachine('daemon-z')).toBe('daemon-z');
        useEndpoints.setState({ endpoints: before });
    });
});
