import { absoluteOf, type FsEntry } from '@ruimte/contracts';
import { useFiles } from '@/state/files';
import { PanelMemory } from '@/state/panel-memory';
import { sameEntries, type EntryCache } from '@/surface/panels/files-tree';

/* How long folders asked for together wait for the slowest one, so a folder that hangs does not hold up the tree. */
const TOGETHER_MS = 1000;

/* Entries over every tree that is remembered. */
const REMEMBERED_ENTRIES = 20_000;

export const lastListings = new PanelMemory<EntryCache>(REMEMBERED_ENTRIES, (byDir) => {
    let entries = 0;

    for (const listing of byDir.values()) {
        // One for the folder itself, or empty folders would cost nothing.
        entries += listing.length + 1;
    }

    return entries;
});

export interface Listed {
    /* One stay of the panel at one folder of one machine. A return to that folder is another visit. */
    visit: symbol;
    byDir: EntryCache;
    /* Why a folder without a listing has none. One with a listing keeps it when a later read fails. */
    failed: ReadonlyMap<string, string>;
    /* The remembered folders the machine has not answered for since. One of these that cannot be read loses its listing. */
    unread: ReadonlySet<string>;
}

export type FolderReading = { dir: string; entries: readonly FsEntry[] } | { dir: string; reason: string };

/*
 * Where a visit starts: what the tree last showed, or nothing. A folder that was closed since is left out, so
 * it is read when it opens instead of on every visit to the panel.
 */
export function rememberedListing(key: string | null, root: string | null): Listed {
    const kept = key === null ? undefined : lastListings.get(key);

    if (root === null || kept === undefined) {
        return { visit: Symbol(), byDir: new Map(), failed: new Map(), unread: new Set() };
    }

    const open = new Set([root, ...useFiles.getState().expandedDirs.map((dir) => absoluteOf(root, dir))]);

    const byDir = new Map([...kept].filter(([dir]) => open.has(dir)));

    return { visit: Symbol(), byDir, failed: new Map(), unread: new Set(byDir.keys()) };
}

/* The same maps back when no folder changed, so the tree is not built again. */
export function withReadings(listed: Listed, readings: readonly FolderReading[]): Listed {
    const byDir = new Map(listed.byDir);
    const failed = new Map(listed.failed);
    const unread = new Set(listed.unread);
    let changed = false;

    for (const reading of readings) {
        const before = byDir.get(reading.dir);
        const first = unread.delete(reading.dir);

        if ('reason' in reading) {
            if (before === undefined || first) {
                byDir.delete(reading.dir);
                failed.set(reading.dir, reading.reason);
                changed = true;
            }
        } else if (before === undefined || !sameEntries(before, reading.entries)) {
            byDir.set(reading.dir, reading.entries);
            failed.delete(reading.dir);
            changed = true;
        }
    }

    if (changed) {
        return { visit: listed.visit, byDir, failed, unread };
    }

    return unread.size === listed.unread.size ? listed : { ...listed, unread };
}

/* Hands over what the reads came back with in one go, and one slower than `TOGETHER_MS` by itself. */
export function readTogether<T>(reads: readonly Promise<T>[], show: (landed: readonly T[]) => void): void {
    let landed: T[] = [];
    let waiting = reads.length;
    let late = false;

    const flush = (): void => {
        if (landed.length > 0) {
            const batch = landed;
            landed = [];
            show(batch);
        }
    };

    const timer = setTimeout(() => {
        late = true;
        flush();
    }, TOGETHER_MS);

    for (const read of reads) {
        void read.then((result) => {
            waiting -= 1;
            landed.push(result);

            if (waiting === 0) {
                clearTimeout(timer);
            }

            if (waiting === 0 || late) {
                flush();
            }
        });
    }
}
