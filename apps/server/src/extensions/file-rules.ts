/*
 * What `files` of an extension holds a path of the project to, on the machine and in `createTestServer` alike. A path
 * here is relative to the project folder, with `/` between names.
 */

/* A repository's own state at any level, and everything under `.ruimte`, which moves only through a person's save. */
export function isClosedToExtensions(path: string): boolean {
    const segments = path.split('/');

    return segments.includes('.git') || segments[0] === '.ruimte';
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
