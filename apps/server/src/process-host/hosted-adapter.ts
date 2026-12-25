import type { KeptPty, PtyAdapter, PtyProcess, PtySpawnOptions } from '../pty/pty.ts';
import type { ProcessHosts } from './hosts.ts';

/* Runs every terminal in a process host, so it goes on while the daemon is replaced. */
export class HostedPtyAdapter implements PtyAdapter {
    private readonly hosts: ProcessHosts;
    /* Runs the terminals inside the daemon when no host starts, as they did before there was one. */
    private readonly fallback: PtyAdapter;

    constructor(hosts: ProcessHosts, fallback: PtyAdapter) {
        this.hosts = hosts;
        this.fallback = fallback;
    }

    async spawn(options: PtySpawnOptions): Promise<PtyProcess> {
        const host = await this.hosts.current();

        return (host ?? this.fallback).spawn(options);
    }

    async kept(): Promise<KeptPty[]> {
        return (await this.hosts.earlier()).flatMap((host) =>
            host.held.map((process) => ({
                pty: host.adopt(process),
                cols: process.cols,
                rows: process.rows,
                note: process.note,
                from: process.from,
                follow: () => host.follow(process.id)
            }))
        );
    }

    release(how: 'keep' | 'end'): Promise<void> {
        return this.hosts.leave(how);
    }
}
