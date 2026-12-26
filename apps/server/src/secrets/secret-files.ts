import { randomBytes } from 'node:crypto';
import { chmod, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { removeFile, writeAtomic } from '@adecore/utils/fs';
import type { SecretLifetime } from '@ruimte/contracts';
import type { Reclaimed } from '../maintenance/maintenance.ts';
import { sweepFolder } from '../maintenance/sweep-folder.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

/* How long the commands of the agent that asked can read a value it asked for as a file; null keeps it until somebody removes it. */
export const SECRET_LIFETIME_MS: Readonly<Record<SecretLifetime, number | null>> = {
    day: DAY_MS,
    threeDays: 3 * DAY_MS,
    week: 7 * DAY_MS,
    month: 30 * DAY_MS,
    forever: null
};

/* The lifetimes a file card offers, the default first. */
export const SECRET_LIFETIMES: readonly SecretLifetime[] = ['day', 'threeDays', 'week', 'month', 'forever'];

/* What a file without a lifetime in its name gets, as every file of a machine from before lifetimes. */
const UNNAMED_LIFETIME_MS = DAY_MS;

const FOREVER = 'forever';

function filesDir(home: string): string {
    return join(home, 'secrets', 'files');
}

/* When a file of this name goes: the time after the dot, never for `forever`, and a day after it was written without either. */
function expiresAtOf(name: string, modifiedMs: number): number | null {
    const dot = name.lastIndexOf('.');
    const suffix = dot === -1 ? '' : name.slice(dot + 1);

    if (suffix === FOREVER) {
        return null;
    }

    return /^\d+$/.test(suffix) ? Number(suffix) : modifiedMs + UNNAMED_LIFETIME_MS;
}

/*
 * The values a person saved for an agent's own commands, one 0600 file each in a 0700 folder under
 * `$RUIMTE_HOME/secrets`, named at random so a path says nothing about what it holds. Behind the dot
 * is when it goes, so the sweep needs no list beside the files that could tell another story: the
 * hourly sweep takes a file once that time passed, and never one that ends in `forever`. The agent
 * gets the path and reads the file in the command that needs it; no tool or client file request
 * reaches the folder (`disk/machine-home.ts`).
 */
export class SecretFiles {
    private readonly dir: string;
    private readonly now: () => number;

    constructor(home: string, now: () => number = Date.now) {
        this.dir = filesDir(home);
        this.now = now;
    }

    async write(value: string, lifetime: SecretLifetime): Promise<string> {
        await mkdir(this.dir, { recursive: true, mode: 0o700 });
        // A folder an earlier version or a person made keeps its mode through `mkdir`.
        await chmod(this.dir, 0o700);

        const lasts = SECRET_LIFETIME_MS[lifetime];
        const path = join(this.dir, `${randomBytes(16).toString('hex')}.${lasts === null ? FOREVER : this.now() + lasts}`);

        await writeAtomic(path, value, 0o600, { durable: true });

        return path;
    }

    /* Takes back a file `write` made. */
    async remove(path: string): Promise<void> {
        await removeFile(path);
    }
}

export function sweepSecretFiles(home: string, now: number, signal: AbortSignal): Promise<Reclaimed> {
    return sweepFolder(filesDir(home), {
        expired: (name, modifiedMs) => {
            const expiresAt = expiresAtOf(name, modifiedMs);

            return expiresAt !== null && now >= expiresAt;
        },
        signal
    });
}
