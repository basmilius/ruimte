import { stat } from 'node:fs/promises';
import { dirname, relative, sep } from 'node:path';
import { isWithin } from '@adecore/utils/path';
import { EXTENSION_FILE_MAX_BYTES, EXTENSION_FIND_DEFAULT_LIMIT, extensionProjectPath } from '@ruimte/contracts';
import type { MachineHome } from '../disk/machine-home.ts';
import { listDirectory } from '../fs/list.ts';
import { fileVersion, readFile } from '../fs/read.ts';
import { saveFile } from '../fs/save.ts';
import { isOpenPath, searchRoot } from '../fs/searchable.ts';
import type { FolderWatcher } from '../fs/watch.ts';
import { refuseOutside } from '../fs/within.ts';
import type { ExtensionFilesPort } from './extension-host.ts';
import { findsFile, isClosedToExtensions } from './file-rules.ts';
import { ExtensionRefusal } from './refusal.ts';

interface ProjectFilesDeps {
    folderOf(projectId: string): string | null;
    machineHome: Pick<MachineHome, 'refuse' | 'policy'>;
    watcher: Pick<FolderWatcher, 'subscribe' | 'watch' | 'detachAll'>;
    /* The files of a folder a person keeps, relative to it with `/` between names, as `fs.search` lists them. */
    listFiles(folder: string): Promise<{ files: string[]; truncated: boolean }>;
}

/* The watcher keeps its watches per client; each watch of an extension is one of its own, so letting go of one leaves the rest. */
function watchClient(extensionId: string, watch: number): string {
    return `extension:${extensionId}:${watch}`;
}

function inProjectPath(folder: string, path: string): string {
    return relative(folder, path).split(sep).join('/');
}

/*
 * The files of a project as an extension reads and writes them: only inside the project folder, past every symlink,
 * never the machine's own state, and a write never in `.git` or `.ruimte`, by the rules a client's `fs.*` is held to.
 */
export function extensionProjectFiles({ folderOf, machineHome, watcher, listFiles }: ProjectFilesDeps): ExtensionFilesPort {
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

    const unwatch = (clientId: string): void => {
        stops.get(clientId)?.();
        stops.delete(clientId);
    };

    return {
        async readText(projectId, path) {
            const full = await placed(projectId, path);
            // Taken before the read, so a change in between makes a write against it refuse rather than pass.
            const { version } = await fileVersion(full);
            const read = await readFile(full);

            if (read.kind === 'too-large') {
                throw new ExtensionRefusal('limit', `${path} is more text than one read carries`);
            }

            if (read.kind !== 'text') {
                throw new ExtensionRefusal('refused', `${path} is not a text file`);
            }

            return { text: read.text, version };
        },
        async readBytes(projectId, path) {
            const full = await placed(projectId, path);
            const { size, version } = await fileVersion(full);

            if (size > EXTENSION_FILE_MAX_BYTES) {
                throw new ExtensionRefusal('limit', `${path} is more than the ${EXTENSION_FILE_MAX_BYTES} bytes one read carries`);
            }

            return { bytes: await Bun.file(full).bytes(), version };
        },
        async write(projectId, path, contents, version) {
            if (contents.byteLength > EXTENSION_FILE_MAX_BYTES) {
                throw new ExtensionRefusal('limit', `One write carries at most ${EXTENSION_FILE_MAX_BYTES} bytes`);
            }

            const full = await placed(projectId, path);
            const folder = projectFolder(projectId);

            if (isClosedToExtensions(inProjectPath(folder, full))) {
                throw new ExtensionRefusal('refused', `${path} is the state of a repository or of Ruimte, which no extension writes`);
            }

            return saveFile(full, contents, { folders: [folder], worktreesOf: async () => [], worktreesRoot: folder }, version);
        },
        async list(projectId, folder) {
            const { entries } = await listDirectory(await placed(projectId, folder), { policy: await machineHome.policy() });

            return entries.map((entry) => ({ path: entry.path, name: entry.name, kind: entry.kind }));
        },
        async find(projectId, { folder: under = '.', globs, extensions, limit = EXTENSION_FIND_DEFAULT_LIMIT }) {
            const folder = projectFolder(projectId);
            const prefix = inProjectPath(folder, await placed(projectId, under));
            const root = await searchRoot(folder, await machineHome.policy());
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
        async watch(extensionId, watch, projectId, path, changed) {
            const full = await placed(projectId, path);
            const projectRoot = projectFolder(projectId);
            const folder = await stat(full).then(
                (found) => found.isDirectory(),
                () => false
            );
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
