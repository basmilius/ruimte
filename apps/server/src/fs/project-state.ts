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

/* A repository's own state and everything under `.ruimte`, of a path relative to the project folder. */
export function isProjectState(path: string, platform: NodeJS.Platform = process.platform): boolean {
    return isGitState(path, platform) || namesIn(path, platform)[0] === '.ruimte';
}

/* The same with a `.ruimte` at any level, for a path of a repository: it may hold several projects, or start above this one. */
export function isRepositoryState(path: string, platform: NodeJS.Platform = process.platform): boolean {
    return isGitState(path, platform) || namesIn(path, platform).includes('.ruimte');
}
