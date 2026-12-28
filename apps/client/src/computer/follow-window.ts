import type { ComputerFrame, ComputerView, LiveStreamFrame } from '@ruimte/contracts';
import { fireAndForget, isConnectionError, orNull, TransportError, type Transport } from '@/transport-api/transport';
import { wait } from '@/transport/live-stream';

/* At most five pictures a second, which shows typing as it happens. */
const PACE_MS = 200;
/* How soon to ask again while there is nothing to see. */
const QUIET_MS = 1_000;

/* Plays the frames of a watch. */
export interface VideoPlayer {
    push(frame: LiveStreamFrame): void;
    close(): void;
}

interface FollowOptions {
    transport: Pick<Transport, 'request' | 'on' | 'onLiveFrame' | 'subscribeStatus'>;
    nodeId: string;
    width: number;
    signal: AbortSignal;
    /* A player for the video, told what to call when it cannot go on; null while this page or the machine has no video. */
    player: ((failed: () => void) => VideoPlayer) | null;
    onFrame(frame: ComputerFrame): void;
    /* The pictures take over from the video. */
    onPictures(): void;
}

function hidden(): boolean {
    return document.visibilityState === 'hidden';
}

function frameOfView({ locked, picture }: ComputerView): ComputerFrame {
    return { locked, picture: picture === null ? null : { ...picture, image: null, stamp: '' } };
}

/*
 * One watch, until nobody looks or it ends. `over` says why: the watch ended and may be asked for
 * again, no agent is at work there now, or video does not work here at all.
 */
async function watchVideo(options: FollowOptions, player: NonNullable<FollowOptions['player']>): Promise<'ended' | 'idle' | 'unavailable'> {
    const { transport, nodeId, width, signal } = options;
    const watchId = crypto.randomUUID();
    const over = Promise.withResolvers<'ended' | 'unavailable'>();
    const video = player(() => over.resolve('unavailable'));

    const end = (): void => over.resolve('ended');

    const onVisibility = (): void => {
        if (hidden()) {
            end();
        }
    };

    const stops = [
        transport.onLiveFrame!('computer.video', ({ watchId: id, sequence, width: across, height, format, keyFrame }, data) => {
            if (id === watchId) {
                video.push({ sequence, width: across, height, format, keyFrame, data });
            }
        }),
        transport.on('computer.view', (view) => {
            if (view.watchId !== watchId) {
                return;
            }

            if (view.ended === true) {
                end();
            } else {
                options.onFrame(frameOfView(view));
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
        await transport.request('computer.watch', { watchId, nodeId, width });

        return await over.promise;
    } catch (error) {
        if (isConnectionError(error)) {
            return 'ended';
        }

        return error instanceof TransportError && error.code === 'computer-not-at-work' ? 'idle' : 'unavailable';
    } finally {
        stops.forEach((stop) => stop());
        document.removeEventListener('visibilitychange', onVisibility);
        signal.removeEventListener('abort', end);
        video.close();
        void fireAndForget('computer.unwatch', transport.request('computer.unwatch', { watchId }));
    }
}

/*
 * Follows the window the agent of a node works in until the signal aborts: as live video where both
 * ends can, else as pictures. Each picture is asked for after the last one came, so a slow connection
 * gets fewer and never a queue of them.
 */
export async function followWindow(options: FollowOptions): Promise<void> {
    const { transport, nodeId, width, signal, onFrame, onPictures } = options;
    let player = options.player;
    let since: string | undefined;

    while (!signal.aborted) {
        const asked = performance.now();

        if (hidden()) {
            await wait(QUIET_MS, signal);
            continue;
        }

        if (player !== null) {
            const over = await watchVideo(options, player);

            if (over === 'ended') {
                await wait(QUIET_MS, signal);
                continue;
            }

            if (over === 'unavailable') {
                player = null;
                onPictures();
            }
        }

        if (signal.aborted) {
            return;
        }

        const answer = await orNull('computer.frame', transport.request('computer.frame', { nodeId, width, ...(since === undefined ? {} : { since }) }));

        if (signal.aborted) {
            return;
        }

        since = answer?.picture?.stamp;

        if (answer !== null) {
            onFrame(answer);
        }

        await wait(since === undefined || player !== null ? QUIET_MS : Math.max(0, PACE_MS - (performance.now() - asked)), signal);
    }
}
