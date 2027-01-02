import { isPathBelow } from '@ruimte/contracts';

/* The last segment of a path, whichever separator the daemon's machine uses. */
export function basenameOf(path: string): string {
    return path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
}

/* `.env`, `.env.local`, `app/.env.production`: what a project almost always needs to run and never commits. */
export function isEnvFile(path: string): boolean {
    return basenameOf(path).startsWith('.env');
}

/* Whether `path` is `folder` or something in it, however many separators `path` ends with. */
export function isInFolder(path: string, folder: string): boolean {
    const trimmed = path.replace(/[/\\]+$/, '');

    return trimmed === folder || isPathBelow(folder, trimmed);
}

/* The folder a path sits in, which is what `fs.changed` names when something in it moves. */
export function dirnameOf(path: string): string {
    const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
    return cut > 0 ? path.slice(0, cut) : path.slice(0, cut + 1);
}
