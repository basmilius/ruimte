import { AuthTicketResultSchema } from '@ruimte/contracts';
import type { HostConnection } from '@ruimte/desktop-bridge';
import { desktop } from '@/desktop/bridge';
import { hasQuietHost } from '@/state/local-machine';
import { orNull, type Transport } from '../transport-api/transport';
import { LinkTransport } from './link-transport';
import { socketLink } from './websocket-transport';

/*
 * The link to the quiet machine of an app in machine mode `none`. It is no row of `useEndpoints` and in no pool, so
 * nothing that lists, picks or opens a machine ever sees it: only the extensions' `server/` and their machine sources
 * talk to it. It opens once the host runs, and never starts one by itself; `startHostLink` does, for a person's install.
 */
let link: LinkTransport | null = null;
// As long as the link of a machine on loopback gets for its protocol check, which a host that just started may need.
const OPEN_TIMEOUT_MS = 20_000;
const followers = new Set<(transport: Transport) => void>();

/* Trades the host's local secret for a ticket on every attempt, as the row of a machine of mode `local` does. */
async function addressOf(connection: HostConnection): Promise<string> {
    const response = await fetch(`${connection.url}/auth/local-ticket`, { method: 'POST', headers: { authorization: `Bearer ${connection.secret}` } });
    const ticket = AuthTicketResultSchema.parse(await response.json());

    return `${connection.url.replace(/^http/, 'ws')}/ws?token=${encodeURIComponent(ticket.ticket)}`;
}

function linked(): Transport {
    if (link !== null) {
        return link;
    }

    const opened = new LinkTransport(async () => {
        // A host that ended is not started again by a reconnect: the next attempt waits for one that runs.
        const connection = await desktop()?.host?.connection();

        if (connection == null) {
            throw new Error('The machine for extensions on this computer does not run');
        }

        return addressOf(connection);
    }, socketLink);

    link = opened;

    for (const follow of followers) {
        follow(opened);
    }

    return opened;
}

/* The link once open while the host runs, and null while it does not or the app has none. */
export async function hostLink(): Promise<Transport | null> {
    if (!hasQuietHost()) {
        return null;
    }

    if ((await orNull('desktop', desktop()?.host?.connection() ?? Promise.resolve(null))) === null) {
        return null;
    }

    return untilOpen(linked());
}

/* Resolves once the link is open, which is when it knows what the host answers; rejects when it does not open in time. */
function untilOpen(transport: Transport): Promise<Transport> {
    if (transport.status === 'open') {
        return Promise.resolve(transport);
    }

    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            stop();
            reject(new Error('The machine for extensions on this computer did not answer'));
        }, OPEN_TIMEOUT_MS);
        const stop = transport.subscribeStatus((status) => {
            if (status === 'open') {
                clearTimeout(timer);
                stop();
                resolve(transport);
            }
        });
    });
}

/* Starts the host when it does not run, for what a person asked of it, and answers its link once it is open. */
export async function startHostLink(): Promise<Transport> {
    const bridge = hasQuietHost() ? desktop()?.host : undefined;

    if (bridge === undefined) {
        throw new Error('This app has no machine for extensions on this computer');
    }

    await bridge.start();

    return untilOpen(linked());
}

/* Told of the link once it opens, and at once when it is open already. */
export function watchHostLink(follow: (transport: Transport) => void): () => void {
    followers.add(follow);

    if (link !== null) {
        follow(link);
    }

    return () => followers.delete(follow);
}

/* The link if this window opened one, without asking the shell. */
export function peekHostLink(): Transport | null {
    return link;
}
