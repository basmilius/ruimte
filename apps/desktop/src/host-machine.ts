import { join } from 'node:path';
import { ExtensionManifestSchema, MACHINE_BUILT_IN_MANIFESTS, needsHost } from '@ruimte/contracts';
import type { HostConnection } from '@ruimte/desktop-bridge';
import { EXTENSION_STORE } from '@ruimte/service/home';

/*
 * The quiet machine of an app in machine mode `none`: a daemon of this app in the host role (`--host-role`), with a
 * home of its own under `userData`, for the extensions that need a machine on this computer. It runs as a child of the
 * app and ends with it: it holds nothing a person comes back to, so a background service would only keep a machine
 * up that nobody reaches, and a child needs no definition in launchd, systemd or the Task Scheduler.
 */

/* What the app reads a file of the host's home with; null for one that is not there or cannot be read. */
type ReadText = (path: string) => Promise<string | null>;

function parsed(text: string | null): unknown {
    if (text === null) {
        return null;
    }

    try {
        return JSON.parse(text);
    } catch {
        return null;
    }
}

function strings(value: unknown): string[] {
    return Array.isArray(value) ? value.filter((each): each is string => typeof each === 'string') : [];
}

async function manifestIn(folder: string, read: ReadText): Promise<ReturnType<typeof ExtensionManifestSchema.parse> | null> {
    const manifest = ExtensionManifestSchema.safeParse(parsed(await read(join(folder, 'manifest.json'))));

    return manifest.success ? manifest.data : null;
}

/*
 * Whether an extension on the host needs it, read from what its store keeps on disk so the host does not have to run
 * to say: one that is on and lists a provider of `HOST_PROVIDER_KINDS`. A dev link is read as the daemon reads it, in
 * place of what is installed or built in under the same id, and may use a proposed part; an installed one may not. A
 * built-in of the machine comes from the manifests the daemon carries (`MACHINE_BUILT_IN_MANIFESTS`) and is on unless
 * a person turned it off there.
 */
export async function hostNeeded(home: string, read: ReadText, builtIns: readonly unknown[] = MACHINE_BUILT_IN_MANIFESTS): Promise<boolean> {
    const root = join(home, EXTENSION_STORE.folder);
    const links = parsed(await read(join(root, EXTENSION_STORE.links)));
    const linked =
        typeof links === 'object' && links !== null ? Object.entries(links).filter((entry): entry is [string, string] => typeof entry[1] === 'string') : [];
    const off = strings(parsed(await read(join(root, EXTENSION_STORE.linksOff))));

    for (const [id, folder] of linked) {
        const manifest = off.includes(id) ? null : await manifestIn(folder, read);

        if (manifest !== null && needsHost(manifest, true)) {
            return true;
        }
    }

    const builtInsOff = strings(parsed(await read(join(root, EXTENSION_STORE.builtInsOff))));

    for (const builtIn of builtIns) {
        const manifest = ExtensionManifestSchema.safeParse(builtIn);

        if (manifest.success && !builtInsOff.includes(manifest.data.id) && !linked.some(([id]) => id === manifest.data.id) && needsHost(manifest.data, true)) {
            return true;
        }
    }

    for (const id of strings(parsed(await read(join(root, EXTENSION_STORE.installed))))) {
        const current = parsed(await read(join(root, id, EXTENSION_STORE.current))) as { hash?: unknown; enabled?: unknown } | null;

        if (linked.some(([each]) => each === id) || current?.enabled !== true || typeof current.hash !== 'string') {
            continue;
        }

        const manifest = await manifestIn(join(root, id, EXTENSION_STORE.versions, current.hash), read);

        if (manifest !== null && needsHost(manifest, false)) {
            return true;
        }
    }

    return false;
}

/* A daemon the app started, as far as the host needs one. */
export interface HostChild {
    kill(): void;
    /* Resolves when it ended, for whatever reason. */
    readonly exited: Promise<void>;
}

export interface HostMachineDeps {
    port: number;
    /* What the start needs first, such as the PATH of the person's login shell for a packaged app. */
    prepare(): Promise<void>;
    /* Starts the daemon in the host role on `port`, with its home. */
    spawn(): HostChild;
    /* Resolves once the port answers as a daemon that finished starting; rejects when it does not in time. */
    waitForHealth(): Promise<void>;
    /* Whether something answers on the port at all, before the app starts one there. */
    answers(): Promise<boolean>;
    /* The host's local secret, once whatever answers the port proved it holds it; null when it did not. */
    provenSecret(): Promise<string | null>;
    needed(): Promise<boolean>;
}

export interface HostMachine {
    /* The host while it runs and proved itself; null while it does not. */
    connection(): HostConnection | null;
    /* Brings the host up when it does not run, once for every caller that asks meanwhile. */
    start(): Promise<HostConnection>;
    /* At the app's start: brings the host up only when an extension on it needs it. */
    startIfNeeded(): Promise<void>;
    /* Ends a host this app started, as the app quits. */
    stop(): void;
}

export function createHostMachine(deps: HostMachineDeps): HostMachine {
    let connection: HostConnection | null = null;
    let starting: Promise<HostConnection> | null = null;
    let child: HostChild | null = null;
    const url = `http://127.0.0.1:${deps.port}`;

    const prove = async (): Promise<HostConnection> => {
        const secret = await deps.provenSecret();

        if (secret === null) {
            throw new Error(`Another program answers on port ${deps.port}, so the app cannot run its extensions on this computer.`);
        }

        return { url, secret };
    };

    const bringUp = async (): Promise<HostConnection> => {
        // A host an earlier run of the app left behind, which proves it holds the secret of this home, is this one.
        if (await deps.answers()) {
            return prove();
        }

        await deps.prepare();

        const started = deps.spawn();

        child = started;
        void started.exited.then(() => {
            if (child === started) {
                child = null;
                connection = null;
            }
        });
        await deps.waitForHealth();

        return prove();
    };

    const start = (): Promise<HostConnection> => {
        if (connection !== null) {
            return Promise.resolve(connection);
        }

        starting ??= bringUp().then(
            (up) => {
                connection = up;
                starting = null;

                return up;
            },
            (e: unknown) => {
                starting = null;
                child?.kill();

                throw e;
            }
        );

        return starting;
    };

    return {
        connection: () => connection,
        start,
        async startIfNeeded() {
            if (await deps.needed()) {
                await start();
            }
        },
        stop() {
            connection = null;
            child?.kill();
            child = null;
        }
    };
}
