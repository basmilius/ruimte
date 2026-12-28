import { stat } from 'node:fs/promises';
import { isNotFound } from '@adecore/utils/errors';

interface Kept<T> {
    version: string;
    size: number;
    value: Promise<T>;
}

export interface FileCacheOptions<T> {
    /* What a value weighs, in the same unit as `limit`. */
    sizeOf(value: T): number;
    limit: number;
}

/*
 * What was made of files, kept for as long as those files stay as they were, so asking again costs a stat. Once `limit`
 * is reached the rest is made anew each time: throwing out the oldest would keep nothing of a list that is read in order.
 */
export class FileCache<T> {
    private readonly kept = new Map<string, Kept<T>>();
    private readonly options: FileCacheOptions<T>;
    private size = 0;

    constructor(options: FileCacheOptions<T>) {
        this.options = options;
    }

    async get(key: string, paths: readonly string[], make: () => Promise<T>): Promise<T> {
        // Before the files are read, so a write in between is seen the next time.
        const version = (await Promise.all(paths.map(versionOf))).join('\n');
        const known = this.kept.get(key);

        if (known?.version === version) {
            return await known.value;
        }

        this.drop(key);

        const entry: Kept<T> = { version, size: 0, value: make() };
        this.kept.set(key, entry);

        try {
            const value = await entry.value;

            if (this.kept.get(key) === entry) {
                this.weigh(key, entry, this.options.sizeOf(value));
            }

            return value;
        } catch (e) {
            if (this.kept.get(key) === entry) {
                this.drop(key);
            }

            throw e;
        }
    }

    clear(): void {
        this.kept.clear();
        this.size = 0;
    }

    private weigh(key: string, entry: Kept<T>, size: number): void {
        if (this.size + size > this.options.limit) {
            this.kept.delete(key);

            return;
        }

        entry.size = size;
        this.size += size;
    }

    private drop(key: string): void {
        this.size -= this.kept.get(key)?.size ?? 0;
        this.kept.delete(key);
    }
}

/* The inode is part of it, since a record is replaced whole and may keep its size within one tick of the clock. */
async function versionOf(path: string): Promise<string> {
    try {
        const { ino, mtimeMs, size } = await stat(path);

        return `${ino}:${mtimeMs}:${size}`;
    } catch (e) {
        if (isNotFound(e)) {
            return 'none';
        }

        throw e;
    }
}
