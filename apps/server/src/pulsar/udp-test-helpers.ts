import { createSocket, type Socket } from 'node:dgram';

/** A UDP socket on a free loopback port, for a test that plays a server or a path between two ends. */
export function loopbackSocket(): Promise<Socket> {
    return new Promise((resolve, reject) => {
        const socket = createSocket('udp4');

        // Stays on after the bind, where it does nothing: on Linux an answer to an end that just closed comes back as ECONNREFUSED.
        socket.on('error', reject);
        socket.bind(0, '127.0.0.1', () => resolve(socket));
    });
}
