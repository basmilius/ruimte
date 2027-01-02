import { extensionProjectPath } from '@ruimte/contracts/extension-client';
import { isGitState, isRepositoryState } from '../fs/project-state.ts';
import type { Refusal } from './policy.ts';

/*
 * What `files` and `git` of an extension hold a path of the project to, on the machine and in `createTestServer` alike. A
 * path here is relative to the project folder, with `/` between names.
 */

/*
 * What git keeps for itself and what is under `.ruimte`, which moves only through a person's save. At every level, since a
 * folder of the project may be a repository or a project of its own.
 */
export function isClosedToExtensions(path: string): boolean {
    return isRepositoryState(path);
}

/* Why a folder with something closed in it neither moves nor goes: it would take that along. `held` is what was found in it. */
export function heldStateRefusal(path: string, held: string): Refusal {
    return { code: 'refused', message: `${path} holds ${held}, the state of a repository or of Ruimte, which no extension moves or removes` };
}

/* The state of Ruimte, wherever a folder a git call names holds it, as pathspecs. Git never hands out its own. */
export const CLOSED_TO_GIT_CALLS: readonly string[] = [':(exclude,glob,icase)**/.ruimte', ':(exclude,glob,icase)**/.ruimte/**'];

/* Why a git call takes no such path at all. */
export function gitPathRefusal(path: string): Refusal | null {
    return isGitState(path) ? { code: 'refused', message: `${path} is the state of a repository, which no extension reads or writes` } : null;
}

/*
 * Why the contents of a path stay closed to a git call, and with them its place in the index. A repository may start above
 * the project, so git names files that `files` never reaches, and it may hold the state of another project.
 */
export function gitContentsRefusal(path: string): Refusal | null {
    if (isRepositoryState(path)) {
        return { code: 'refused', message: `${path} is the state of a repository or of Ruimte, which no extension reads or writes` };
    }

    return path === '..' || path.startsWith('../')
        ? { code: 'outside-project', message: `${path} is outside the project folder, so its contents stay there` }
        : null;
}

/* The first refusal among paths a git call was given, by their names alone: what a world without a disk can hold them to. */
export function gitPathsRefusal(folder: string, paths: readonly string[], judge: (path: string) => Refusal | null = gitContentsRefusal): Refusal | null {
    for (const path of paths) {
        const full = extensionProjectPath(folder, path);
        const named = full === null ? `../${path}` : full.slice(folder.length).replace(/^[\\/]+/, '');
        const refused = judge(named.replaceAll('\\', '/'));

        if (refused !== null) {
            return refused;
        }
    }

    return null;
}

/* A file as a diff over a whole repository tells of it: its name and its counts always, its text only where the contents are open. */
export function heldDiff<File extends { path: string; diff: string }>(file: File): File {
    return gitContentsRefusal(file.path) === null ? file : { ...file, diff: '' };
}

/* Whether a file `files.find` answers: under `folder` (`''` for the project folder), with one of the ends and matching one of the globs. */
export function findsFile(options: {
    folder: string;
    globs?: readonly string[] | undefined;
    extensions?: readonly string[] | undefined;
}): (path: string) => boolean {
    const patterns = options.globs?.map((glob) => new Bun.Glob(glob));
    const under = options.folder === '' ? '' : `${options.folder}/`;

    return (path) =>
        path.startsWith(under) &&
        !isClosedToExtensions(path) &&
        // A client from before the API took them without the dot still sends one, which the machine takes too.
        (options.extensions === undefined || options.extensions.some((end) => path.endsWith(`.${end.replace(/^\./, '')}`))) &&
        (patterns === undefined || patterns.some((pattern) => pattern.match(path)));
}
