import { clipText, type DevServer } from '@ruimte/contracts';
import { bestEffort } from '../best-effort.ts';

type LoopbackHost = '127.0.0.1' | '::1';

/* As much of `fetch` as a probe uses, so a test can hand it an answer. */
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/* A local port answers at once or not at all, and the splash asks again a few seconds later. */
const PROBE_TIMEOUT_MS = 700;

/* Enough of an index page to hold its <title>; the rest of the body is dropped. */
const TITLE_BYTES = 16 * 1024;

const TITLE_PATTERN = /<title[^>]*>([\s\S]*?)<\/title>/i;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'" };

export function titleOfHtml(html: string): string | undefined {
    const match = TITLE_PATTERN.exec(html);
    if (match === null) {
        return undefined;
    }
    const text = match[1]
        .replace(/&(amp|lt|gt|quot|apos|#39);/g, (whole, name: string) => ENTITIES[name] ?? whole)
        .replace(/\s+/g, ' ')
        .trim();
    return text === '' ? undefined : clipText(text, 200);
}

async function readStart(response: Response): Promise<string> {
    const body = response.body;
    if (body === null) {
        return '';
    }
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let html = '';
    try {
        while (html.length < TITLE_BYTES && !TITLE_PATTERN.test(html)) {
            // A server that is still sending its page when the probe times out did answer, so what came so far counts.
            const read = await reader.read().catch(() => null);
            if (read === null || read.done) {
                break;
            }
            html += decoder.decode(read.value, { stream: true });
        }
    } finally {
        await bestEffort('reader.cancel', reader.cancel());
    }
    return html;
}

async function probePort(port: number, request: Fetch, host: LoopbackHost): Promise<DevServer | null> {
    try {
        // A literal address rather than localhost: a resolver that answers ::1 first would call a server
        // bound to IPv4 down. A redirect is an answer as well, and following one could leave the machine.
        const origin = host === '::1' ? `http://[::1]:${port}/` : `http://127.0.0.1:${port}/`;
        const response = await request(origin, { redirect: 'manual', signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
        if (!(response.headers.get('content-type') ?? '').includes('text/html')) {
            await bestEffort('response.body.cancel', response.body?.cancel());
            return { port };
        }
        const title = titleOfHtml(await readStart(response));
        return title === undefined ? { port } : { port, title };
    } catch {
        return null;
    }
}

async function probeLoopback(port: number, request: Fetch, host: LoopbackHost | undefined): Promise<DevServer | null> {
    if (host !== undefined) {
        return probePort(port, request, host);
    }

    const onIpv4 = await probePort(port, request, '127.0.0.1');

    if (onIpv4 !== null) {
        return onIpv4;
    }

    const onIpv6 = await probePort(port, request, '::1');

    return onIpv6 === null ? null : { ...onIpv6, host: '::1' };
}

/*
 * Which of the given ports have a web server on them, asked over HTTP rather than as a bare
 * connection: a page with a name is worth more on the splash than an open socket, and a port that
 * answers something other than HTTP is not one a browser node can open anyway. Without a host a port is
 * asked on both loopback addresses, since a server told to listen on `localhost` may be on `::1` alone.
 */
export async function probeDevServers(ports: readonly number[], request: Fetch = fetch, host?: LoopbackHost): Promise<DevServer[]> {
    const answers = await Promise.all(ports.map((port) => probeLoopback(port, request, host)));

    return answers.filter((server): server is DevServer => server !== null).sort((one, other) => one.port - other.port);
}
