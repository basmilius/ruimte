import { sep } from 'node:path';

/* A path of this machine with forward slashes, the form a project file and the wire hold on every machine. */
export function toPosix(path: string): string {
    return path.split(sep).join('/');
}
