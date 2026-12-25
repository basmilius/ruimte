import { mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { errorText } from '../error-text.ts';
import type { KeptPty, PtyAdapter, PtyProcess, PtySpawnOptions } from '../pty/pty.ts';
import { HostConnection } from './connection.ts';

const SOCKET_SUFFIX = '.sock';

export interface HostedPtyOptions {
    /* Where the sockets of the hosts are, one per host. */
    folder: string;
    build: string | null;
    /* Starts a host behind this socket and resolves once it answers. */
    start(socketPath: string): Promise<void>;
    /* Whether the host with this pid goes on when the daemon ends. */
    outlives(pid: number): boolean;
    /* Runs the terminals inside the daemon when no host starts, as they did before there was one. */
    fallback: PtyAdapter;
    newId(): string;
}

/*
 * Runs every terminal in a process host, so it goes on while the daemon is replaced. A host is as old
 * as the build that started it, so an update never replaces code under a running terminal: new
 * terminals go to a host of this build, and an older host leaves with its last process.
 */
export class HostedPtyAdapter implements PtyAdapter {
    private readonly options: HostedPtyOptions;
    private readonly hosts = new Set<HostConnection>();
    private current: Promise<HostConnection> | null = null;
    private unavailable = false;

    constructor(options: HostedPtyOptions) {
        this.options = options;
    }

    async spawn(options: PtySpawnOptions): Promise<PtyProcess> {
        if (this.unavailable) {
            return this.options.fallback.spawn(options);
        }

        let host: HostConnection;

        try {
            host = await this.host();
        } catch (e) {
            // Once is enough: what kept it from starting keeps the next one from it too, and every terminal would wait for that.
            this.unavailable = true;
            console.error(`Terminals run inside the daemon and end with it, because their own process did not start: ${errorText(e)}`);

            return this.options.fallback.spawn(options);
        }

        return host.spawn(options);
    }

    async kept(): Promise<KeptPty[]> {
        const kept: KeptPty[] = [];

        for (const name of await this.sockets()) {
            const path = join(this.options.folder, name);
            const host = await HostConnection.open(path, this.options.outlives);

            if (host === 'gone') {
                await rm(path, { force: true });
            }

            if (typeof host === 'string') {
                continue;
            }

            this.hold(host);

            // A checkout has no build to tell its code by, so what it starts always runs on a host of its own.
            if (this.current === null && host.build !== null && host.build === this.options.build) {
                this.current = Promise.resolve(host);
            } else {
                host.retire();
            }

            for (const process of host.held) {
                kept.push({
                    pty: host.adopt(process),
                    cols: process.cols,
                    rows: process.rows,
                    note: process.note,
                    from: process.from,
                    follow: () => host.follow(process.id)
                });
            }
        }

        return kept;
    }

    async release(how: 'keep' | 'end'): Promise<void> {
        await Promise.all([...this.hosts].map((host) => host.leave(how === 'end' ? 'end' : undefined)));
    }

    private host(): Promise<HostConnection> {
        if (this.current !== null) {
            return this.current;
        }

        const started = this.start();
        this.current = started;

        return started;
    }

    private async start(): Promise<HostConnection> {
        await mkdir(this.options.folder, { recursive: true, mode: 0o700 });
        const path = join(this.options.folder, `${this.options.newId()}${SOCKET_SUFFIX}`);
        await this.options.start(path);
        const host = await HostConnection.open(path, this.options.outlives);

        if (typeof host === 'string') {
            throw new Error('it started and did not answer');
        }

        this.hold(host);

        return host;
    }

    private hold(host: HostConnection): void {
        this.hosts.add(host);
        host.onClose(() => {
            this.hosts.delete(host);
            void this.current?.then((current) => {
                if (current === host) {
                    this.current = null;
                }
            });
        });
    }

    private async sockets(): Promise<string[]> {
        try {
            return (await readdir(this.options.folder)).filter((name) => name.endsWith(SOCKET_SUFFIX));
        } catch {
            // No host ever ran on this home.
            return [];
        }
    }
}
