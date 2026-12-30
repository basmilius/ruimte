import { lookup } from 'node:dns/promises';
import https from 'node:https';
import { isIP } from 'node:net';
import type { PublicWeb } from './public-get.ts';

type LookupCallback = (error: Error | null, address: string | Array<{ address: string; family: number }>, family?: number) => void;

/*
 * Connects to `address` and nowhere else. `lookup` is the only place a name is turned into an address, and it answers with the one that
 * was checked; `servername` and the `Host` header keep the name, so the certificate is judged against the hostname of the URL.
 * Bun and Node both call `lookup` with `all` set or not, so it answers either way. `tls` is for a test with a certificate of its own.
 */
export function pinnedGet(tls: { ca?: string | Buffer } = {}): PublicWeb['get'] {
    return (url, address, signal, headers) =>
        new Promise((resolve, reject) => {
            const hostname = url.hostname.replace(/^\[|\]$/g, '');
            const family = isIP(address);
            const request = https.request(
                {
                    host: hostname,
                    port: url.port === '' ? 443 : Number(url.port),
                    path: `${url.pathname}${url.search}`,
                    method: 'GET',
                    headers: { ...headers, host: url.host },
                    // A pooled socket could skip the lookup and use the address of an earlier request.
                    agent: false,
                    servername: isIP(hostname) === 0 ? hostname : undefined,
                    lookup: ((_host: string, options: { all?: boolean }, callback: LookupCallback) =>
                        options.all === true ? callback(null, [{ address, family }]) : callback(null, address, family)) as never,
                    signal,
                    ...tls
                },
                (response) =>
                    resolve({
                        status: response.statusCode ?? 0,
                        contentType: response.headers['content-type'] ?? null,
                        location: response.headers.location ?? null,
                        body: response
                    })
            );

            request.on('error', reject);
            request.end();
        });
}

export function realPublicWeb(): PublicWeb {
    return {
        resolve: async (hostname) => (await lookup(hostname, { all: true })).map((entry) => entry.address),
        get: pinnedGet()
    };
}
