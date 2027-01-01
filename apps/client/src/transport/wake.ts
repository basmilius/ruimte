import { LOCAL_ENDPOINT_ID } from '@/state/endpoints';
import type { ConnectionState } from '../transport-api/transport';
import type { RetryReason } from './pool';

export interface WakePool {
    ids(): string[];
    statusOf(endpointId: string): ConnectionState;
    reconnect(endpointId: string): void;
    retry(endpointId: string, reason: RetryReason): void;
}

export interface WakeOptions {
    page?: WakePage;
    /* Lets go of what was learned on the network before this one, ahead of the tries on the new one. */
    networkChanged(): void;
}

export interface WakePage {
    document: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>;
    window: Pick<Window, 'addEventListener' | 'removeEventListener'>;
}

/*
 * Tries the machines that are away as soon as there is a reason to, instead of when their pause ends, which may be
 * a minute from now: the person comes back to the window, or the network does. A computer that wakes is noticed by
 * the pause itself (`LinkTransport`), and a link that died quietly by its own liveness check.
 */
export function startWakeReconnect(pool: WakePool, { page = { document, window }, networkChanged }: WakeOptions): () => void {
    // The machine on this computer never waits long, so only a page that comes back into view tries it early.
    const retryAll = (reason: RetryReason): void => {
        for (const endpointId of pool.ids().filter((id) => id !== LOCAL_ENDPOINT_ID)) {
            pool.retry(endpointId, reason);
        }
    };

    const onVisible = (): void => {
        if (page.document.visibilityState !== 'visible') {
            return;
        }

        if (pool.ids().includes(LOCAL_ENDPOINT_ID) && pool.statusOf(LOCAL_ENDPOINT_ID).status === 'closed') {
            pool.reconnect(LOCAL_ENDPOINT_ID);
        }

        retryAll('person');
    };

    const onFocus = (): void => retryAll('person');
    const onOnline = (): void => {
        networkChanged();
        retryAll('network');
    };

    page.document.addEventListener('visibilitychange', onVisible);
    page.window.addEventListener('focus', onFocus);
    page.window.addEventListener('online', onOnline);

    return () => {
        page.document.removeEventListener('visibilitychange', onVisible);
        page.window.removeEventListener('focus', onFocus);
        page.window.removeEventListener('online', onOnline);
    };
}
