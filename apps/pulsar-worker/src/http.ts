import { ADDRESS_BOOK_ERROR_STATUS, corsHeaders as corsHeadersFor, failureOf } from '@ruimte/pulsar';
import type { z } from 'zod';

// Every body the address book accepts is a few hundred bytes; this only keeps a large one from being parsed.
const MAX_BODY_BYTES = 16 * 1024;

export { allowedOrigin, json } from '@ruimte/pulsar';

export const failure = failureOf(ADDRESS_BOOK_ERROR_STATUS);

export const corsHeaders = corsHeadersFor('GET, POST, DELETE');

/* A session token that is missing, expired or revoked. */
export function signInAgain(): Response {
    return failure('unauthorized', 'Sign in again');
}

export function noContent(): Response {
    return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
}

export function clientIp(request: Request): string {
    return request.headers.get('cf-connecting-ip') ?? 'unknown';
}

function opaqueTag(tag: string): string | null {
    const candidate = tag.startsWith('W/') ? tag.slice(2) : tag;

    return candidate.length >= 2 && candidate.startsWith('"') && candidate.endsWith('"') ? candidate : null;
}

function splitEntityTags(header: string): string[] {
    const tags: string[] = [];
    let start = 0;
    let quoted = false;

    for (let i = 0; i < header.length; i++) {
        const char = header[i];

        if (char === '"') {
            quoted = !quoted;
        } else if (char === ',' && !quoted) {
            tags.push(header.slice(start, i).trim());
            start = i + 1;
        }
    }

    tags.push(header.slice(start).trim());

    return tags;
}

/* Weak comparison per RFC 9110 §8.8.3.2 & §13.1.2: `*` or any listed entity-tag with the same opaque-tag. */
export function etagMatches(ifNoneMatch: string | null, etag: string): boolean {
    if (ifNoneMatch === null) {
        return false;
    }

    const trimmed = ifNoneMatch.trim();

    if (trimmed === '*') {
        return true;
    }

    const target = opaqueTag(etag);

    if (target === null) {
        return false;
    }

    for (const raw of splitEntityTags(trimmed)) {
        const candidate = opaqueTag(raw);

        if (candidate !== null && candidate === target) {
            return true;
        }
    }

    return false;
}

/* Weak content ETag from the first 128 bits of SHA-256 of the serialized JSON payload. */
export async function entityTagOf(payload: string): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload));
    const hex = Array.from(new Uint8Array(digest, 0, 16), (byte) => byte.toString(16).padStart(2, '0')).join('');

    return `W/"${hex}"`;
}

/*
 * A cacheable JSON response with a weak content ETag; answers 304 with an empty body when
 * `If-None-Match` matches so repeat polls pay headers alone.
 */
export async function cachedJson(request: Request, body: unknown, cacheControl: string): Promise<Response> {
    const payload = JSON.stringify(body);
    const etag = await entityTagOf(payload);
    const headers: Record<string, string> = { 'cache-control': cacheControl, etag };

    if (etagMatches(request.headers.get('if-none-match'), etag)) {
        return new Response(null, { status: 304, headers });
    }

    return new Response(payload, {
        status: 200,
        headers: { 'content-type': 'application/json; charset=utf-8', ...headers }
    });
}

export async function readBody<T>(request: Request, schema: z.ZodType<T>, maxBytes = MAX_BODY_BYTES): Promise<{ value: T } | { response: Response }> {
    const text = await request.text();
    if (text.length > maxBytes) {
        return { response: failure('bad-request', 'The body is too large') };
    }
    let raw: unknown;
    try {
        raw = JSON.parse(text);
    } catch {
        return { response: failure('bad-request', 'The body is not JSON') };
    }
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
        const issue = parsed.error.issues[0];
        return { response: failure('bad-request', issue ? `${issue.path.join('.') || 'body'}: ${issue.message}` : 'The body does not match') };
    }
    return { value: parsed.data };
}
