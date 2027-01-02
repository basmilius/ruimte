/*
 * The files of a world whose machine is played: the client host's, and the machine's own behind a scenario that needs no
 * disk. It answers what a scenario asks and nothing else; `project-files.test.ts` holds the rules of the real one. A path
 * here is relative to the project folder, which is `''`.
 */
import { EXTENSION_FIND_DEFAULT_LIMIT } from '@ruimte/contracts/extension-client';
import { findsFile, gitPathsRefusal, isClosedToExtensions } from '../../../../apps/server/src/extensions/file-rules';
import type * as Project from '../../../../packages/extension/project';

export type Refuse = (code: Project.ExtensionErrorCode, message: string) => Error;

export interface WorldFiles {
    kindOf(path: string): 'file' | 'directory' | 'missing';
    read(path: string): { bytes: Uint8Array; version: string };
    /* Answers the version it wrote. A file that is there takes `replace`, or the version it was read at. */
    write(path: string, bytes: Uint8Array, options: { replace?: boolean | undefined; version?: string | undefined }): string;
    /* A write of someone else, which no rule of an extension holds. */
    put(path: string, bytes: Uint8Array): string;
    list(folder: string): Project.FileEntry[];
    find(folder: string, options: Omit<Project.FindFiles, 'folder'>): Project.FoundFiles;
    search(text: string, folder: string): Project.FoundText;
    createFolder(path: string): void;
    rename(path: string, to: string): void;
    remove(path: string): void;
}

/* Holds the files a git call reads or puts in the index as the machine does by their names. `project-git.integration.test.ts` holds the links on a disk. */
export function assertOpenToGit(folder: string, paths: readonly string[], refuse: Refuse): void {
    const refused = gitPathsRefusal(folder, paths);

    if (refused !== null) {
        throw refuse(refused.code, refused.message);
    }
}

export function worldFiles(files: Map<string, Uint8Array>, refuse: Refuse, changed: (path: string) => void = () => undefined): WorldFiles {
    const folders = new Set<string>();
    // Moves with every write, so a version is the count of writes a file has seen.
    const versions = new Map<string, number>();
    const readable = (path: string): string => {
        if (isClosedToExtensions(path)) {
            throw refuse('refused', `${path} is the state of a repository or of Ruimte, which no extension reads or writes`);
        }

        return path;
    };
    const versionOf = (path: string): string => String(versions.get(path) ?? 0);
    const kindOf = (path: string): 'file' | 'directory' | 'missing' => {
        if (files.has(readable(path))) {
            return 'file';
        }

        const inside = path === '' ? '' : `${path}/`;

        return path === '' || folders.has(path) || [...files.keys(), ...folders].some((each) => each.startsWith(inside)) ? 'directory' : 'missing';
    };
    const put = (path: string, bytes: Uint8Array): string => {
        files.set(path, bytes);
        versions.set(path, (versions.get(path) ?? 0) + 1);
        changed(path);

        return versionOf(path);
    };
    const move = (path: string, to: string | null): void => {
        if (kindOf(path) === 'missing') {
            throw refuse('not-found', `${path} is not there`);
        }

        const held = [...files.keys()].find((each) => each.startsWith(`${path}/`) && isClosedToExtensions(each));

        if (held !== undefined) {
            throw refuse('refused', `${path} holds ${held}, the state of a repository or of Ruimte, which no extension moves or removes`);
        }

        if (to !== null && kindOf(to) !== 'missing') {
            throw refuse('exists', `${to} is there already`);
        }

        for (const [each, contents] of [...files]) {
            if (each === path || each.startsWith(`${path}/`)) {
                files.delete(each);

                if (to !== null) {
                    files.set(`${to}${each.slice(path.length)}`, contents);
                }
            }
        }

        if (folders.delete(path) && to !== null) {
            folders.add(to);
        }
    };

    return {
        kindOf,
        read(path) {
            const bytes = files.get(readable(path));

            if (bytes === undefined) {
                throw refuse('not-found', `No file ${path} in the project`);
            }

            return { bytes, version: versionOf(path) };
        },
        write(path, bytes, { replace, version }) {
            const there = files.has(readable(path));

            if (version !== undefined && (!there || versionOf(path) !== version)) {
                throw refuse('conflict', 'That file changed since it was read');
            }

            if (there && version === undefined && replace !== true) {
                throw refuse('exists', `${path} is there already`);
            }

            return put(path, bytes);
        },
        put,
        list(folder) {
            const under = readable(folder) === '' ? '' : `${folder}/`;
            const names = new Map<string, 'file' | 'directory'>();

            for (const path of [...files.keys()].filter((each) => each.startsWith(under))) {
                const [name, ...deeper] = path.slice(under.length).split('/') as [string, ...string[]];

                names.set(name, deeper.length === 0 ? 'file' : 'directory');
            }

            return [...names]
                .toSorted(([left, leftKind], [right, rightKind]) => (leftKind === rightKind ? left.localeCompare(right) : leftKind === 'directory' ? -1 : 1))
                .map(([name, kind]) => ({ path: `${under}${name}`, name, kind }));
        },
        find(folder, { globs, extensions, limit = EXTENSION_FIND_DEFAULT_LIMIT }) {
            const matched = [...files.keys()].filter(findsFile({ folder: readable(folder), globs, extensions })).sort();

            return { paths: matched.slice(0, limit), truncated: matched.length > limit };
        },
        search: (text, folder) => {
            const found = findsFile({ folder: readable(folder) });
            const matches = [...files]
                .filter(([path]) => found(path))
                .toSorted(([left], [right]) => left.localeCompare(right))
                .flatMap(([path, contents]) =>
                    new TextDecoder()
                        .decode(contents)
                        .split('\n')
                        .flatMap((line, index) => {
                            const at = line.toLowerCase().indexOf(text.toLowerCase());

                            return at < 0 ? [] : [{ path, line: index + 1, column: at + 1, length: text.length, text: line }];
                        })
                );

            return { matches, truncated: false };
        },
        createFolder(path) {
            if (kindOf(path) !== 'missing') {
                throw refuse('exists', `${path} is there already`);
            }

            folders.add(path);
        },
        rename: move,
        remove: (path) => move(path, null)
    };
}
