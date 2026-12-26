// What the desktop app on this machine presents; a loopback address alone gets nothing.
export const LOCAL_SECRET = 'the-local-secret';

/* The access options of a route that knows the local secret and takes no ticket. */
export const OPTIONS = { localSecret: LOCAL_SECRET, tickets: { ticketAccess: async () => null } };

/* A request that carries the local secret unless `init` says otherwise, the way the desktop app's does. */
export function asLocal(init?: RequestInit): RequestInit {
    return {
        ...init,
        headers: { authorization: `Bearer ${LOCAL_SECRET}`, ...(init?.headers as Record<string, string>) }
    };
}
