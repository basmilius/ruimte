import { createSocket } from 'node:dgram';
import { networkInterfaces, type NetworkInterfaceInfo } from 'node:os';

// In the documentation range (RFC 3849), so it is outside every local network and belongs to nobody.
const FAR_ADDRESS = '2001:db8::1';

// Any host in a network does, since the system picks by network; this one is unlikely to exist.
const NEAR_HOST = '1234:5678:9abc:def1';

// A connect that sends nothing answers within a millisecond, and the answer to a client waits on it.
const LOOKUP_TIMEOUT_MS = 100;
const DISCARD_PORT = 9;

/* The address of this machine a packet to `destination` leaves from; null when the system does not say. */
export type SourceAddressLookup = (destination: string) => Promise<string | null>;

function networkOf(address: string): string {
    const [head = '', tail = ''] = address.split('::');
    const before = head.split(':').filter(Boolean);
    const after = tail.split(':').filter(Boolean);
    const zeros = Array<string>(Math.max(0, 8 - before.length - after.length)).fill('0');

    return [...before, ...zeros, ...after].slice(0, 4).join(':');
}

/*
 * The IPv6 addresses to offer as routes, or null to offer all of them. werift binds every ICE socket to
 * `::`, so whatever address a route names, its packets leave from the one the system picks for the
 * destination, and a client drops an answer from an address it did not ask. In the network that
 * leads outside, only the source for a far client and the source for one in that network can work.
 */
export async function ipv6Routes(
    sourceAddressFor: SourceAddressLookup,
    interfaces: NodeJS.Dict<NetworkInterfaceInfo[]> = networkInterfaces()
): Promise<string[] | null> {
    const addresses = Object.values(interfaces)
        .flatMap((entries) => entries ?? [])
        // Link-local addresses are left out the way werift leaves them out of its own list.
        .filter((entry) => entry.family === 'IPv6' && !entry.internal && !entry.address.startsWith('fe80::'))
        .map((entry) => entry.address);

    if (addresses.length <= 2) {
        return null;
    }

    try {
        const far = await sourceAddressFor(FAR_ADDRESS);

        if (far === null || !addresses.includes(far)) {
            return null;
        }

        const network = networkOf(far);
        const near = await sourceAddressFor(`${network}:${NEAR_HOST}`);

        if (near === null || !addresses.includes(near)) {
            return null;
        }

        return addresses.filter((address) => networkOf(address) !== network || address === far || address === near);
    } catch {
        // Offering too many routes costs time, offering none that works costs the connection.
        return null;
    }
}

/* Asks the system by connecting a UDP socket, which picks the source address and sends no packet. */
export function readSourceAddress(destination: string): Promise<string | null> {
    return new Promise((resolve) => {
        const socket = createSocket('udp6');
        let settled = false;

        const settle = (address: string | null) => {
            if (settled) {
                return;
            }

            settled = true;
            clearTimeout(timer);
            socket.close();
            resolve(address);
        };

        const timer = setTimeout(() => settle(null), LOOKUP_TIMEOUT_MS);
        socket.on('error', () => settle(null));
        socket.connect(DISCARD_PORT, destination, () => settle(socket.address().address));
    });
}
