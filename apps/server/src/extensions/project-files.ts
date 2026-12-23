import { constants } from 'node:fs';
import { lstat, open, readdir, realpath, stat, type FileHandle } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { isWithin } from '@adecore/utils/path';
import { EXTENSION_FILE_MAX_BYTES, EXTENSION_FIND_DEFAULT_LIMIT, EXTENSION_TEXT_MAX_BYTES, extensionProjectPath } from '@ruimte/contracts';
import type { FindFiles, FoundFiles, FoundText, ListedFiles, SearchFiles } from '../../../../packages/extension/project';
import type { MachineHome } from '../disk/machine-home.ts';
import { realOfNearest, realOrNull, realOrSelf } from '../disk/real-path.ts';
import { planByteWrite, publishBytes } from '../fs/byte-uploads.ts';
import { createEntry } from '../fs/create.ts';
import { planDelete } from '../fs/delete.ts';
import { grepFiles } from '../fs/grep.ts';
import { listDirectory } from '../fs/list.ts';
import { SNIFF_BYTES, headReadsAsText, textOfBytes, versionOfStats } from '../fs/read.ts';
import { planRename } from '../fs/rename.ts';
import { saveFile } from '../fs/save.ts';
import { isOpenPath, searchRoot } from '../fs/searchable.ts';
import type { FolderWatcher } from '../fs/watch.ts';
import { refuseOutside } from '../fs/within.ts';
import type { WriteBoundary } from '../fs/write.ts';
import { findsFile, heldStateRefusal, isClosedToExtensions } from './file-rules.ts';
import { ExtensionRefusal, refuse } from './refusal.ts';

// Windows has no `O_NONBLOCK`; elsewhere a FIFO named like a file never holds a read open.
const READ_FLAGS = constants.O_RDONLY | (constants.O_NONBLOCK ?? 0);

/* The files of a project, as far as an extension reads and writes them: inside its folder only. */
export interface ExtensionFilesPort {
    readText(projectId: string, path: string): Promise<{ text: string; version: string }>;
    readBytes(projectId: string, path: string): Promise<{ bytes: Uint8Array; version: string }>;
    /* What a path of the project is, judged as a read judges it, without reading it. */
    check(projectId: string, path: string): Promise<'file' | 'directory' | 'missing'>;
    /* Over a file that is there too. Answers the version it wrote; with `version`, refused as `stale` once the file is another. */
    writeText(projectId: string, path: string, text: string, version?: string): Promise<string>;
    /* A file that is there is `exists`, unless `replace` or its `version` swaps it. */
    writeBytes(projectId: string, path: string, bytes: Uint8Array, options: { replace?: boolean | undefined; version?: string | undefined }): Promise<string>;
    list(projectId: string, folder: string): Promise<ListedFiles>;
    find(projectId: string, options: FindFiles): Promise<FoundFiles>;
    search(projectId: string, text: string, options: SearchFiles): Promise<FoundText>;
    /* With the folders above it. A name that is taken is `exists`. */
    createFolder(projectId: string, path: string): Promise<void>;
    /* Never over a name that is taken, which is `exists`. */
    rename(projectId: string, path: string, to: string): Promise<void>;
    /* To the trash of the machine, refused where it has none. */
    remove(projectId: string, path: string): Promise<void>;
    /* Follows a file or folder for one extension under a number of its own, until `unwatch` or `unwatchAll`. Null paths: it could not name them. */
    watch(extensionId: string, watch: number, projectId: string, path: string, changed: (paths: string[] | null) => void): Promise<void>;
    unwatch(extensionId: string, watch: number): void;
    unwatchAll(extensionId: string): void;
}

interface ProjectFilesDeps {
    folderOf(projectId: string): string | null;
    machineHome: Pick<MachineHome, 'refuse' | 'refuseHolding' | 'policy'>;
    watcher: Pick<FolderWatcher, 'subscribe' | 'watch' | 'detachAll'>;
    /* The files of a folder a person keeps, relative to it with `/` between names, as `fs.search` lists them. */
    listFiles(folder: string): Promise<{ files: string[]; truncated: boolean }>;
    /* Puts a file or folder in the trash a person's delete uses. */
    trash(path: string): Promise<void>;
}

