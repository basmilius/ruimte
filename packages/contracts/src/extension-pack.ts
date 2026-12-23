import { bytesOfBase64 } from './base64.ts';
import { earlierApiPreviewRefusal, EXTENSION_API_VERSION, extensionApiText, supportsExtensionApi } from './extension-api.ts';
import { extensionPermissionProblems } from './extension-permissions.ts';
import { extensionProvidesProblems, proposedRefusal } from './extension-providers.ts';
import { clashingPackPath, ExtensionManifestSchema, ExtensionPackSchema, isSafePackPath, type ExtensionManifest } from './extension.ts';

const TOO_LARGE_MESSAGE = 'This pack unpacks to more than an extension may hold';

export type ExtensionPackProblemCode = 'pack-unreadable' | 'pack-manifest' | 'pack-api' | 'pack-path';

export interface ExtensionPackProblem {
    code: ExtensionPackProblemCode;
    message: string;
}

/* What a gunzip throws once a pack inflates past `EXTENSION_PACK_MAX_UNPACKED_BYTES`; Node's `maxOutputLength` throws its own code for it. */
export class PackTooLargeError extends Error {
    constructor() {
        super(TOO_LARGE_MESSAGE);
    }
}

/* The gunzip of the runtime that reads the pack, capped at `EXTENSION_PACK_MAX_UNPACKED_BYTES`: Node's `gunzipSync`, a browser's `DecompressionStream`. */
export type PackGunzip = (bytes: Uint8Array) => Uint8Array | Promise<Uint8Array>;

export type ExtensionPackReading =
    | {
          ok: true;
          manifest: ExtensionManifest;
          // Every file of the pack by its path, in base64 as the pack holds it.
          files: Readonly<Record<string, string>>;
      }
    | ({ ok: false } & ExtensionPackProblem);

/* How a refusal of another API version reads where the check runs: the build, the machine and the shell each word it. */
export type ApiRefusal = (manifest: ExtensionManifest) => string;

const THIS_RUIMTE: ApiRefusal = (manifest) => `${manifest.id} needs API ${extensionApiText(manifest.api)}; this Ruimte has ${EXTENSION_API_VERSION}`;

interface ManifestWords {
    /* What a refusal of the permissions names; the extension's id by default. */
    subject?: string;
    refusesApi?: ApiRefusal;
}

/*
 * What a manifest must meet wherever it comes from: an API this Ruimte has (`supportsExtensionApi`), permissions it
 * knows, and a `provides` and `proposed` that hold together. Only the API is checked again when it loads; the rest is
 * refused when it comes in, so one already installed keeps working on a Ruimte that knows less.
 */
export function extensionManifestProblem(manifest: ExtensionManifest, words: ManifestWords = {}): ExtensionPackProblem | null {
    const { subject = manifest.id, refusesApi = THIS_RUIMTE } = words;

    if (typeof manifest.api === 'number') {
        return { code: 'pack-api', message: earlierApiPreviewRefusal(manifest.name) };
    }

    if (!supportsExtensionApi(manifest.api)) {
        return { code: 'pack-api', message: refusesApi(manifest) };
    }

    const problems = [...extensionPermissionProblems(manifest.permissions), ...extensionProvidesProblems(manifest)];

    return problems.length > 0 ? { code: 'pack-manifest', message: `${subject}: ${problems.join('; ')}` } : null;
}

function utf8Of(base64: string): string {
    return new TextDecoder().decode(bytesOfBase64(base64));
}

const UNREADABLE: ExtensionPackReading = { ok: false, code: 'pack-unreadable', message: 'This is not an extension pack' };
const TOO_LARGE: ExtensionPackReading = { ok: false, code: 'pack-unreadable', message: TOO_LARGE_MESSAGE };

function unreadable(e: unknown): ExtensionPackReading {
    return e instanceof PackTooLargeError || (e as { code?: unknown } | null)?.code === 'ERR_BUFFER_TOO_LARGE' ? TOO_LARGE : UNREADABLE;
}

function readUnzipped(unzipped: Uint8Array, refusesApi: ApiRefusal): ExtensionPackReading {
    let parsed: unknown;

    try {
        parsed = JSON.parse(new TextDecoder().decode(unzipped));
    } catch {
        return UNREADABLE;
    }

    const pack = ExtensionPackSchema.safeParse(parsed);

    if (!pack.success) {
        return UNREADABLE;
    }

    const outside = Object.keys(pack.data.files).find((path) => !isSafePackPath(path));

    if (outside !== undefined) {
        return { ok: false, code: 'pack-path', message: `The pack names a path outside itself: ${outside}` };
    }

    const clash = clashingPackPath(Object.keys(pack.data.files));

    if (clash !== null) {
        return { ok: false, code: 'pack-path', message: `The pack names ${clash} twice, in another case` };
    }

    const raw = pack.data.files['manifest.json'];
    let json: unknown;

    try {
        json = raw === undefined ? undefined : JSON.parse(utf8Of(raw));
    } catch {
        json = undefined;
    }

    const manifest = ExtensionManifestSchema.safeParse(json);

    if (!manifest.success) {
        return { ok: false, code: 'pack-manifest', message: 'The pack has no valid manifest.json' };
    }

    const problem = extensionManifestProblem(manifest.data, { refusesApi });

    if (problem !== null) {
        return { ok: false, ...problem };
    }

    // A pack is read to install it, and what a person installed never runs a proposed part.
    const proposed = proposedRefusal(manifest.data, 'installed');

    return proposed === null ? { ok: true, manifest: manifest.data, files: pack.data.files } : { ok: false, code: 'pack-manifest', message: proposed };
}

/*
 * A `.rex` read whole before anything of it is used or written: gunzip, the JSON of the pack, paths that stay inside
 * their folder, a valid `manifest.json`, and the checks of `extensionManifestProblem`. A gunzip that answers at once
 * gives the reading at once, so a caller that queues its change after it keeps its place in line.
 */
export function readExtensionPack(bytes: Uint8Array, gunzip: (bytes: Uint8Array) => Uint8Array, refusesApi?: ApiRefusal): ExtensionPackReading;
export function readExtensionPack(
    bytes: Uint8Array,
    gunzip: (bytes: Uint8Array) => Promise<Uint8Array>,
    refusesApi?: ApiRefusal
): Promise<ExtensionPackReading>;
export function readExtensionPack(
    bytes: Uint8Array,
    gunzip: PackGunzip,
    refusesApi: ApiRefusal = THIS_RUIMTE
): ExtensionPackReading | Promise<ExtensionPackReading> {
    try {
        const unzipped = gunzip(bytes);

        return unzipped instanceof Uint8Array ? readUnzipped(unzipped, refusesApi) : unzipped.then((read) => readUnzipped(read, refusesApi), unreadable);
    } catch (e) {
        return unreadable(e);
    }
}
