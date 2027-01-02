/*
 * How the keys an extension keeps on a machine share one file, held the same by the machine, the process of `server/`, the
 * client and the test hosts. Nothing here imports zod, so the runtime of `server/` carries it.
 */

export const EXTENSION_KEY_MAX = 256;
// Every write rewrites the file whole and sends the value to every client, so one value is no larger than a frame carries with ease.
export const EXTENSION_VALUE_MAX_BYTES = 4 * 1024 * 1024;
export const EXTENSION_STORAGE_MAX_BYTES = 32 * 1024 * 1024;

const PROJECT = 'project:';
const SETTING = 'setting:';
// A dot, since a project's setting came before the settings of a machine and is on disk that way.
const PROJECT_SETTING = 'setting.';

/* Before each key of the `project` scope. */
export function projectKeyPrefix(projectId: string): string {
    return `${PROJECT}${projectId}:`;
}

/* The key a project's setting of an extension is kept under in what that extension stores on the machine, which `server/` reads too. */
export function projectSettingKey(projectId: string, key: string): string {
    return `${projectKeyPrefix(projectId)}${PROJECT_SETTING}${key}`;
}

/* The key a field of `defineExtensionSettings` with the `machine` scope is kept under. */
export function machineSettingKey(key: string): string {
    return `${SETTING}${key}`;
}

/* The field a key of the machine holds the setting of, or null for a key that is no setting. */
export function machineSettingOf(key: string): string | null {
    return key.startsWith(SETTING) ? key.slice(SETTING.length) : null;
}

/* The keys an extension reads in a scope, of all it keeps on the machine: what its settings hold is no key of its own. */
export function extensionKeysIn(keys: readonly string[], projectId: string | null): string[] {
    if (projectId === null) {
        return keys.filter((key) => !key.startsWith(PROJECT) && !key.startsWith(SETTING)).toSorted();
    }

    const prefix = projectKeyPrefix(projectId);

    return keys
        .flatMap((key) => (key.startsWith(prefix) ? [key.slice(prefix.length)] : []))
        .filter((key) => !key.startsWith(PROJECT_SETTING))
        .toSorted();
}

/* Why a key is none an extension names, or null. It is the extension's own mistake, so whoever finds it throws. */
export function storageKeyProblem(call: string, key: unknown): string | null {
    if (typeof key !== 'string' || key === '') {
        return `${call} takes a key, such as 'drafts'`;
    }

    if (key.length > EXTENSION_KEY_MAX) {
        return `${call}: the key is at most ${EXTENSION_KEY_MAX} characters`;
    }

    // The settings of a project start this way within it, and the other two on the machine as a whole.
    return [PROJECT, SETTING, PROJECT_SETTING].some((taken) => key.startsWith(taken))
        ? `${call}: a key starts with none of project:, setting: and setting., which Ruimte keeps its own under`
        : null;
}

/* As `storageKeyProblem`, for a store to call before it does anything. */
export function assertStorageKey(call: string, key: unknown): void {
    const problem = storageKeyProblem(call, key);

    if (problem !== null) {
        throw new TypeError(problem);
    }
}

function megabytes(bytes: number): string {
    return `${bytes / (1024 * 1024)} MB`;
}

function bytesOf(value: unknown): number {
    return new TextEncoder().encode(JSON.stringify(value) ?? '').byteLength;
}

/* Why a value is more than one key holds on a machine, or null. */
export function storedValueProblem(value: unknown): string | null {
    return bytesOf(value) > EXTENSION_VALUE_MAX_BYTES ? `The value of one key is at most ${megabytes(EXTENSION_VALUE_MAX_BYTES)} as JSON` : null;
}

/* Why everything an extension keeps, as its file holds it, is more than a machine keeps for one, or null. */
export function storedTextProblem(text: string): string | null {
    // Cheaper than encoding it, and no text has fewer bytes than characters or more than three for each.
    const fits = text.length * 3 <= EXTENSION_STORAGE_MAX_BYTES;

    return fits || new TextEncoder().encode(text).byteLength <= EXTENSION_STORAGE_MAX_BYTES
        ? null
        : `Everything one extension keeps on a machine is at most ${megabytes(EXTENSION_STORAGE_MAX_BYTES)} as JSON`;
}

/* Written the same whatever order an object got its keys in, since a machine and a client may differ in that. */
function canonical(value: unknown): unknown {
    if (Array.isArray(value)) {
        return value.map(canonical);
    }

    if (typeof value !== 'object' || value === null) {
        return value;
    }

    return Object.fromEntries(
        Object.entries(value)
            .toSorted(([left], [right]) => (left < right ? -1 : 1))
            .map(([key, held]) => [key, canonical(held)])
    );
}

/*
 * The `version` of a node's data: a digest of what it says, so a client and the machine name the same data alike without
 * anything of it on disk. Two 32-bit sums, which tells an edit apart and guards against nobody.
 */
export function nodeDataVersion(data: unknown): string {
    const text = JSON.stringify(canonical(data ?? null)) ?? 'null';
    let first = 0xdeadbeef;
    let second = 0x41c6ce57;

    for (let index = 0; index < text.length; index += 1) {
        const code = text.charCodeAt(index);

        // A product only carries upward, so the high half is folded back or the low bits would count little more than parity.
        first = Math.imul(first ^ code, 2654435761);
        first ^= first >>> 16;
        second = Math.imul(second ^ code, 1597334677);
        second ^= second >>> 15;
    }

    return `${(first >>> 0).toString(16)}-${(second >>> 0).toString(16)}-${text.length.toString(16)}`;
}

/* Why a write that names a version is a `conflict`, or null when the node still holds the data that version was read of. */
export function nodeDataConflict(nodeId: string, data: unknown, version: string | undefined): string | null {
    return version === undefined || version === nodeDataVersion(data) ? null : `The data of ${nodeId} changed since version ${version} was read`;
}