/* The watcher keeps its watches per client; each watch of an extension is one of its own, so letting go of one leaves the rest. */
function watchClient(extensionId: string, watch: number): string {
    return `extension:${extensionId}:${watch}`;
}

function inProjectPath(folder: string, path: string): string {
    return relative(folder, path).split(sep).join('/');
}

function refuseClosed(inProject: string, path: string): void {
    if (isClosedToExtensions(inProject)) {
        throw new ExtensionRefusal('refused', `${path} is the state of a repository or of Ruimte, which no extension reads or writes`);
    }
}

/*
 * The first thing in a folder, at any depth, that is closed to an extension, or null. A link goes nowhere: it moves as the
 * link it is. A folder that cannot be looked through fails the call, since what it holds is then unknown.
 */
async function stateWithin(path: string): Promise<string | null> {
    if (!(await lstat(path)).isDirectory()) {
        return null;
    }

    const folders = [path];

    for (let folder = folders.pop(); folder !== undefined; folder = folders.pop()) {
        for (const entry of await readdir(folder, { withFileTypes: true })) {
            const full = join(folder, entry.name);

            if (isClosedToExtensions(entry.name)) {
                return full;
            }

            if (entry.isDirectory()) {
                folders.push(full);
            }
        }
    }

    return null;
}

/* The bytes of an opened file, or null once they pass `limit`, also for a file that grew after its size was taken. */
async function readHandle(handle: FileHandle, size: number, limit: number): Promise<Uint8Array | null> {
    let buffer = Buffer.allocUnsafe(Math.min(size, limit) + 1);
    let total = 0;

    while (true) {
        if (total === buffer.byteLength) {
            if (total > limit) {
                return null;
            }

            const larger = Buffer.allocUnsafe(Math.min(limit + 1, total * 2));

            buffer.copy(larger);
            buffer = larger;
        }

        const { bytesRead } = await handle.read(buffer, total, buffer.byteLength - total, total);

        if (bytesRead === 0) {
            break;
        }

        total += bytesRead;
    }

    return total > limit ? null : new Uint8Array(buffer.subarray(0, total));
}

/*
 * The files of a project as an extension reads and writes them: only inside the project folder, past every symlink,
 * never the machine's own state, and nothing in `.git` or `.ruimte`, by the rules a client's `fs.*` is held to.
 */
