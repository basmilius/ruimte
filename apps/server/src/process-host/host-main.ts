import { chmodSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { errorText } from '../error-text.ts';
import { BunPtyAdapter } from '../pty/bun-pty.ts';
import { realTimers } from '../timers.ts';
import { BUILD } from '../version.ts';
import { makeChatBackend } from './chat-backends.ts';
import { ProcessHost, type DaemonLink } from './host.ts';
import { encodeMessage, encodeOutput, frameReader, HOST_READY, type HostRequest } from './protocol.ts';

/* Runs this process as a host behind `socketPath`, until it has nothing left to hold; never returns. */
export function runProcessHost(socketPath: string): Promise<never> {
    const leave = (): void => {
        server.close();
        void rm(socketPath, { force: true }).finally(() => process.exit(0));
    };

    const host = new ProcessHost({
        adapter: new BunPtyAdapter(),
        makeBackend: makeChatBackend,
        build: BUILD,
        pid: process.pid,
        timers: realTimers,
        soon: (run) => void setImmediate(run),
        pause: (ms) => Bun.sleepSync(ms),
        exit: leave
    });

    const server = createServer((socket) => {
        const link: DaemonLink = {
            send: (message) => void socket.write(encodeMessage(message)),
            output: (output) => void socket.write(encodeOutput(output))
        };

        const read = frameReader((frame) => {
            if (frame.kind === 'message') {
                host.receive(link, frame.message as HostRequest);
            }
        });

        socket.on('data', read);
        // A daemon that was killed closes the socket under a write; the close says all there is to know.
        socket.on('error', () => undefined);
        socket.on('close', () => host.disconnect(link));

        if (!host.connect(link)) {
            socket.end();
        }
    });

    // The processes are worth more than whatever went wrong, so nothing but an ending host ends them.
    process.on('uncaughtException', (e) => console.error('Process host:', errorText(e)));
    process.on('unhandledRejection', (e) => console.error('Process host:', errorText(e)));
    // The computer going down or a person logging out; a terminal that closes or a Ctrl+C there means the daemon.
    process.on('SIGTERM', () => host.end());
    process.on('SIGINT', () => undefined);
    process.on('SIGHUP', () => undefined);

    server.on('error', (e) => {
        console.error(`Process host could not listen: ${errorText(e)}`);
        process.exit(1);
    });

    server.listen(socketPath, () => {
        chmodSync(socketPath, 0o600);
        process.stdout.write(`${HOST_READY}\n`);
    });

    return new Promise<never>(() => undefined);
}
