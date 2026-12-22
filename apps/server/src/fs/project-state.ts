/*
 * A repository's own state at any level, and everything under `.ruimte`, of a path relative to the project folder with
 * `/` between names. In any case, since `.GIT` is `.git` on a volume that ignores it.
 */
export function isProjectState(path: string): boolean {
    const segments = path.toLowerCase().split('/');

    return segments.includes('.git') || segments[0] === '.ruimte';
}
