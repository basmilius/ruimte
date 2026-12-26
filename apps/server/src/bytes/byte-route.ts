import { decideAccess, type AccessOptions } from '../auth/access.ts';

// Every URL that serves bytes carries the version of what is behind it, so it never changes; a year is forever enough.
const CACHE_CONTROL = 'private, max-age=31536000, immutable';

// An SVG painted in an `<img>` runs nothing, but the URL can also be opened directly. This makes
// that page inert as well: no script, no network, no subresource, only the styles it carries.
const SVG_CSP = "default-src 'none'; style-src 'unsafe-inline'";

interface ByteRange {
    start: number;
    end: number;
}

// One range, the form a media element sends when it seeks. A request for several at once is answered
// with the whole file, which is always allowed and simpler than a multipart body nothing here needs.
const RANGE = /^bytes=(\d*)-(\d*)$/;

/*
 * What of the file the `Range` header asks for. Null when there is nothing to honor and the whole
 * file is the answer, `unsatisfiable` when it names bytes the file does not have, which is a 416.
 */
export function parseByteRange(header: string | null, size: number): ByteRange | 'unsatisfiable' | null {
    const match = header === null ? null : RANGE.exec(header.trim());
    if (!match) {
        return null;
    }
    const [, from, to] = match;
    if (from === '') {
        // `bytes=-N` counts back from the end, which is how a player reads a trailing index.
        const length = Number(to);
        if (to === '' || length === 0 || size === 0) {
            return 'unsatisfiable';
        }
        return { start: Math.max(0, size - length), end: size - 1 };
    }
    const start = Number(from);
    const end = to === '' ? size - 1 : Math.min(Number(to), size - 1);
    if (start >= size || start > end) {
        return 'unsatisfiable';
    }
    return { start, end };
}

/*
 * What every route that serves bytes asks before it looks anything up: the method it answers and the
 * access rules the socket itself is behind. A response here is the answer; null means carry on.
 */
export async function guardBytesRequest(request: Request, remoteAddress: string, options: AccessOptions): Promise<Response | null> {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
        return new Response('Method not allowed', { status: 405 });
    }
    const decision = await decideAccess(request, remoteAddress, options, 'bytes');
    return decision.ok ? null : new Response(decision.reason, { status: decision.status });
}

/* The id a segment of a path spells; null for a malformed escape, which a route answers like any id it does not know. */
export function decodedSegment(segment: string): string | null {
    try {
        return decodeURIComponent(segment);
    } catch {
        return null;
    }
}

interface ServedFile {
    mime: string;
    size: number;
    /* The whole of it; a range is cut from this. */
    body: Blob;
}

interface ServedFileOptions {
    /* The name a client saves it under; without one it is only ever shown. */
    name?: string;
    /* Whether a browser may paint it itself, rather than hand it over as a download. */
    inline: boolean;
    /* Leave this out for a route that serves no ranges; it is what says the route does. */
    range?: ByteRange | 'unsatisfiable' | null;
}

/* The text without tabs, line breaks and the rest of the C0 controls, which a file name or a header has no use for. */
export function withoutControlCharacters(text: string): string {
    return Array.from(text)
        .filter((char) => char.codePointAt(0)! > 0x1f && char !== '\u007f')
        .join('');
}

/* The text with half of a character, such as an emoji cut in two, replaced: `encodeURIComponent` throws on one. */
export function withoutLoneSurrogates(text: string): string {
    return text.replaceAll(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '\ufffd');
}

/* A header value is Latin-1 at most, so a name beyond ASCII also goes out in the form RFC 6266 has for it, with a plain stand-in for older clients. */
function dispositionName(name: string): string {
    const clean = withoutLoneSurrogates(withoutControlCharacters(name));
    const plain = Array.from(clean.replaceAll(/["\\]/g, ''), (char) => (char >= ' ' && char <= '~' ? char : '_')).join('');
    if (plain === clean.replaceAll(/["\\]/g, '')) {
        return `; filename="${plain}"`;
    }
    const encoded = encodeURIComponent(clean).replaceAll(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
    return `; filename="${plain}"; filename*=UTF-8''${encoded}`;
}

/*
 * The bytes with the headers every one of these routes answers with, `nosniff` among them: a file a
 * person uploaded is never a browser's to guess the type of.
 */
export function bytesResponse(file: ServedFile, options: ServedFileOptions): Response {
    const named = options.name === undefined ? '' : dispositionName(options.name);
    const headers: Record<string, string> = {
        'content-type': file.mime,
        'content-disposition': `${options.inline ? 'inline' : 'attachment'}${named}`,
        'cache-control': CACHE_CONTROL,
        // An <img> sends no Origin, but a decoder fetching the same URL needs a CORS response.
        vary: 'origin',
        'x-content-type-options': 'nosniff'
    };
    if (file.mime === 'image/svg+xml') {
        headers['content-security-policy'] = SVG_CSP;
    }
    if (options.range !== undefined) {
        headers['accept-ranges'] = 'bytes';
    }
    if (options.range === undefined || options.range === null) {
        return new Response(file.body, { headers });
    }
    if (options.range === 'unsatisfiable') {
        return new Response('Range not satisfiable', { status: 416, headers: { 'accept-ranges': 'bytes', 'content-range': `bytes */${file.size}` } });
    }
    const { start, end } = options.range;
    return new Response(file.body.slice(start, end + 1), {
        status: 206,
        headers: { ...headers, 'content-range': `bytes ${start}-${end}/${file.size}`, 'content-length': `${end - start + 1}` }
    });
}
