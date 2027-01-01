import type { ReadEventMap, EventType, ReadRequestMap } from '@ruimte/contracts';
import { pool } from '@/transport';
import { readOnEveryOpen, type Transport, fireAndForget } from '../transport-api/transport';
import { machineAnswers } from './features';
import type { BareRequest } from './machine-watch';

export interface LinkWatch {
    /*
     * Asks the machine what this watch cannot be told. It runs on an open link and again after every
     * reconnect, never on a closed one, since what changed while the socket was down was pushed to nobody.
     */
    onOpen?: () => void;
    /* Everything this watch listens to for as long as the link is in the pool, as the calls that end it. */
    subscriptions: (() => void)[];
}

/* What a watch asks of the pool, so a test can hand it links without opening a socket. */
export interface WatchablePool {
    ids(): string[];
    peek(endpointId: string): Transport | null;
    subscribe(handler: () => void): () => void;
}

/*
 * One watch over every link the pool holds, opened as a link turns up and ended as it goes. Nothing
 * here opens a link. A watch follows the sockets a hold already brought up.
 */
export function watchPool(attach: (link: Transport, endpointId: string) => LinkWatch, source: WatchablePool = pool): () => void {
    const watching = new Map<string, () => void>();

    const sync = (): void => {
        const ids = new Set(source.ids());
        for (const [endpointId, stop] of watching) {
            if (!ids.has(endpointId)) {
                stop();
                watching.delete(endpointId);
            }
        }
        for (const endpointId of ids) {
            const link = watching.has(endpointId) ? null : source.peek(endpointId);
            if (!link) {
                continue;
            }
            const watch = attach(link, endpointId);
            const offStatus = readOnEveryOpen(link, () => watch.onOpen?.());
            watching.set(endpointId, () => {
                offStatus();
                for (const off of watch.subscriptions) {
                    off();
                }
            });
        }
    };

    sync();
    const offPool = source.subscribe(sync);
    return () => {
        offPool();
        for (const stop of watching.values()) {
            stop();
        }
        watching.clear();
    };
}

/*
 * A snapshot the machine pushes whole on every change: asked for once on an open link, then heard.
 * A failed ask leaves what the caller shows as it was, and the next open link asks again. `when`
 * holds the ask back, for a machine older than the request.
 */
export function snapshotWatch<Q extends BareRequest, E extends EventType>(
    link: Transport,
    request: Q,
    event: E,
    apply: (payload: ReadRequestMap[Q]['result'] | ReadEventMap[E]) => void,
    when: () => boolean = () => true
): LinkWatch {
    return {
        onOpen: () => {
            if (when()) {
                void fireAndForget(request, link.request(request, {} as ReadRequestMap[Q]['payload']).then(apply));
            }
        },
        subscriptions: [link.on(event, apply)]
    };
}

export function joinWatches(...parts: LinkWatch[]): LinkWatch {
    return {
        onOpen: () => {
            for (const part of parts) {
                part.onOpen?.();
            }
        },
        subscriptions: parts.flatMap((part) => part.subscriptions)
    };
}

/*
 * The cards of one kind on every machine this client holds a socket for. The machine tells every socket the
 * whole list whenever it changes, in an event with the name of the request; a socket that opens asks once,
 * unless the machine is older than the request.
 */
export function watchCards<N extends BareRequest & EventType>(
    name: N,
    apply: (endpointId: string, payload: ReadRequestMap[N]['result'] | ReadEventMap[N]) => void,
    forget: (endpointId: string) => void
): () => void {
    return watchPool((link, endpointId) =>
        joinWatches(
            snapshotWatch(
                link,
                name,
                name,
                (payload) => apply(endpointId, payload),
                () => machineAnswers(link.connection, name)
            ),
            { subscriptions: [() => forget(endpointId)] }
        )
    );
}
