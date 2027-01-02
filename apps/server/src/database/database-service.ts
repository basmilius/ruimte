import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createDatabaseHost, helperFileName, helperPath, spawnHelper, type DatabaseHost, type HelperProcess } from '@adecore/database/host';
import type { ConnectionConfig, DatabaseResponse } from '@adecore/database/protocol';
import { bestEffort } from '../best-effort.ts';
import type { MachineHome } from '../disk/machine-home.ts';
import { reportHelperExit, StderrTail } from '../telemetry/reporter.ts';
import { WriteTracker, type DatabaseWrite } from './database-writes.ts';

/* The database helper this daemon starts: the override, the one packaged beside the daemon, or what ADE CORE finds (its own override, the installed package's, a linked checkout's build). Null without one. */
export function databaseHelperPath(): string | null {
    if (process.env.RUIMTE_DATABASE_HELPER) {
        return process.env.RUIMTE_DATABASE_HELPER;
    }
    const packaged = join(dirname(process.execPath), 'native', helperFileName());
    if (existsSync(packaged)) {
        return packaged;
    }
    return helperPath();
}

/* Never a request in the log: `open` and `test` carry the password. */
function startHelper(): HelperProcess {
    const path = databaseHelperPath();
    if (path === null) {
        throw new Error('This machine has no database helper');
    }
    const stderr = new StderrTail();
    const helper = spawnHelper(path, {
        env: { PATH: process.env.PATH ?? '' },
        onLog: (line) => {
            stderr.push(line);
            console.error(`[database] ${line}`);
        }
    });
    let stopped = false;
    helper.onExit((code) => {
        if (!stopped && code !== 0) {
            reportHelperExit({ helper: 'database', code, stderr: stderr.get() });
        }
    });
    return {
        write: (line) => helper.write(line),
        onLine: (listener) => helper.onLine(listener),
        onExit: (listener) => helper.onExit(listener),
        kill: () => {
            stopped = true;
            helper.kill();
        }
    };
}

interface DatabaseServiceOptions {
    machineHome: Pick<MachineHome, 'refuse'>;
    start?: () => HelperProcess;
}

/* Hears what an owner wrote, before that owner has its answer. */
type WriteListener = (writes: readonly DatabaseWrite[], owner: string) => Promise<void>;

/*
 * The one database host of the daemon, between the clients and the helper. An owner is a socket's
 * client id, or a name of the caller's own for an owner that is no socket. A session belongs to the
 * owner that opened it and closes when it is released.
 */
export class DatabaseService {
    private readonly host: DatabaseHost;
    private readonly machineHome: Pick<MachineHome, 'refuse'>;
    // The owners whose socket presented the local secret: only a person on this machine picks a file to export to or import from.
    private readonly localOwners = new Set<string>();
    private readonly writes = new WriteTracker();
    private onWrite: WriteListener = () => Promise.resolve();

    constructor(options: DatabaseServiceOptions) {
        this.machineHome = options.machineHome;
        this.host = createDatabaseHost({
            start: options.start ?? startHelper,
            authorize: (connection) => this.mayOpen(connection),
            authorizeFile: (path, _access, owner) => this.localOwners.has(owner) && this.outsideMachineState(path),
            // The containers of a person's own machine, which the panel offers to add with their credentials.
            authorizeDiscovery: () => true
        });
    }

    /* `local` is only ever true for a socket that presented the local secret; every other owner is refused a file. */
    async handle(request: unknown, owner: string, local = false): Promise<DatabaseResponse> {
        if (local) {
            this.localOwners.add(owner);
        }

        const response = await this.host.handle(request, owner);
        const writes = this.writes.observe(request, response, owner);

        if (writes.length > 0) {
            await bestEffort('onWrite', this.onWrite(writes, owner));
        }

        return response;
    }

    followWrites(listener: WriteListener): void {
        this.onWrite = listener;
    }

    release(owner: string): Promise<void> {
        this.localOwners.delete(owner);
        this.writes.release(owner);
        return bestEffort('host.release', this.host.release(owner));
    }

    dispose(): Promise<void> {
        this.localOwners.clear();
        return this.host.dispose();
    }

    /* Any server, through any tunnel: a person connects to their own. A SQLite file only outside the machine's own state. */
    private async mayOpen(connection: ConnectionConfig): Promise<boolean> {
        return connection.engine !== 'sqlite' || this.outsideMachineState(connection.path);
    }

    /*
     * The line `fs.write` stops at. The folder is judged as well, since a file that does not exist yet
     * has no real path of its own, and a folder that is a link into `$RUIMTE_HOME` would land it there.
     */
    private async outsideMachineState(path: string): Promise<boolean> {
        try {
            await Promise.all([this.machineHome.refuse(path), this.machineHome.refuse(dirname(path))]);
            return true;
        } catch {
            return false;
        }
    }
}
