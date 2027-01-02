import type { LaunchConfigEntry } from './launches.ts';
import { isSecretReference } from './secrets.ts';
import { isAbsolutePath, pathSeparatorOf } from './stored-path.ts';

/* A path with its `.` and `..` segments resolved and no separator left at the end, except a root's own. */
function collapsed(path: string): string {
    const root = /^(?:[a-zA-Z]:)?[\\/]*/.exec(path)![0];
    const separator = pathSeparatorOf(path);
    const segments: string[] = [];
    for (const segment of path.slice(root.length).split(/[\\/]+/)) {
        if (segment === '..') {
            segments.pop();
        } else if (segment !== '' && segment !== '.') {
            segments.push(segment);
        }
    }
    return root.replace(/[\\/]/g, separator) + segments.join(separator);
}

/*
 * Where a launch runs, absolute: its folder, or the private overlay's when a person set one, relative to the
 * project folder unless it names a root of its own. The daemon starts it there and the client sorts it by it.
 */
export function launchCwdOf(folder: string, launch: Pick<LaunchConfigEntry, 'cwd' | 'overlay'>): string {
    const cwd = (launch.overlay?.cwd ?? launch.cwd ?? '').trim();
    return collapsed(isAbsolutePath(cwd) ? cwd : `${folder}${pathSeparatorOf(folder)}${cwd}`);
}

const ADDRESS_VARIABLE = /\$(?:\{([A-Za-z_]\w*)(?::-([^}]*))?\}|([A-Za-z_]\w*))/g;

/*
 * The address of a launch with the variables it names filled in from the environment it runs with, written as a shell
 * does: `$PORT`, `${PORT}` or `${PORT:-3000}`. A variable nobody set stays as it is written, and so does a secret.
 */
export function launchUrlOf(url: string | undefined, env: Readonly<Record<string, string>>): string | null {
    const written = url?.trim() ?? '';

    if (written === '') {
        return null;
    }

    return written.replace(ADDRESS_VARIABLE, (whole: string, braced?: string, fallback?: string, bare?: string) => {
        const value = env[braced ?? bare ?? ''];

        return value === undefined || value === '' || isSecretReference(value) ? (fallback ?? whole) : value;
    });
}

/* The address a launch has in the project folder, where the private overlay goes over its own environment. */
export function launchAddressOf(launch: Pick<LaunchConfigEntry, 'url' | 'env' | 'overlay'>): string | null {
    return launchUrlOf(launch.url, { ...launch.env, ...launch.overlay?.env });
}

/* What a launch lacks before it can start anything: the launches of a group, or the command of the rest. */
export function launchGap(launch: Pick<LaunchConfigEntry, 'kind' | 'command' | 'launches'>): 'members' | 'command' | null {
    if (launch.kind === 'group') {
        return (launch.launches ?? []).length === 0 ? 'members' : null;
    }
    return (launch.command ?? '').trim() === '' ? 'command' : null;
}
