import { beforeEach, describe, expect, test } from 'bun:test';
import { turnOver } from '../testing/settle.ts';
import { isLocalAddress } from '../visuals/local-address.ts';
import { SOCKS_REPLY } from '../visuals/socks-proxy.ts';
import { AddressGate } from './address-gate.ts';

const NAMES: Record<string, string[]> = {
    'example.com': ['93.184.216.34'],
    'www.google.com': ['93.184.216.35'],
    'nas.home': ['192.168.1.4'],
    // A public name whose owner points it at this machine as well.
    'rebind.example': ['127.0.0.1', '93.184.216.34'],
    'mine.example': ['127.0.0.1']
};

let asked: string[];
let full: boolean;
let gate: AddressGate;

beforeEach(() => {
    asked = [];
    full = false;
    gate = new AddressGate({
        resolve: async (host) => NAMES[host] ?? Promise.reject(new Error('ENOTFOUND')),
        isLocal: (address) => isLocalAddress(address, ['203.0.113.50']),
        deniedPorts: () => [4210],
        fullAccess: () => full,
        ask: (host) => asked.push(host)
    });
});

describe('a request', () => {
    test.each([
        'http://localhost:3000/',
        'http://app.localhost:3000/',
        'http://127.0.0.1:8080/',
        'http://[::1]:8080/',
        'http://nas.home/',
        'ws://192.168.1.4/live',
        'http://203.0.113.50/',
        'data:text/html,hi',
        'http://nowhere.invalid/'
    ])('%s goes on without a question', async (url) => {
        expect(await gate.request(url)).toBeNull();
        expect(asked).toEqual([]);
    });

    test.each(['https://example.com/', 'wss://example.com/', 'http://rebind.example/', 'http://93.184.216.34/', 'https://EXAMPLE.com./'])(
        '%s waits for the person',
        async (url) => {
            const held = gate.request(url);
            await turnOver();
            expect(gate.asking).toBe(true);
            expect(asked).toHaveLength(1);
            gate.answered(false);
            expect(await held).toBe('declined');
        }
    );

    test.each(['http://localhost:4210/', 'http://127.0.0.1:4210/', 'http://203.0.113.50:4210/', 'http://mine.example:4210/', 'http://rebind.example:4210/'])(
        '%s is a port of Ruimte, whatever was answered',
        async (url) => {
            full = true;
            expect(await gate.request(url)).toBe('ruimte');
            expect(gate.refusal(url)).toBe('ruimte');
        }
    );

    test('a card nobody answered fails what waited, and the next request asks again', async () => {
        const held = gate.request('https://example.com/');
        await turnOver();
        gate.lapsed();
        expect(await held).toBe('unanswered');

        const again = gate.request('https://example.com/');
        await turnOver();
        expect(asked).toHaveLength(2);
        gate.answered(true);
        expect(await again).toBeNull();
        expect(gate.open).toBe(true);
    });
});

describe('a connection', () => {
    const connect = (host: string, port = 443): ReturnType<AddressGate['connect']> => gate.connect({ type: 'domain', host, port });

    test('goes to the addresses that were checked', async () => {
        expect(await connect('nas.home')).toEqual({ addresses: ['192.168.1.4'] });
        gate.answered(true);
        expect(await connect('example.com')).toEqual({ addresses: ['93.184.216.34'] });
    });

    test('is refused to a public address without a yes, and asks for the next time', async () => {
        expect(await connect('rebind.example')).toEqual({ reply: SOCKS_REPLY.notAllowed });
        expect(asked).toEqual(['rebind.example']);
        gate.answered(false);
        expect(await connect('example.com')).toEqual({ reply: SOCKS_REPLY.notAllowed });
        expect(asked).toHaveLength(1);
    });

    test('the browser makes by itself asks nobody, and a page that wants the same address does', async () => {
        expect(await connect('www.google.com')).toEqual({ reply: SOCKS_REPLY.notAllowed });
        expect(asked).toEqual([]);
        void gate.request('https://www.google.com/');
        await turnOver();
        expect(asked).toEqual(['www.google.com']);
    });

    test('is refused to a port of Ruimte and to a name nobody knows', async () => {
        full = true;
        expect(await connect('mine.example', 4210)).toEqual({ reply: SOCKS_REPLY.notAllowed });
        expect(await connect('nowhere.invalid')).toEqual({ reply: SOCKS_REPLY.hostUnreachable });
    });
});
