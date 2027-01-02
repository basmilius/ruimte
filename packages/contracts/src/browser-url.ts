/* A host, with a port or without one. `name:3000` reads as a scheme too, and nobody types an address that way to mean one. */
const BARE_HOST = /^(\[[0-9a-f:.]+\]|[^\s:/?#@[\]]+)(:\d{1,5})?(?=[/?#]|$)/i;

/* Whether a host is on this computer or its network, where a server rarely has a certificate. */
function isNearbyHost(host: string, port: string | undefined): boolean {
    const name = host.toLowerCase().replace(/\.$/, '');

    return (
        name === 'localhost' ||
        name.startsWith('[') ||
        /\.(localhost|local)$/.test(name) ||
        /^\d+\.\d+\.\d+\.\d+$/.test(name) ||
        (port !== undefined && !name.includes('.'))
    );
}

/*
 * Adds a scheme when the person typed a bare host: `http` for localhost, an IP address (IPv6 in
 * brackets), a `.local` name and a name without a dot that has a port, `https` otherwise. A scheme that is there stays.
 */
export function normalizeUrl(input: string): string {
    const trimmed = input.trim();
    if (trimmed === '') {
        return 'about:blank';
    }

    const bare = BARE_HOST.exec(trimmed);

    if (bare !== null) {
        return `${isNearbyHost(bare[1]!, bare[2]) ? 'http' : 'https'}://${trimmed}`;
    }

    if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
        return trimmed;
    }
    return `https://${trimmed}`;
}

/*
 * Why an address is no page an agent may open: it does not parse, or it is not HTTP or HTTPS. The blank page
 * is fine. A person's address bar is not held to this; the shell's guards decide what a guest may load.
 */
export function agentAddressProblem(url: string): 'invalid' | 'scheme' | null {
    if (url === 'about:blank') {
        return null;
    }
    let protocol: string;
    try {
        protocol = new URL(url).protocol;
    } catch {
        return 'invalid';
    }
    return protocol === 'http:' || protocol === 'https:' ? null : 'scheme';
}
