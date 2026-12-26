/* Names that never belong to a public site: this computer, mDNS, and the ending reserved for testing. */
const LOCAL_ENDINGS = ['localhost', 'local', 'test'];

function isLocalIpv4(host: string): boolean {
    const octets = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(host);

    if (octets === null) {
        return false;
    }

    const first = Number(octets[1]);
    const second = Number(octets[2]);

    return (
        host === '0.0.0.0' ||
        first === 127 ||
        first === 10 ||
        (first === 172 && second >= 16 && second <= 31) ||
        (first === 192 && second === 168) ||
        (first === 169 && second === 254)
    );
}

/* Loopback, unique-local `fc00::/7`, link-local `fe80::/10`, and `::`, which reaches this computer as `0.0.0.0` does. */
function isLocalIpv6(host: string): boolean {
    return host === '::1' || host === '::' || /^f[cd][0-9a-f]{2}:/.test(host) || /^fe[89ab][0-9a-f]:/.test(host);
}

/*
 * Whether an address names this computer or its local network by itself, without a lookup. A public name
 * that resolves to a private address does not count, and neither does one that only looks like an address,
 * such as `127.example.com`. A name that ends in a dot is refused: the dot sends it to public DNS, where
 * `com.` is a name as well.
 */
export function isLocalNetworkUrl(value: string): boolean {
    const hostname = URL.parse(value)?.hostname.toLowerCase() ?? '';

    if (hostname.startsWith('[')) {
        return isLocalIpv6(hostname.slice(1, -1));
    }

    // A name without a dot is one only the local network knows.
    return hostname !== '' && (!hostname.includes('.') || isLocalIpv4(hostname) || LOCAL_ENDINGS.some((ending) => hostname.endsWith(`.${ending}`)));
}
