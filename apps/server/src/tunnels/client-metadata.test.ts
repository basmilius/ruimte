import { describe, expect, jest, test } from 'bun:test';
import { isBlockedAddress, type PublicWeb } from '../web/public-get.ts';
import { allowedRedirect, CLIENT_NOT_IDENTIFIED, ClientMetadataError, fetchClientMetadata, METADATA_MAX_BYTES } from './client-metadata.ts';

const URL_OF_CLIENT = 'https://client.example/oauth/meta.json';

interface Options {
    addresses?: string[];
    status?: number;
    type?: string;
    body?: string;
    /* The addresses the name leads to on each lookup, for a name that answers differently the second time. */
    lookups?: string[][];
}

async function* pieces(text: string): AsyncGenerator<Uint8Array> {
    const bytes = new TextEncoder().encode(text);

    for (let at = 0; at < bytes.length; at += 8192) {
        yield bytes.subarray(at, at + 8192);
    }
}

function ports(document: unknown, options: Options = {}): PublicWeb & { got: Array<{ url: string; address: string }>; resolved: number } {
    const given = {
        got: [] as Array<{ url: string; address: string }>,
        resolved: 0,
        resolve: async () => {
            const answer = options.lookups?.[given.resolved] ?? options.addresses ?? ['93.184.216.34'];

            given.resolved += 1;

            return answer;
        },
        get: async (url: URL, address: string) => {
            given.got.push({ url: url.href, address });

            return {
                status: options.status ?? 200,
                contentType: options.type ?? 'application/json',
                location: null,
                body: pieces(options.body ?? JSON.stringify(document))
            };
        }
    };

    return given;
}

const document = { client_id: URL_OF_CLIENT, client_name: 'Hosted Claude', redirect_uris: ['https://client.example/callback'] };

describe('addresses that are not public', () => {
    test.each([
        '127.0.0.1',
        '10.1.2.3',
        '172.16.0.1',
        '172.31.255.255',
        '192.168.1.1',
        '169.254.169.254',
        '100.64.0.1',
        '0.0.0.0',
        '224.0.0.1',
        '::1',
        '::',
        'fe80::1',
        'fd12:3456::1',
        'fc00::1',
        '::ffff:127.0.0.1',
        '::ffff:7f00:1',
        '[::1]',
        'not an address',
        // ::/96, the IPv4-compatible range, in every spelling.
        '::7f00:1',
        '::127.0.0.1',
        '::8.8.8.8',
        '0:0:0:0:0:0:7f00:1',
        '2002:7f00:1::1',
        // Reserved ranges, IPv6 outside global unicast and a Teredo address.
        '192.0.0.0',
        '192.0.0.255',
        '192.0.2.0',
        '192.0.2.255',
        // Mapped and NAT64, for a reserved range and for a public address beside it.
        '::ffff:192.0.0.1',
        '::ffff:c000:1',
        '::ffff:192.0.2.1',
        '::ffff:c000:201',
        '::ffff:192.0.78.9',
        '64:ff9b::c000:201',
        '198.18.0.1',
        '203.0.113.9',
        '2001:db8::1',
        'fec0::1',
        'ff02::1',
        '100::1',
        '1::1',
        '2001:0:5db8:d822::1'
    ])('%s is blocked', (address) => {
        expect(isBlockedAddress(address)).toBe(true);
    });

    test.each([
        '93.184.216.34',
        '172.32.0.1',
        '2606:4700:4700::1111',
        // Next to the two reserved parts of 192.0.0.0/16, and WordPress.com inside it.
        '191.255.255.255',
        '192.0.1.0',
        '192.0.1.255',
        '192.0.3.0',
        '192.0.78.9',
        '192.0.78.17',
        '192.0.255.255',
        '192.1.0.0'
    ])('%s is public', (address) => {
        expect(isBlockedAddress(address)).toBe(false);
    });
});

