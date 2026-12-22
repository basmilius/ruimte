// How Chromium and Firefox word a failed `import()`, and Vite a style sheet that did not load. Safari names no file.
const FAILED_CHUNK = /^(?:Failed to fetch dynamically imported module|error loading dynamically imported module|Unable to preload CSS for):? (\S+)$/;

/*
 * The chunk of the client's own build that failed to load, without its hash, since the release already names the build.
 * A file outside the root's `assets` gives null: an extension's author names those, so the name may say anything.
 */
export function failedChunk(error: unknown, origin: string): string | null {
    const address = error instanceof Error ? FAILED_CHUNK.exec(error.message)?.[1] : undefined;

    if (address === undefined || !URL.canParse(address, origin)) {
        return null;
    }

    const url = new URL(address, origin);
    const file = /^\/assets\/([\w.-]+)\.(js|css)$/.exec(url.pathname);

    // Not `url.origin`, which is "null" for `app://` in every engine that did not register the scheme, Bun included.
    if (file === null || !url.href.startsWith(`${origin}/`)) {
        return null;
    }

    return `${(file[1] ?? '').replace(/-[\w-]{8}$/, '')}.${file[2]}`;
}
