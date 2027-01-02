import type { LiveStreamFrame } from '@ruimte/contracts';
import { fireAndForget, isConnectionError, TransportError, type Transport } from '@/transport-api/transport';
import { wait } from '@/transport/live-stream';

/* How soon to ask again for a page that had no picture, or that nobody could see. */
const QUIET_MS = 1_000;

interface FollowOptions {
    transport: Pick<Transport, 'request' | 'onLiveFrame' | 'subscribeStatus'>;
    sessionId: string;
    page: string;
    width: number;
    signal: AbortSignal;
    onFrame(frame: LiveStreamFrame): void;
}

function hidden(): boolean {
    return document.visibilityState === 'hidden';
}

/* One watch, until nobody looks or the link goes. False when this machine shows no pages at all. */
async function watchPage({ transport, sessionId, page, width, signal, onFrame }: FollowOptions): Promise<boolean> {
    const watchId = crypto.randomUUID();
    const over = Promise.withResolvers<boolean>();
    const end = (): void => over.resolve(true);

    const onVisibility = (): void => {
        if (hidden()) {
            end();
        }
    };

    const stops = [
        transport.onLiveFrame!('browserRun.frame', ({ watchId: id, sequence, width: across, height }, data) => {
            if (id === watchId) {
                onFrame({ sequence, width: across, height, format: 'jpeg', keyFrame: true, data });
            }
        }),
        // The machine drops the watches of a link that closed.
        transport.subscribeStatus((status) => {
            if (status !== 'open') {
                end();
            }
        })
    ];
    document.addEventListener('visibilitychange', onVisibility);
    signal.addEventListener('abort', end, { once: true });

    try {
        await transport.request('browserRun.watch', { watchId, sessionId, page, width });

        return await over.promise;
    } catch (error) {
        // A page that is still starting, or whose browser went, may have a picture later.
        return isConnectionError(error) || (error instanceof TransportError && error.code === 'page-not-live');
    } finally {
        stops.forEach((stop) => stop());
        document.removeEventListener('visibilitychange', onVisibility);
        signal.removeEventListener('abort', end);
        void fireAndForget('browserRun.unwatch', transport.request('browserRun.unwatch', { watchId }));
    }
}

/* Follows one page of an agent's browser until the signal aborts, and asks for no picture while the window is hidden. */
export async function followPage(options: FollowOptions): Promise<void> {
    const { transport, signal } = options;

    while (!signal.aborted && transport.onLiveFrame !== undefined) {
        if (!hidden() && !(await watchPage(options))) {
            return;
        }

        if (!signal.aborted) {
            await wait(QUIET_MS, signal);
        }
    }
}
