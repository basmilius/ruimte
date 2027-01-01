import type { EventMap, EventType, RequestMap, RequestType } from '@ruimte/contracts';
import type { Endpoint } from '@/state/endpoints';
import type { ConnectionState, TransportStatus } from '@/transport-api/transport';
import type { PooledTransport, RetryReason } from '@/transport/pool';

/* A machine of the account by its daemon id, with what a test needs different on top. */
export function endpoint(id: string, overrides: Partial<Endpoint> = {}): Endpoint {
    return {
        id,
        label: id,
        httpBaseUrl: `http://${id}`,
        wsBaseUrl: `ws://${id}`,
        reachability: 'lan',
        daemonId: id,
        daemonPublicKey: null,
        ...overrides
    };
}

/* A row for a machine `connectFakeMachine` stands in for. Its address refuses, so a URL a view builds from it asks nobody. */
export function remoteEndpoint(id: string, label: string): Endpoint {
    return endpoint(id, { label, httpBaseUrl: 'http://127.0.0.1:2', wsBaseUrl: 'ws://127.0.0.1:2' });
}

/* A transport that answers nothing and tells its status handlers when a test moves its status. */
export class FakeLink implements PooledTransport {
    connection: ConnectionState = { status: 'connecting', attempts: 0, retryAt: null };
    readonly #handlers = new Set<(status: TransportStatus) => void>();

    get status(): TransportStatus {
        return this.connection.status;
    }

    setStatus(status: TransportStatus): void {
        this.connection = { ...this.connection, status };

        for (const handler of [...this.#handlers]) {
            handler(status);
        }
    }

    request<T extends RequestType>(_type?: T, _payload?: RequestMap[T]['payload']): Promise<RequestMap[T]['result']> {
        return Promise.resolve(undefined as RequestMap[T]['result']);
    }

    on<E extends EventType>(_event: E, _handler: (payload: EventMap[E]) => void): () => void {
        return () => undefined;
    }

    subscribeStatus(handler: (status: TransportStatus) => void): () => void {
        this.#handlers.add(handler);

        return () => {
            this.#handlers.delete(handler);
        };
    }

    reconnect(): void {}

    retry(_reason?: RetryReason): void {}

    dispose(): void {}
}
