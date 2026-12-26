import type { EventMap, EventType, RequestMap, RequestType } from '@ruimte/contracts';
import type { Transport, TransportStatus } from '@/transport-api/transport';

/*
 * The listening half of a link, for a test that answers the requests itself. `FakeMachine` checks each event against
 * its schema and answers every request; this one passes on what it is given.
 */
export abstract class EventLink implements Transport {
    status: TransportStatus = 'open';
    private readonly handlers = new Map<EventType, Set<(payload: never) => void>>();
    private readonly statusHandlers = new Set<(status: TransportStatus) => void>();

    abstract request<T extends RequestType>(type: T, payload: RequestMap[T]['payload']): Promise<RequestMap[T]['result']>;

    /* How many handlers still listen, to an event or to the status. */
    get listening(): number {
        return [this.statusHandlers, ...this.handlers.values()].reduce((count, handlers) => count + handlers.size, 0);
    }

    on<E extends EventType>(event: E, handler: (payload: EventMap[E]) => void): () => void {
        const handlers = this.handlers.get(event) ?? new Set();
        this.handlers.set(event, handlers);
        handlers.add(handler);

        return () => {
            handlers.delete(handler);
        };
    }

    subscribeStatus(handler: (status: TransportStatus) => void): () => void {
        this.statusHandlers.add(handler);

        return () => {
            this.statusHandlers.delete(handler);
        };
    }

    emit<E extends EventType>(event: E, payload: EventMap[E]): void {
        for (const handler of this.handlers.get(event) ?? []) {
            handler(payload as never);
        }
    }

    setStatus(status: TransportStatus): void {
        this.status = status;

        for (const handler of this.statusHandlers) {
            handler(status);
        }
    }
}