describe('the metadata document of a client', () => {
    test('is read from a public https address and names the client and its redirects', async () => {
        const answer = await fetchClientMetadata(URL_OF_CLIENT, ports(document));

        expect(answer).toEqual({ clientId: URL_OF_CLIENT, clientName: 'Hosted Claude', redirectUris: ['https://client.example/callback'] });
    });

    test('falls back to the checked IPv4 address when IPv6 refuses the connection, without another lookup', async () => {
        const ipv6 = '2606:4700:4700::1111';
        const ipv4 = '93.184.216.34';
        const given = ports(document, { lookups: [[ipv6, ipv4], ['169.254.169.254']] });
        const attempts: string[] = [];

        const answer = await fetchClientMetadata(URL_OF_CLIENT, {
            resolve: given.resolve,
            get: async (url, address, signal, headers) => {
                attempts.push(address);

                if (address === ipv6) {
                    throw new Error('connect ECONNREFUSED');
                }

                return given.get(url, address, signal, headers);
            }
        });

        expect(answer.clientName).toBe(document.client_name);
        expect(given.resolved).toBe(1);
        expect(attempts).toEqual([ipv6, ipv4]);
        expect(given.got).toEqual([{ url: URL_OF_CLIENT, address: ipv4 }]);
    });

    test('leaves time for a working address when an earlier connection stalls', async () => {
        const stalled = '2606:4700:4700::1111';
        const reachable = '93.184.216.34';
        const given = ports(document, { addresses: [stalled, reachable] });
        const started = Promise.withResolvers<AbortSignal>();

        jest.useFakeTimers();

        try {
            const result = fetchClientMetadata(URL_OF_CLIENT, {
                resolve: given.resolve,
                get: (url, address, signal, headers) => {
                    if (address !== stalled) {
                        signal.throwIfAborted();

                        return given.get(url, address, signal, headers);
                    }

                    return new Promise((_, reject) => {
                        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
                        started.resolve(signal);
                    });
                }
            }).catch((error: unknown) => error);

            const signal = await started.promise;

            jest.advanceTimersByTime(2_000);

            expect(signal.aborted).toBe(true);
            expect(await result).toMatchObject({ clientName: document.client_name });
            expect(given.got).toEqual([{ url: URL_OF_CLIENT, address: reachable }]);
        } finally {
            jest.useRealTimers();
        }
    });

    test('rejects a document with a mismatched client ID even if another address could answer', async () => {
        const first = '2606:4700:4700::1111';
        const second = '93.184.216.34';
        const given = ports({ ...document, client_id: 'https://other.example/meta.json' }, { addresses: [first, second] });
        const valid = ports(document);

        await expect(
            fetchClientMetadata(URL_OF_CLIENT, {
                resolve: given.resolve,
                get: (url, address, signal, headers) =>
                    address === first ? given.get(url, address, signal, headers) : valid.get(url, address, signal, headers)
            })
        ).rejects.toThrow(CLIENT_NOT_IDENTIFIED);
        expect(valid.got).toEqual([]);
    });

    test('is never fetched from a private address, a name that leads to one or a literal one', async () => {
        for (const addresses of [['10.0.0.5'], ['93.184.216.34', '127.0.0.1'], ['::1'], ['::7f00:1'], []]) {
            const given = ports(document, { addresses });

            await expect(fetchClientMetadata(URL_OF_CLIENT, given)).rejects.toBeInstanceOf(ClientMetadataError);
            expect(given.got).toEqual([]);
        }

        for (const literal of [
            'https://127.0.0.1/meta.json',
            'https://169.254.169.254/latest/meta.json',
            'https://[::1]/meta.json',
            'https://[::7f00:1]/meta.json',
            'https://10.0.0.1/m.json'
        ]) {
            const given = ports(document);

            await expect(fetchClientMetadata(literal, given)).rejects.toBeInstanceOf(ClientMetadataError);
            expect(given.got).toEqual([]);
        }
    });

    test('is refused for anything but an https address with a path and no credentials', async () => {
        for (const address of [
            'http://client.example/meta.json',
            'https://client.example/',
            'https://user:pass@client.example/meta.json',
            'https://client.example/meta.json#frag',
            'ftp://client.example/m',
            'nonsense'
        ]) {
            await expect(fetchClientMetadata(address, ports(document))).rejects.toBeInstanceOf(ClientMetadataError);
        }
    });

    test('says the same thing about every way it can fail, so the answer shows nothing of the network', async () => {
        const huge = JSON.stringify({ ...document, padding: 'x'.repeat(METADATA_MAX_BYTES) });
        const failures: Array<Promise<unknown>> = [
            fetchClientMetadata(URL_OF_CLIENT, ports(document, { addresses: ['10.0.0.5'] })),
            fetchClientMetadata(URL_OF_CLIENT, ports(document, { addresses: [] })),
            fetchClientMetadata(URL_OF_CLIENT, ports(document, { status: 404 })),
            fetchClientMetadata(URL_OF_CLIENT, ports(document, { status: 500 })),
            fetchClientMetadata(URL_OF_CLIENT, ports(document, { type: 'text/html' })),
            fetchClientMetadata(URL_OF_CLIENT, ports(null, { body: '{nope' })),
            fetchClientMetadata(URL_OF_CLIENT, ports(null, { body: huge })),
            fetchClientMetadata(URL_OF_CLIENT, ports({ client_id: URL_OF_CLIENT })),
            fetchClientMetadata('http://client.example/meta.json', ports(document)),
            fetchClientMetadata('nonsense', ports(document)),
            fetchClientMetadata(URL_OF_CLIENT, {
                resolve: async () => {
                    throw new Error('getaddrinfo ENOTFOUND client.example');
                },
                get: async () => ports(document).get(new URL(URL_OF_CLIENT), '1.1.1.1', AbortSignal.timeout(1), {})
            }),
            fetchClientMetadata(URL_OF_CLIENT, {
                resolve: async () => ['93.184.216.34'],
                get: async () => {
                    throw new Error('connect ECONNREFUSED 93.184.216.34:443');
                }
            })
        ];
        const messages = (await Promise.all(
            failures.map((failure) =>
                failure.then(
                    () => 'resolved',
                    (e: unknown) => (e as Error).message
                )
            )
        )) as string[];

        expect(new Set(messages)).toEqual(new Set([CLIENT_NOT_IDENTIFIED]));
    });
});

describe('a redirect', () => {
    const metadata = {
        clientId: URL_OF_CLIENT,
        clientName: 'Hosted Claude',
        redirectUris: ['https://client.example/callback', 'http://127.0.0.1:5000/cb', 'http://client.example/plain']
    };

    test('has to be listed exactly', () => {
        expect(allowedRedirect('https://client.example/callback', metadata)).toBe(true);
        expect(allowedRedirect('https://client.example/callback/', metadata)).toBe(false);
        expect(allowedRedirect('https://client.example/callback?x=1', metadata)).toBe(false);
        expect(allowedRedirect('https://evil.example/callback', metadata)).toBe(false);
    });

    test('is plain http only on loopback', () => {
        expect(allowedRedirect('http://127.0.0.1:5000/cb', metadata)).toBe(true);
        expect(allowedRedirect('http://client.example/plain', metadata)).toBe(false);
    });
});
