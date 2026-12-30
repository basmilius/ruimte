import { isIP } from 'node:net';
import { ipv6Groups, isLocalAddress, translatedIpv4, tunneledIpv4 } from '../visuals/local-address.ts';

const ATTEMPT_TIMEOUT_MS = 1_000;

/* The answer to a get, with the body in pieces, so a reader stops at its size cap. */
export interface PublicResponse {
    status: number;
    contentType: string | null;
    location: string | null;
    body: AsyncIterable<Uint8Array>;
}

export interface PublicWeb {
    resolve(hostname: string): Promise<string[]>;
    /*
     * Reads the page from exactly this address, and from no other: the connection is made to `address` while the name stays the
     * name of the TLS certificate and of the `Host` header. A second lookup here would let a name answer once with a public address
     * and once with a private one.
     */
    get(url: URL, address: string, signal: AbortSignal, headers: Record<string, string>): Promise<PublicResponse>;
}

/* Says nothing about where the address led, which would tell a caller about this machine's network. */
export class NotPublicError extends Error {
    constructor() {
        super('This is no public https address');
    }
}

export class TooLargeError extends Error {
    constructor() {
        super('This is more than is read');
    }
}

/* Whether an address leads somewhere only this machine or its network can go, or is one an IPv4 address hides in. */
export function isBlockedAddress(address: string): boolean {
    if (isLocalAddress(address)) {
        return true;
    }

    const plain = address.replace(/^\[|\]$/g, '');

    if (isIP(plain) === 4) {
        return false;
    }

    const groups = ipv6Groups(plain);

    // A mapped, NAT64, 6to4 or Teredo address leads wherever its IPv4 part does, so none is fetched.
    return groups === null || translatedIpv4(groups) !== null || tunneledIpv4(groups).length > 0;
}

/* The addresses of a name. The lookup itself cannot be stopped, so past the signal its answer is dropped. */
async function resolveWithin(web: PublicWeb, hostname: string, signal: AbortSignal): Promise<string[]> {
    signal.throwIfAborted();

    const aborted = Promise.withResolvers<never>();
    const abort = (): void => aborted.reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });

    try {
        return await Promise.race([web.resolve(hostname), aborted.promise]);
    } finally {
        signal.removeEventListener('abort', abort);
    }
}

/*
 * Gets an https URL on a public host: no credentials in it, no IP literal in a private range, and no name that leads to
 * one. Every answer of one lookup is checked before connecting, so a retry cannot use an unchecked address. A redirect
 * is handed back and never followed, since where it leads was not checked.
 */
export async function getPublic(web: PublicWeb, url: URL, signal: AbortSignal, headers: Record<string, string>): Promise<PublicResponse> {
    if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') {
        throw new NotPublicError();
    }

    const hostname = url.hostname.replace(/^\[|\]$/g, '');
    const addresses = isIP(hostname) === 0 ? await resolveWithin(web, hostname, signal) : [hostname];

    if (addresses.length === 0 || addresses.some(isBlockedAddress)) {
        throw new NotPublicError();
    }

    for (const address of addresses.slice(0, -1)) {
        signal.throwIfAborted();

        // An unreachable address must leave time for the rest. After headers, the body gets the remaining overall budget.
        const attempt = new AbortController();
        const timer = setTimeout(() => attempt.abort(), ATTEMPT_TIMEOUT_MS);

        try {
            return await web.get(url, address, AbortSignal.any([signal, attempt.signal]), headers);
        } catch {
            continue;
        } finally {
            clearTimeout(timer);
        }
    }

    signal.throwIfAborted();

    return await web.get(url, addresses.at(-1)!, signal, headers);
}

/* The body, as long as it is no larger than `max` bytes. */
export async function boundedBytes(body: AsyncIterable<Uint8Array>, max: number): Promise<Uint8Array> {
    const pieces: Uint8Array[] = [];
    let total = 0;

    for await (const piece of body) {
        total += piece.byteLength;

        if (total > max) {
            throw new TooLargeError();
        }

        pieces.push(piece);
    }

    return Buffer.concat(pieces);
}
