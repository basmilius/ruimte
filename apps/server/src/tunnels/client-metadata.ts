import { z } from 'zod';
import { boundedBytes, getPublic, type PublicWeb } from '../web/public-get.ts';

const METADATA_TIMEOUT_MS = 5_000;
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
 * Fetches the Client ID Metadata Document a client names itself with. The address must be an https URL on a public host: no
 * credentials in it, no IP literal in a private range, and no name that leads to one. Check every answer from one lookup before
 * connecting, so a retry cannot use an unchecked address. The document must name the same URL as its `client_id`.
 */
export async function fetchClientMetadata(clientId: string, web: PublicWeb): Promise<ClientMetadata> {
    try {
        return await read(clientId, web);
    } catch {
        throw new ClientMetadataError();
    }
}

async function read(clientId: string, web: PublicWeb): Promise<ClientMetadata> {
    const url = new URL(clientId);

    if (url.hash !== '' || url.pathname === '/') {
        throw new ClientMetadataError();
    }

    const response = await getPublic(web, url, AbortSignal.timeout(METADATA_TIMEOUT_MS), { accept: 'application/json' });

    if (response.status < 200 || response.status > 299 || !(response.contentType ?? '').includes('json')) {
        throw new ClientMetadataError();
    }

    const parsed = MetadataSchema.parse(JSON.parse(new TextDecoder().decode(await boundedBytes(response.body, METADATA_MAX_BYTES))));

    if (parsed.client_id !== clientId) {
        throw new ClientMetadataError();
    }

    return { clientId, clientName: parsed.client_name, redirectUris: parsed.redirect_uris };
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
