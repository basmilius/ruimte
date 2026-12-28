import { isIP } from 'node:net';
import { z } from 'zod';
import { ipv6Groups, isLocalAddress, translatedIpv4, tunneledIpv4 } from '../visuals/local-address.ts';

const METADATA_TIMEOUT_MS = 5_000;
const METADATA_ATTEMPT_TIMEOUT_MS = 1_000;
export const METADATA_MAX_BYTES = 64 * 1024;

/* What every failure to identify a client says, so the answer tells a caller nothing about this machine's network. */
export const CLIENT_NOT_IDENTIFIED = 'The client could not be identified';

export class ClientMetadataError extends Error {
    constructor() {
        super(CLIENT_NOT_IDENTIFIED);
    }
}

const MetadataSchema = z.object({
    client_id: z.string(),
    client_name: z.string().trim().min(1).max(200),
    redirect_uris: z.array(z.string().max(2048)).min(1).max(20)
});

export interface ClientMetadata {
    clientId: string;
    clientName: string;
    redirectUris: string[];
}

/* The host of a client's address, which consent verified, unlike the name its document gives. */
export function clientHost(clientId: string): string {
    try {
        return new URL(clientId).host;
    } catch {
        return clientId;
    }
}

/*
 * Whether an address leads somewhere only this machine or its network can go, or is one an IPv4 address hides in. A
 * metadata document is never fetched from one.
 */
export function isBlockedAddress(address: string): boolean {
    if (isLocalAddress(address)) {
        return true;
    }

    const plain = address.replace(/^\[|\]$/g, '');

    if (isIP(plain) === 4) {
        // The whole /16, wider than the reserved parts of it that `isLocalAddress` knows.
        return plain.startsWith('192.0.');
    }

    const groups = ipv6Groups(plain);

    // A mapped, NAT64, 6to4 or Teredo address leads wherever its IPv4 part does, so none is fetched.
    return groups === null || translatedIpv4(groups) !== null || tunneledIpv4(groups).length > 0;
}

/* What a get hands back: the status, the content type and the body in pieces, so the reader can stop at the size cap. */
interface MetadataResponse {
    status: number;
    contentType: string | null;
    body: AsyncIterable<Uint8Array>;
}

export interface MetadataPorts {
    resolve(hostname: string): Promise<string[]>;
    /*
     * Reads the document from exactly this address, and from no other: the connection is made to `address` while the name stays the
     * name of the TLS certificate and of the `Host` header. A second lookup here would let a name answer once with a public address
     * and once with a private one.
     */
    get(url: URL, address: string, signal: AbortSignal): Promise<MetadataResponse>;
}

async function boundedText(body: AsyncIterable<Uint8Array>): Promise<string> {
    const decoder = new TextDecoder();
    let text = '';
    let total = 0;

    for await (const chunk of body) {
        total += chunk.byteLength;

        if (total > METADATA_MAX_BYTES) {
            throw new ClientMetadataError();
        }

        text += decoder.decode(chunk, { stream: true });
    }

    return text + decoder.decode();
}

/*
 * Fetches the Client ID Metadata Document a client names itself with. The address must be an https URL on a public host: no
 * credentials in it, no IP literal in a private range, and no name that leads to one. Check every answer from one lookup before
 * connecting, so a retry cannot use an unchecked address. The document must name the same URL as its `client_id`.
 */
export async function fetchClientMetadata(clientId: string, ports: MetadataPorts): Promise<ClientMetadata> {
    try {
        return await read(clientId, ports);
    } catch {
        throw new ClientMetadataError();
    }
}

async function read(clientId: string, ports: MetadataPorts): Promise<ClientMetadata> {
    const url = new URL(clientId);

    if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.hash !== '' || url.pathname === '/') {
        throw new ClientMetadataError();
    }

    const hostname = url.hostname.replace(/^\[|\]$/g, '');
    const addresses = isIP(hostname) === 0 ? await ports.resolve(hostname) : [hostname];

    if (addresses.length === 0 || addresses.some(isBlockedAddress)) {
        throw new ClientMetadataError();
    }

    const response = await getFromCheckedAddresses(url, addresses, ports);

    if (response.status < 200 || response.status > 299 || !(response.contentType ?? '').includes('json')) {
        throw new ClientMetadataError();
    }

    const parsed = MetadataSchema.parse(JSON.parse(await boundedText(response.body)));

    if (parsed.client_id !== clientId) {
        throw new ClientMetadataError();
    }

    return { clientId, clientName: parsed.client_name, redirectUris: parsed.redirect_uris };
}

async function getFromCheckedAddresses(url: URL, addresses: string[], ports: MetadataPorts): Promise<MetadataResponse> {
    const deadline = AbortSignal.timeout(METADATA_TIMEOUT_MS);

    for (const [index, address] of addresses.entries()) {
        deadline.throwIfAborted();

        if (index === addresses.length - 1) {
            return ports.get(url, address, deadline);
        }

        // An unreachable address must leave time for the rest. After headers, the body gets the remaining overall budget.
        const attempt = new AbortController();
        const timer = setTimeout(() => attempt.abort(), METADATA_ATTEMPT_TIMEOUT_MS);

        try {
            return await ports.get(url, address, AbortSignal.any([deadline, attempt.signal]));
        } catch {
            continue;
        } finally {
            clearTimeout(timer);
        }
    }

    throw new ClientMetadataError();
}

/* A redirect the metadata document lists exactly; https, or http on loopback for a client that runs on the person's own machine. */
export function allowedRedirect(redirect: string, metadata: ClientMetadata): boolean {
    if (!metadata.redirectUris.includes(redirect)) {
        return false;
    }

    try {
        const url = new URL(redirect);

        return url.protocol === 'https:' || (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname));
    } catch {
        return false;
    }
}
