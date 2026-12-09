import { promisify } from 'node:util';
import { brotliCompress, brotliCompressSync, constants, deflate, deflateSync, gzip } from 'node:zlib';

export type ContentEncoding = 'br' | 'gzip' | 'deflate';

// Below this size the framing and header overhead rarely pays off.
const MIN_COMPRESS_BYTES = 512;

// Brotli quality 4 stays near gzip speed while cutting JSON and SVG well below gzip.
const BROTLI_QUALITY = 4;

// Small responses finish in tens of microseconds synchronously; larger files move off the event loop.
const ASYNC_THRESHOLD_BYTES = 64 * 1024;

// Server preference on equal q-value.
const SUPPORTED_ENCODINGS: readonly ContentEncoding[] = ['br', 'gzip', 'deflate'];
const QVALUE = /^(?:0(?:\.\d+)?|1(?:\.0+)?)$/;

const brotliCompressAsync = promisify(brotliCompress);
const gzipAsync = promisify(gzip);
const deflateAsync = promisify(deflate);

function parseWeight(params: readonly string[]): number | null {
    for (const param of params) {
        const eq = param.indexOf('=');

        if (eq === -1) {
            continue;
        }

        if (param.slice(0, eq).trim().toLowerCase() !== 'q') {
            continue;
        }

        const raw = param.slice(eq + 1).trim();

        return QVALUE.test(raw) ? Number(raw) : null;
    }

    return 1;
}

/*
 * Picks the best supported content coding for an `Accept-Encoding` header per RFC 9110 §12.5.3.
 * Returns null when the client refuses compression or prefers `identity`.
 */
export function negotiateEncoding(acceptEncoding: string | null): ContentEncoding | null {
    if (acceptEncoding === null || acceptEncoding.trim() === '') {
        return null;
    }

    const weights = new Map<string, number>();

    for (const part of acceptEncoding.split(',')) {
        const segments = part.split(';');
        const coding = segments[0]?.trim().toLowerCase() ?? '';

        if (coding === '') {
            continue;
        }

        const weight = parseWeight(segments.slice(1));

        if (weight === null) {
            continue;
        }

        const normalized = coding === 'x-gzip' ? 'gzip' : coding;
        const previous = weights.get(normalized);

        if (previous === undefined || weight > previous) {
            weights.set(normalized, weight);
        }
    }

    const wildcard = weights.get('*');
    const identityWeight = weights.get('identity');
    let best: ContentEncoding | null = null;
    let bestWeight = 0;

    for (const coding of SUPPORTED_ENCODINGS) {
        const weight = weights.get(coding) ?? wildcard ?? 0;

        if (weight > bestWeight) {
            best = coding;
            bestWeight = weight;
        }
    }

    if (best === null || (identityWeight !== undefined && identityWeight > bestWeight)) {
        return null;
    }

    return best;
}

/* Text, JSON, JavaScript, XML and structured +json/+xml types, excluding live SSE streams. */
export function isCompressibleContentType(contentType: string | null): boolean {
    if (contentType === null) {
        return false;
    }

    const mime = contentType.split(';', 1)[0]?.trim().toLowerCase() ?? '';

    if (mime === '' || mime === 'text/event-stream') {
        return false;
    }

    return (
        mime.startsWith('text/') ||
        mime === 'application/json' ||
        mime === 'application/javascript' ||
        mime === 'application/xml' ||
        mime === 'image/svg+xml' ||
        mime.endsWith('+json') ||
        mime.endsWith('+xml')
    );
}

function appendVary(headers: Headers, token: string): void {
    const existing = headers.get('vary');

    if (existing === null || existing.trim() === '') {
        headers.set('vary', token);

        return;
    }

    const tokens = existing
        .split(',')
        .map((entry) => entry.trim().toLowerCase())
        .filter((entry) => entry !== '');

    if (tokens.includes('*') || tokens.includes(token.toLowerCase())) {
        return;
    }

    headers.set('vary', `${existing}, ${token}`);
}

async function encodeBytes(raw: Uint8Array<ArrayBuffer>, encoding: ContentEncoding): Promise<Uint8Array<ArrayBuffer>> {
    if (encoding === 'br') {
        const options = { params: { [constants.BROTLI_PARAM_QUALITY]: BROTLI_QUALITY, [constants.BROTLI_PARAM_SIZE_HINT]: raw.byteLength } };
        const out = raw.byteLength > ASYNC_THRESHOLD_BYTES ? await brotliCompressAsync(raw, options) : brotliCompressSync(raw, options);

        return new Uint8Array(out.buffer as ArrayBuffer, out.byteOffset, out.byteLength);
    }

    if (encoding === 'gzip') {
        if (raw.byteLength > ASYNC_THRESHOLD_BYTES) {
            const out = await gzipAsync(raw);

            return new Uint8Array(out.buffer as ArrayBuffer, out.byteOffset, out.byteLength);
        }

        return Bun.gzipSync(raw);
    }

    const out = raw.byteLength > ASYNC_THRESHOLD_BYTES ? await deflateAsync(raw) : deflateSync(raw);

    return new Uint8Array(out.buffer as ArrayBuffer, out.byteOffset, out.byteLength);
}

/*
 * Compresses an HTTP 200 GET/POST response when the client negotiates a supported encoding, the
 * MIME type is compressible, and the encoded body is strictly smaller than the original.
 */
export async function compressResponse(request: Request, response: Response): Promise<Response> {
    if ((request.method !== 'GET' && request.method !== 'POST') || response.status !== 200 || response.body === null) {
        return response;
    }

    if (response.headers.has('content-encoding') || /\bno-transform\b/i.test(response.headers.get('cache-control') ?? '')) {
        return response;
    }

    if (!isCompressibleContentType(response.headers.get('content-type'))) {
        return response;
    }

    const encoding = negotiateEncoding(request.headers.get('accept-encoding'));

    if (encoding === null) {
        return response;
    }

    const declaredLength = response.headers.get('content-length');

    if (declaredLength !== null) {
        const size = Number(declaredLength);

        if (Number.isFinite(size) && size < MIN_COMPRESS_BYTES) {
            return response;
        }
    }

    const raw = new Uint8Array(await response.arrayBuffer());

    if (raw.byteLength < MIN_COMPRESS_BYTES) {
        return new Response(raw, { status: response.status, statusText: response.statusText, headers: response.headers });
    }

    const compressed = await encodeBytes(raw, encoding);

    if (compressed.byteLength >= raw.byteLength) {
        return new Response(raw, { status: response.status, statusText: response.statusText, headers: response.headers });
    }

    const headers = new Headers(response.headers);
    headers.set('content-encoding', encoding);
    headers.set('content-length', String(compressed.byteLength));
    appendVary(headers, 'accept-encoding');

    const etag = headers.get('etag');

    if (etag !== null && !etag.startsWith('W/')) {
        headers.set('etag', `W/${etag}`);
    }

    return new Response(compressed, { status: response.status, statusText: response.statusText, headers });
}
