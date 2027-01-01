import { extensionProjectPath } from '@ruimte/contracts';
import { basenameOf } from '@/paths/file-path';
import { useProject } from '@/state/project';
import { extensionOf } from '@/surface/panels/file-kind';
import type { FileInfo } from '../../../../packages/extension/client';

export function fileInfoOf(absolutePath: string, folder: string | null): FileInfo {
    const name = basenameOf(absolutePath);

    return { path: pathInFolder(absolutePath, folder), absolutePath, name, extension: extensionOf(name) };
}

/* As every call of the API takes and answers a path: relative to the project folder, with `/`. Null outside it. */
function pathInFolder(path: string, folder: string | null): string | null {
    const root = folder === null ? null : extensionProjectPath(folder, '.');
    const full = folder === null ? null : extensionProjectPath(folder, path);

    // By length rather than by text, since a Windows machine names one folder in more than one case.
    return root === null || full === null
        ? null
        : full
              .slice(root.length)
              .split(/[\\/]/)
              .filter((part) => part !== '')
              .join('/');
}

/* A checkout as the calls of `git` name its repository, or null for one that is no part of the project folder. */
export function repositoryPathOf(checkout: string, folder: string | null): string | null {
    // The project may be a folder of a larger repository, which its own folder names.
    const holdsProject = folder !== null && extensionProjectPath(checkout, folder) !== null;

    return holdsProject ? '.' : pathInFolder(checkout, folder);
}

/* A file on the machine in front, by its absolute path, as something of an extension is told of it. */
export function useFileInfo(absolutePath: string): FileInfo {
    return fileInfoOf(
        absolutePath,
        useProject((state) => state.current?.folder ?? null)
    );
}
