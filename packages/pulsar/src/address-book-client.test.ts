import { describe, expect, test } from 'bun:test';
import { AddressBookClient, AddressBookRequestError } from './index.ts';

function client(answer: (url: string, init: RequestInit) => Response): { client: AddressBookClient; calls: { url: string; init: RequestInit }[] } {
    const calls: { url: string; init: RequestInit }[] = [];
    return {
        calls,
        client: new AddressBookClient({
            baseUrl: 'https://pulsar.test',
            fetch: async (url, init) => {
                calls.push({ url, init });
                return answer(url, init);
            }
        })
    };
}

describe('an answer', () => {
    test('an answer of another shape, and an address book that refuses, are errors a caller can tell apart', async () => {
        const nonsense = client(() => Response.json({ machines: 'x' }));
        await expect(nonsense.client.listMachines('t')).rejects.toMatchObject({ code: 'bad-answer' });
        const unconfigured = client(() => Response.json({ error: { code: 'not-configured', message: 'No machines yet' } }, { status: 503 }));
        const error = await unconfigured.client.listMachines('t').catch((e: unknown) => e);
        expect(error).toBeInstanceOf(AddressBookRequestError);
        expect(error).toMatchObject({ code: 'not-configured', status: 503, message: 'No machines yet' });
    });

    test('an answer that breaks off is no answer, while a refusal that does keeps its status', async () => {
        const broken = (status: number) =>
            client(() => new Response(new ReadableStream({ start: (body) => body.error(new Error('reset')) }), { status })).client;
        await expect(broken(200).listMachines('t')).rejects.toMatchObject({ code: 'network', message: 'The address book could not be reached: reset' });
        await expect(broken(502).listMachines('t')).rejects.toMatchObject({ code: 'bad-answer', status: 502 });
        await expect(broken(200).deleteMachine('t', 'machine-1')).resolves.toBeUndefined();
    });
});

describe('a machine', () => {
    test('is named in the path with its id escaped', async () => {
        const { client: book, calls } = client(() => new Response(null, { status: 204 }));
        await book.deleteMachine('access-token', 'a/b c');
        expect(calls[0]!.url).toBe('https://pulsar.test/v1/machines/a%2Fb%20c');
        expect(new Headers(calls[0]!.init.headers).get('authorization')).toBe('Bearer access-token');
    });
});
