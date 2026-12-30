import type { ConnectionState } from '@/transport';

/* Whether a machine may still answer the first try at it, so nothing says yet that it is away. */
export function onFirstTry(link: Pick<ConnectionState, 'status' | 'attempts' | 'failure'> | undefined): boolean {
    return link === undefined || (link.status !== 'open' && link.attempts === 0 && typeof link.failure !== 'string');
}
