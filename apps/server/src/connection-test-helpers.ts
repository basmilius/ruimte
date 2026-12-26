import type { ServerFrame } from '@ruimte/contracts';
import type { Area } from './area.ts';
import { connectionOpener, socketChannel, type ConnectionHost, type OpenConnection, type SocketChannel } from './connection.ts';
import type { Dispatcher } from './dispatcher.ts';
import type { ClientAccess, ClientChannel } from './wire.ts';

/* A channel that keeps what is sent into it, and closes and drains when a test says so. */
export class FakeChannel implements ClientChannel {
    readonly frames: ServerFrame[] = [];
    readonly binary: Uint8Array[] = [];
    buffered = 0;
    closedWith: { code: number; reason: string } | null = null;
    private readonly closeListeners: Array<() => void> = [];
    private readonly drainListeners: Array<() => void> = [];

    send(data: string | Uint8Array): number {
        if (typeof data !== 'string') {
            this.binary.push(data);
            return data.byteLength;
        }
        this.frames.push(JSON.parse(data) as ServerFrame);
        return data.length;
    }

    bufferedAmount(): number {
        return this.buffered;
    }

    close(code: number, reason: string): void {
        this.closedWith = { code, reason };
    }

    onClose(listener: () => void): void {
        this.closeListeners.push(listener);
    }

    onDrain(listener: () => void): void {
        this.drainListeners.push(listener);
    }

    fireClose(): void {
        for (const listener of this.closeListeners) {
            listener();
        }
    }

    fireDrain(): void {
        for (const listener of this.drainListeners) {
            listener();
        }
    }
}

/* A connection host for a test: the areas it brings, and no terminal screens or device pictures unless it names them. */
export function connectionHostOf(
    dispatcher: Pick<Dispatcher, 'handle'>,
    areas: readonly Area[] = [],
    rest: Partial<Omit<ConnectionHost, 'dispatcher' | 'areas'>> = {}
): ConnectionHost {
    return { dispatcher, areas, screenOf: () => false, requestKeyFrame: () => undefined, resendPicture: () => undefined, ...rest };
}

/* The daemon's socket on loopback for an integration test, which lets every client in with `access`. */
export function serveConnections(host: ConnectionHost, access: ClientAccess): { url: string; stop(): Promise<void> } {
    const connect = connectionOpener(host);
    const connections = new Map<unknown, { connection: OpenConnection; channel: SocketChannel }>();
    const server = Bun.serve<ClientAccess>({
        hostname: '127.0.0.1',
        port: 0,
        fetch: (request, upgrading) => (upgrading.upgrade(request, { data: access }) ? undefined : new Response('', { status: 400 })),
        websocket: {
            open: (socket) => {
                const channel = socketChannel(socket);

                connections.set(socket, { connection: connect(channel, socket.data), channel });
            },
            message: (socket, message) => connections.get(socket)?.connection.receive(message),
            close: (socket) => {
                connections.get(socket)?.channel.closed();
                connections.delete(socket);
            },
            drain: (socket) => connections.get(socket)?.channel.drained()
        }
    });

    return {
        url: `ws://127.0.0.1:${server.port}`,
        stop: async () => {
            await server.stop(true);

            for (const { channel } of connections.values()) {
                channel.closed();
            }

            connections.clear();
        }
    };
}
