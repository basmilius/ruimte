/*
 * The files of a world whose machine is played: the client host's, and the machine's own behind a scenario that needs no
 * disk. It answers what a scenario asks and nothing else; `project-files.test.ts` holds the rules of the real one.
 */
import { isProjectState } from '../../../../apps/server/src/fs/project-state';
import type * as Project from '../../../../packages/extension/project';

export type Refuse = (code: Project.ExtensionErrorCode, message: string) => Error;

export interface WorldFiles {
    kindOf(path: string): 'file' | 'directory' | 'missing';
    search(text: string): Project.FoundText;
    createFolder(path: string): void;
    rename(path: string, to: string): void;
    remove(path: string): void;
}

export function worldFiles(files: Map<string, Uint8Array>, refuse: Refuse): WorldFiles {
    const folders = new Set<string>();
    const readable = (path: string): string => {
        if (isProjectState(path)) {
            throw refuse('refused', `${path} is the state of a repository or of Ruimte, which no extension reads or writes`);
        }

        return path;
    };
    const kindOf = (path: string): 'file' | 'directory' | 'missing' => {
        if (files.has(readable(path))) {
            return 'file';
        }

        const inside = path === '' ? '' : `${path}/`;

        return path === '' || folders.has(path) || [...files.keys(), ...folders].some((each) => each.startsWith(inside)) ? 'directory' : 'missing';
    };
    const move = (path: string, to: string | null): void => {
        if (kindOf(path) === 'missing') {
            throw refuse('not-found', `${path} is not there`);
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
        search: (text) => ({
            matches: [...files]
                .filter(([path]) => !isProjectState(path))
                .toSorted(([left], [right]) => left.localeCompare(right))
                .flatMap(([path, contents]) =>
                    new TextDecoder()
                        .decode(contents)
                        .split('\n')
                        .flatMap((line, index) => {
                            const at = line.toLowerCase().indexOf(text.toLowerCase());

                            return at < 0 ? [] : [{ path, line: index + 1, column: at + 1, length: text.length, text: line }];
                        })
                ),
            truncated: false
        }),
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
