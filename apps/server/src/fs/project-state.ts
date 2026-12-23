/*
 * The names in a path, spelled as the file system takes them: in any case, since `.GIT` is `.git` on a volume that ignores
 * it, and on Windows without a stream, the dots and spaces it drops from an end, and the short names `.git` and `.ruimte` get.
 */
function namesIn(path: string, platform: NodeJS.Platform): string[] {
    const names = path.toLowerCase().split('/');

    if (platform !== 'win32') {
        return names;
    }

    return names.map((name) =>
        name
            .split(':', 1)[0]!
            .replace(/(?<=[^. ])[. ]+$/, '')
            .replace(/^(git|ruimte)~\d+$/, '.$1')
    );
}

/* A repository's own state, at any level of a path with `/` between names. */
export function isGitState(path: string, platform: NodeJS.Platform = process.platform): boolean {
    return namesIn(path, platform).includes('.git');
}

/* The same and everything under a `.ruimte`, at any level: a repository or a project may hold several projects. */
export function isRepositoryState(path: string, platform: NodeJS.Platform = process.platform): boolean {
    return isGitState(path, platform) || namesIn(path, platform).includes('.ruimte');
}
