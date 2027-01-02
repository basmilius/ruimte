import { messageOf } from '@adecore/ui';
import { DirectSignalPayloadSchema, type DirectSignalPayload } from '@ruimte/contracts';
import type { IceServer, SignalAccess } from '@ruimte/pulsar';
import i18next from 'i18next';
import type { ClientKey } from '@/endpoint/client-key';

export type Signal = DirectSignalPayload['envelope']['signal'];

export interface SignalingEvents {
    /* Signals can go out from here; `iceServers` are what the broker hands out for this attempt (TURN credentials), and nothing on a route that ends at the machine itself. */
    ready(iceServers?: IceServer[]): void;
    signal(signal: Signal): void;
    /* The way the signals travel is gone, with a sentence for the machine's row. `absent` when the route knows the machine itself is away. */
    fail(reason: string, absent?: boolean): void;
}

export interface Signaling {
    send(signal: Signal): void;
    /* Ends this attempt's part in it; no event fires after. */
    close(): void;
}

/*
 * The way one attempt's offer and answer travel. A direct connection only needs them delivered and
 * knows nothing else about the route: a socket to the machine itself, or the broker.
 */
export interface SignalingOpener {
    (connectionId: string, events: SignalingEvents): Signaling;
    /* Makes the route ready for an attempt that may still need it, without signing in. Answers what lets go of it. */
    warm?(): () => void;
}

/* Closes a socket without its handlers firing, so a close this side chose is never reported as a loss. */
export function closeQuietly(socket: WebSocket): void {
    socket.onclose = null;
    socket.onmessage = null;
    socket.onopen = null;
    socket.close();
}

/*
 * An offer with a statement for a machine that does not know this client's key yet, asked per offer
 * since the machine spends each one. Null once `fail` was told why there is none.
 */
export function withAccess(
    signal: Signal,
    key: ClientKey | null,
    access: ((key: ClientKey) => Promise<SignalAccess>) | undefined,
    fail: (reason: string) => void
): Promise<Signal | null> {
    if (signal.kind !== 'offer' || !access || key === null) {
        return Promise.resolve(signal);
    }
    return access(key)
        .then((statement): Signal => ({ ...signal, access: statement }))
        .catch((e: unknown) => {
            fail(i18next.t('machines:broker.noVouch', { reason: messageOf(e) }));
            return null;
        });
}

/*
 * The signals over a socket to the machine: `direct.signal` one way and `direct.signaled` the other.
 * The address is the socket URL the transport resolved for this attempt, ticket and all.
 */
export function socketSignaling(url: string, createSocket: (url: string) => WebSocket = (address) => new WebSocket(address)): SignalingOpener {
    return (connectionId, events) => {
        let socket: WebSocket | null = null;
        let nextSignal = 1;
        let done = false;

        const detach = (): void => {
            if (socket) {
                closeQuietly(socket);
                socket = null;
            }
        };

        const fail = (reason: string): void => {
            if (done) {
                return;
            }
            done = true;
            detach();
            events.fail(reason);
        };

        const onFrame = (raw: string): void => {
            let frame: { id?: unknown; ok?: unknown; error?: { message?: string }; type?: unknown; event?: unknown; payload?: unknown };
            try {
                frame = JSON.parse(raw) as typeof frame;
            } catch {
                return;
            }
            if (typeof frame.id === 'string' && frame.id.startsWith('direct-') && frame.ok === false) {
                fail(i18next.t('machines:direct.refused', { reason: frame.error?.message ?? i18next.t('machines:direct.noReason') }));
                return;
            }
            if (frame.type !== 'event' || frame.event !== 'direct.signaled') {
                return;
            }
            const parsed = DirectSignalPayloadSchema.safeParse(frame.payload);
            if (parsed.success && parsed.data.envelope.connectionId === connectionId) {
                events.signal(parsed.data.envelope.signal);
            }
        };

        try {
            socket = createSocket(url);
        } catch (e) {
            fail(i18next.t('machines:direct.unreachableWith', { reason: messageOf(e) }));
            return { send: () => undefined, close: () => undefined };
        }
        socket.onopen = () => events.ready();
        socket.onmessage = (message) => onFrame(String(message.data));
        socket.onclose = () => fail(i18next.t('machines:direct.unreachable'));

        return {
            send: (signal) => {
                socket?.send(JSON.stringify({ id: `direct-${nextSignal++}`, type: 'direct.signal', payload: { envelope: { connectionId, signal } } }));
            },
            close: () => {
                done = true;
                detach();
            }
        };
    };
}
