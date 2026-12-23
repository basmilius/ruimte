import { assertShape, EXTENSION_FILE_MAX_BYTES, fileTooLargeMessage, openAtProblem, relativeTo } from '@ruimte/contracts';
import i18next from 'i18next';
import { folderWatches } from '@/controllers/fs-watch';
import { askHost } from '@/extensions/host/host-dialog-state';
import { callMachine, type ProjectCallHost, type WindowCalls } from '@/extensions/host/project/calls';
import { assertBoundedFiles, assertScope, callScope, currentProjectId, pathInProject, projectFolder, readInProject } from '@/extensions/host/project/scope';
import { Refused } from '@/extensions/host/refused';
import { extensionRequest } from '@/extensions/machine-request';
import { basenameOf, dirnameOf, isUnderFolder } from '@/paths/file-path';
import { openLocatedFile } from '@/surface/panels/file-links';
import { TransportError, type Transport } from '@/transport';
import { FileBytesError, readFileWithin, type FileBytes } from '@/transport-api/file-bytes';
import { fireAndForget } from '@/transport-api/transport';
import { machineAnswers } from '@/transport/features';
import { uploadPieces } from '@/transport/upload-pieces';
import type * as PublicClient from '../../../../../../packages/extension/client';

/*
 * Byte uploads of this window that run at once, across its extensions; the rest wait their turn. A machine keeps four
 * uploads and 64 MiB of bytes per client and pushes out the oldest past that, so two of at most 32 MiB never push out one
 * another, however large a batch an extension starts.
 */
const BYTE_UPLOADS_AT_ONCE = 2;
let byteUploadsRunning = 0;
const byteUploadsWaiting: (() => void)[] = [];

async function inTurnOfByteUploads<Value>(run: () => Promise<Value>): Promise<Value> {
    if (byteUploadsRunning < BYTE_UPLOADS_AT_ONCE) {
        byteUploadsRunning += 1;
    } else {
        // The one that ends hands its turn over, so the count stays as it is.
        await new Promise<void>((resolve) => byteUploadsWaiting.push(resolve));
    }

    try {
        return await run();
    } finally {
        const next = byteUploadsWaiting.shift();

        if (next === undefined) {
            byteUploadsRunning -= 1;
        } else {
            next();
        }
    }
}

/* A file past what one read or upload holds is `limit` to an extension, whichever end found it. */
function overLimit(e: unknown): unknown {
    return e instanceof TransportError && e.code === 'too-large' ? new Refused('limit', e.message) : e;
}

/* Every byte of a file inside the project, up to the bound of the API, under the code an extension reads. */
async function readWholeFile(link: Transport, read: { path: string; within: string }, between: () => void): Promise<FileBytes> {
    try {
        return await readFileWithin(link, read, { maxBytes: EXTENSION_FILE_MAX_BYTES, between });
    } catch (e) {
        if (!(e instanceof FileBytesError)) {
            throw e;
        }

        throw new Refused(e.code, e.code === 'limit' ? fileTooLargeMessage(read.path) : e.message);
    }
}

