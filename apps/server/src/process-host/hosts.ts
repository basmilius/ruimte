import { mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { errorText } from '../error-text.ts';
import { HostConnection } from './connection.ts';

const SOCKET_SUFFIX = '.sock';

export interface ProcessHostsOptions {
    /* Where the sockets of the hosts are, one per host. */
    folder: string;
    build: string | null;
    /* Starts a host behind this socket and resolves once it answers. */
    start(socketPath: string): Promise<void>;
    /* Whether the host with this pid goes on when the daemon ends. */
    outlives(pid: number): boolean;
    newId(): string;
}

/*
 * The process hosts of this machine. A host is as old as the build that started it, so an update never
 * replaces code under what it runs: new work goes to a host of this build, and an older host leaves
 * with the last of its own.
 */
export class ProcessHosts {
    private readonly options: ProcessHostsOptions;
    private readonly open = new Set<HostConnection>();
    private found: Promise<readonly HostConnection[]> | null = null;
    private started: Promise<HostConnection> | null = null;
    private broken = false;

    constructor(options: ProcessHostsOptions) {
        this.options = options;
    }

    /* The hosts earlier daemons left, looked for once and before `current` starts one. */
    earlier(): Promise<readonly HostConnection[]> {
        return (this.found ??= this.find());
    }

    /* The host new work goes to; null once none would start, and then it runs inside the daemon. */
    async current(): Promise<HostConnection | null> {
        if (this.broken) {
            return null;
        }

        try {
            return await (this.started ??= this.start());
        } catch (e) {
            // Once is enough: what kept it from starting keeps the next one from it too, and everything would wait for that.
            this.broken = true;
            console.error(`Terminals and agents run inside the daemon and end with it, because their own process did not start: ${errorText(e)}`);

            return null;
        }
    }

    get unavailable(): boolean {
        return this.broken;
    }

    /* The daemon goes, and what the hosts run goes on for the next one or ends with it. */
    async leave(how: 'keep' | 'end'): Promise<void> {
        await Promise.all([...this.open].map((host) => host.leave(how === 'end' ? 'end' : undefined)));
    }

    private async find(): Promise<readonly HostConnection[]> {
        const hosts: HostConnection[] = [];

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
            hosts.push(host);

            // A checkout has no build to tell its code by, so what it starts always runs on a host of its own.
            if (this.started === null && host.build !== null && host.build === this.options.build) {
                this.started = Promise.resolve(host);
            } else {
                host.retire();
            }
        }

        return hosts;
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
        this.open.add(host);
        host.onClose(() => {
            this.open.delete(host);
            void this.started?.then(
                (current) => {
                    if (current === host) {
                        this.started = null;
                    }
                },
                () => undefined
            );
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