export function extensionProjectFiles({ folderOf, machineHome, watcher, listFiles, trash }: ProjectFilesDeps): ExtensionFilesPort {
    const stops = new Map<string, () => void>();

    const projectFolder = (projectId: string): string => {
        const folder = folderOf(projectId);

        if (folder === null) {
            throw new ExtensionRefusal('not-found', `No project ${projectId} on this machine`);
        }

        return folder;
    };

    const placed = async (projectId: string, path: string): Promise<string> => {
        const folder = projectFolder(projectId);
        const full = extensionProjectPath(folder, path);

        if (full === null) {
            throw new ExtensionRefusal('outside-project', `${path} is outside the project folder`);
        }

        await machineHome.refuse(full);
        await refuseOutside(full, folder);

        return full;
    };

    /* Where a path really leads, judged as the rules above judge the path itself, so a folder alias inside the project changes nothing. */
    const judgeReal = async (projectId: string, real: string, path: string): Promise<void> => {
        const folder = await realOrSelf(projectFolder(projectId));

        if (!isWithin(folder, real)) {
            throw new ExtensionRefusal('outside-project', `${path} is outside the project folder`);
        }

        await machineHome.refuse(real);
        refuseClosed(inProjectPath(folder, real), path);
    };

    /*
     * A file opened first and judged after, as `readSearchable` does: on the place it really has, and on being the very
     * file its path leads to now. A folder above it swapped for a link at any moment fails closed, since the opened file
     * and the one its path leads to are then two files, so the bytes read from the handle are the ones that were judged.
     */
    const opened = async (projectId: string, path: string): Promise<{ handle: FileHandle; size: number; version: string }> => {
        const full = await placed(projectId, path);

        refuseClosed(inProjectPath(projectFolder(projectId), full), path);

        const handle = await open(full, READ_FLAGS).catch(() => {
            throw new ExtensionRefusal('not-found', `${path} is not there`);
        });

        try {
            const stats = await handle.stat();

            if (!stats.isFile()) {
                throw new ExtensionRefusal('refused', `${path} is not a file`);
            }

            const real = await realpath(full).catch(() => null);
            const there = real === null ? null : await stat(real).catch(() => null);

            if (real === null || there?.dev !== stats.dev || there.ino !== stats.ino) {
                throw new ExtensionRefusal('conflict', `${path} changed while it was read`);
            }

            await judgeReal(projectId, real, path);

            return { handle, size: stats.size, version: versionOfStats(stats) };
        } catch (e) {
            await handle.close();

            throw e;
        }
    };

    const check = async (projectId: string, path: string): Promise<'file' | 'directory' | 'missing'> => {
        const full = await placed(projectId, path);

        refuseClosed(inProjectPath(projectFolder(projectId), full), path);

        const real = await realOrNull(full);

        await judgeReal(projectId, real ?? (await realOfNearest(full)), path);

        if (real === null) {
            return 'missing';
        }

        return (await stat(real)).isDirectory() ? 'directory' : 'file';
    };

    const writable = async (projectId: string, path: string): Promise<{ full: string; folder: string; boundary: WriteBoundary }> => {
        const full = await placed(projectId, path);
        const folder = projectFolder(projectId);

        refuseClosed(inProjectPath(folder, full), path);

        // `closed` holds the rule on the real destination too, so a folder alias inside the project into `.ruimte` writes nothing there.
        return { full, folder, boundary: { folders: [folder], worktreesOf: async () => [], worktreesRoot: folder, closed: isClosedToExtensions } };
    };

    /* A file or folder that is there and goes elsewhere with everything in it, so a folder that holds something closed stays. */
    const movable = async (projectId: string, path: string): Promise<{ full: string; boundary: WriteBoundary }> => {
        if ((await check(projectId, path)) === 'missing') {
            throw new ExtensionRefusal('not-found', `${path} is not there`);
        }

        const { full, boundary } = await writable(projectId, path);

        await machineHome.refuseHolding(full);

        const held = await stateWithin(full);

        if (held !== null) {
            refuse(heldStateRefusal(path, inProjectPath(full, held)));
        }

        return { full, boundary };
    };

    const unwatch = (clientId: string): void => {
        stops.get(clientId)?.();
        stops.delete(clientId);
    };

    return {
        async readText(projectId, path) {
            const { handle, size, version } = await opened(projectId, path);

            try {
                const bytes = await readHandle(handle, size, EXTENSION_TEXT_MAX_BYTES);

                if (bytes === null) {
                    const head = Buffer.alloc(SNIFF_BYTES);
                    const { bytesRead } = await handle.read(head, 0, SNIFF_BYTES, 0);

                    if (!headReadsAsText(head.subarray(0, bytesRead), size)) {
                        throw new ExtensionRefusal('refused', `${path} is not a text file`);
                    }

                    throw new ExtensionRefusal('limit', `${path} is more text than one read carries`);
                }

                const text = textOfBytes(bytes);

                if (text === null) {
                    throw new ExtensionRefusal('refused', `${path} is not a text file`);
                }

                return { text, version };
            } finally {
                await handle.close();
            }
        },
        async readBytes(projectId, path) {
            const { handle, size, version } = await opened(projectId, path);

            try {
                const bytes = await readHandle(handle, size, EXTENSION_FILE_MAX_BYTES);

                if (bytes === null) {
                    throw new ExtensionRefusal('limit', `${path} is more than the ${EXTENSION_FILE_MAX_BYTES} bytes one read carries`);
                }

                return { bytes, version };
            } finally {
                await handle.close();
            }
        },
        check,
        async writeText(projectId, path, text, version) {
            const contents = new TextEncoder().encode(text);

            if (contents.byteLength > EXTENSION_TEXT_MAX_BYTES) {
                throw new ExtensionRefusal('limit', `One write carries at most ${EXTENSION_TEXT_MAX_BYTES} bytes of text`);
            }

            const { full, boundary } = await writable(projectId, path);

            return saveFile(full, contents, boundary, version);
        },
        async writeBytes(projectId, path, bytes, { replace, version }) {
            if (bytes.byteLength > EXTENSION_FILE_MAX_BYTES) {
                throw new ExtensionRefusal('limit', `One write carries at most ${EXTENSION_FILE_MAX_BYTES} bytes`);
            }

            const { full, folder, boundary } = await writable(projectId, path);
            const planned = await planByteWrite({ path: full, within: folder, replace, expectedVersion: version }, boundary);

            return (await publishBytes(planned, bytes, boundary)).version;
        },
        async list(projectId, folder) {
            // Judged as a read is, so no folder of `.git` or `.ruimte` is listed, also through a link that leads there.
            await check(projectId, folder);

            const { entries, truncated } = await listDirectory(await placed(projectId, folder), { policy: await machineHome.policy() });

            return {
                entries: entries.map((entry) => ({ path: inProjectPath(projectFolder(projectId), entry.path), name: entry.name, kind: entry.kind })),
                truncated: truncated === true
            };
        },
        async find(projectId, { folder: under = '.', globs, extensions, limit = EXTENSION_FIND_DEFAULT_LIMIT }) {
            const folder = projectFolder(projectId);
            const prefix = inProjectPath(folder, await placed(projectId, under));
            const root = await searchRoot(folder, await machineHome.policy(), true);
            const listing = await listFiles(root.cwd);
            const matched = listing.files.filter(findsFile({ folder: prefix, globs, extensions })).sort();
            const paths: string[] = [];

            for (const path of matched) {
                if (paths.length >= limit) {
                    return { paths, truncated: true };
                }

                if (await isOpenPath(root, path)) {
                    paths.push(path);
                }
            }

            return { paths, truncated: listing.truncated };
        },
        async search(projectId, text, { folder: under = '.', globs, extensions, limit, ...how }) {
            const folder = projectFolder(projectId);
            const prefix = inProjectPath(folder, await placed(projectId, under));
            const { matches, truncated } = await grepFiles(folder, text, {
                ...how,
                ...(limit === undefined ? {} : { limit }),
                policy: await machineHome.policy(),
                stateClosed: true,
                accepts: findsFile({ folder: prefix, globs, extensions })
            });

            // Every place an extension reads counts from 1.
            return {
                matches: matches.map(({ path, line, column, length, text: found }) => ({ path, line, column: column + 1, length, text: found })),
                truncated
            };
        },
        async createFolder(projectId, path) {
            const { full, boundary } = await writable(projectId, path);

            await createEntry({ path: full, kind: 'directory' }, boundary);
        },
        async rename(projectId, path, to) {
            const { full, boundary } = await movable(projectId, path);
            const target = await writable(projectId, to);

            await (await planRename(full, target.full, boundary)).run();
        },
        async remove(projectId, path) {
            const { full, boundary } = await movable(projectId, path);

            await (await planDelete(full, boundary, trash)).run();
        },
        async watch(extensionId, watch, projectId, path, changed) {
            const kind = await check(projectId, path);
            const full = await placed(projectId, path);
            const projectRoot = projectFolder(projectId);
            const folder = kind === 'directory';
            const clientId = watchClient(extensionId, watch);

            unwatch(clientId);

            const unsubscribe = watcher.subscribe(clientId, (event) => {
                if (event.event !== 'fs.changed') {
                    return;
                }

                const { changedPaths } = event.payload;

                // A burst that names no files may have touched this one too.
                if (changedPaths === undefined) {
                    changed(null);

                    return;
                }

                const touched = changedPaths.filter((touchedPath) => touchedPath === full || (folder && isWithin(full, touchedPath)));

                if (touched.length > 0) {
                    changed(touched.map((touchedPath) => inProjectPath(projectRoot, touchedPath)));
                }
            });

            stops.set(clientId, () => {
                unsubscribe();
                watcher.detachAll(clientId);
            });
            // A file is followed through its folder: a save that swaps the file in would leave a watch of the file itself behind.
            await watcher.watch(clientId, folder ? full : dirname(full), await machineHome.policy());
        },
        unwatch: (extensionId, watch) => unwatch(watchClient(extensionId, watch)),
        unwatchAll(extensionId) {
            for (const clientId of [...stops.keys()]) {
                if (clientId.startsWith(`extension:${extensionId}:`)) {
                    unwatch(clientId);
                }
            }
        }
    };
}