export function filesCalls({ id, name, assertLive, checkOnMachine, readOnMachine }: ProjectCallHost): WindowCalls<'files'> {
    // Every piece goes to the machine the call began on, and a window that moved meanwhile ends it.
    const stillOn = (scope: ReturnType<typeof callScope>) => (): void => {
        assertScope(scope);
        assertLive();
    };

    return {
        'files.readText': async (path, options) => {
            // The machine holds these to the extension's permission and the project folder itself, past every symlink, outside
            // `.git` and `.ruimte`, and reads the bytes from the file it judged.
            pathInProject(path);

            const read = await extensionRequest(callScope().link, 'extension.fileRead', { id, projectId: currentProjectId(), path });

            return options?.version === true ? read : read.text;
        },
        'files.readBytes': async (path, options) => {
            const scope = callScope();
            const between = stillOn(scope);
            const read = await readOnMachine(scope.link, path);

            between();

            try {
                const { bytes, version } = await readWholeFile(scope.link, read, between);

                return options?.version === true ? { bytes, version } : bytes;
            } catch (e) {
                throw overLimit(e);
            }
        },
        'files.write': async (path, text, options) => {
            const version = options?.version === undefined ? {} : { version: options.version };

            pathInProject(path);

            return (await extensionRequest(callScope().link, 'extension.fileWrite', { id, projectId: currentProjectId(), path, text, ...version })).version;
        },
        'files.writeBytes': async (path, bytes, options) => {
            // Taken now, so what the extension changes in its array while the pieces go is not what lands. An array over
            // the limit is never copied, so handing over a gigabyte by mistake costs the window nothing.
            const held = bytes.byteLength > EXTENSION_FILE_MAX_BYTES ? null : bytes.slice();
            const scope = callScope();
            const between = stillOn(scope);

            pathInProject(path);

            if (held === null) {
                throw new Refused('limit', fileTooLargeMessage(path));
            }

            const target = await readOnMachine(scope.link, path);

            return inTurnOfByteUploads(async () => {
                // A window that moved, or a load that went, while this waited its turn starts nothing.
                between();

                try {
                    const { uploadId } = await scope.link.request('fs.writeBytesStart', {
                        ...target,
                        size: held.byteLength,
                        ...(options?.replace === true ? { replace: true } : {}),
                        ...(options?.version === undefined ? {} : { expectedVersion: options.version })
                    });

                    await uploadPieces(scope.link, uploadId, held, between);

                    try {
                        between();
                    } catch (e) {
                        void fireAndForget('fs.writeAbort', scope.link.request('fs.writeAbort', { uploadId }));
                        throw e;
                    }

                    const { version } = await scope.link.request('fs.writeCommit', { uploadId });

                    if (version === undefined) {
                        throw new Refused('failed', `The machine named no version for ${path}`);
                    }

                    return version;
                } catch (e) {
                    throw overLimit(e);
                }
            });
        },
        'files.find': async (options = {}) => {
            const { folder, globs, extensions, limit } = options;

            pathInProject(folder ?? '.');

            // Named one by one, so no key of the options stands in for the extension or the project.
            return extensionRequest(callScope().link, 'extension.fileFind', {
                ...(folder === undefined ? {} : { folder }),
                ...(globs === undefined ? {} : { globs }),
                ...(extensions === undefined ? {} : { extensions }),
                ...(limit === undefined ? {} : { limit }),
                id,
                projectId: currentProjectId()
            });
        },
        'files.remove': async (path) => {
            const scope = callScope();

            // Judged first, so a person is asked only about something that can go.
            if ((await checkOnMachine(scope.link, path)).kind === 'missing') {
                throw new Refused('not-found', `${path} is not there`);
            }

            stillOn(scope)();

            const words = { name: basenameOf(path), path, extension: name };
            const asked = await askHost({
                title: i18next.t('shell:extensions.removeFile.title', words),
                body: i18next.t('shell:extensions.removeFile.body', words),
                confirm: i18next.t('shell:extensions.removeFile.confirm'),
                danger: true
            });

            // A yes given in another project, or to a load that went meanwhile, removes nothing.
            stillOn(scope)();

            return asked !== null && (await callMachine(id, 'files.remove', [path])) === true;
        },
        'files.list': async (folder) => {
            const { link } = callScope();
            const list = readInProject(folder);

            assertBoundedFiles(link);

            // Judged on the machine as a read is, so no folder of `.git` or `.ruimte` is listed. A machine before `extension.fileCheck` closes no read there either.
            if (machineAnswers(link.connection, 'extension.fileCheck')) {
                await checkOnMachine(link, folder);
            }

            const { entries, truncated } = await link.request('fs.list', list);

            return {
                entries: entries.map((entry) => ({ path: relativeTo(list.within, entry.path), name: entry.name, kind: entry.kind })),
                truncated: truncated === true
            };
        }
    };
}

/* What of the files only a window has: a listener it calls itself, and an editor to open one in. */
export function fileAreas({ settle, hold, tell, checkOnMachine }: ProjectCallHost): Pick<typeof PublicClient.files, 'watch' | 'open'> {
    return {
        watch: (path, listener) =>
            settle('files.watch', async () => {
                const scope = callScope();
                const folder = projectFolder();
                const { full, kind } = await checkOnMachine(scope.link, path);
                // A file is followed through its folder, as in `server/`: a save that swaps the file in would leave a watch of the file itself behind.
                const watched = kind === 'directory' ? full : dirnameOf(full);
                const changed = (paths: string[] | null): void => tell('files.watch', () => listener({ paths }));

                // Awaited and bound to the real project folder, so a watch that answers is one that exists.
                await scope.link.request('fs.watch', { path: watched, within: folder });

                // On the machine that holds the watch, so a path of the same name on another never wakes it.
                const stopListening = scope.link.on('fs.changed', ({ root, changedPaths }) => {
                    // A watcher above it that could not name every change may have changed it too.
                    if (changedPaths === undefined) {
                        if (root === full || isUnderFolder(full, root) || isUnderFolder(root, full)) {
                            changed(null);
                        }

                        return;
                    }

                    const touched = changedPaths.filter((each) => each === full || isUnderFolder(each, full));

                    if (touched.length > 0) {
                        changed(touched.map((each) => relativeTo(folder, each)));
                    }
                });
                // Counted with every other reader of the folder, so letting go of it leaves the files panel's watch alone.
                const held = folderWatches.watch(scope.endpointId, watched, () => changed(null));
                const stop = (): void => {
                    stopListening();
                    held.release();
                };

                hold(stop);

                return stop;
            }),
        open: (path, at) => {
            assertShape(openAtProblem(at));

            const place = at === undefined ? {} : { line: at.line, ...(at.column === undefined ? {} : { column: at.column }) };

            return settle('files.open', async () => {
                const scope = callScope();
                // A person sees what opens, so the machine judges the real path as for a read, without reading the file.
                const { full, kind } = await checkOnMachine(scope.link, path);

                if (kind !== 'file') {
                    throw new Refused(kind === 'missing' ? 'not-found' : 'refused', `${path} is ${kind === 'missing' ? 'not there' : 'a folder'}`);
                }

                assertScope(scope);

                await openLocatedFile(full, { path: full, directory: false, ...place }, scope.endpointId);
            });
        }
    };
}
