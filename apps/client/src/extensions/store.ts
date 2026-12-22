import {
    EXTENSION_ICON_PATH,
    EXTENSION_PACK_MAX_UNPACKED_BYTES,
    PackTooLargeError,
    parseExtensionWords,
    readExtensionPack,
    type ExtensionManifest,
    type ExtensionWords
} from '@ruimte/contracts';
import { EXTENSION_STORE_PUBLIC_KEY, extensionStoreMessage, ExtensionStoreIndexSchema, type ExtensionStoreEntry } from '@ruimte/pulsar';
import { verifySignature } from '@ruimte/pulsar/verify-web';
import { desktop } from '@/desktop/bridge';
import { useInstalledExtensions } from '@/extensions/installed';
import { syncExtensions } from '@/extensions/loader';
import { extensionRequest } from '@/extensions/machine-request';
import { currentEndpointId } from '@/state/current-endpoint';
import { hasQuietHost } from '@/state/local-machine';
import { machineTransport, TransportError, type Transport } from '@/transport';
import { machineAnswers } from '@/transport/features';
import { startHostLink } from '@/transport/host-transport';

const STORE_BASE = 'https://cdn.jsdelivr.net/gh/ruimte-app/extensions@main/';

export type { ExtensionStoreEntry };

export type StoreAnswer = { kind: 'entries'; entries: readonly ExtensionStoreEntry[] } | { kind: 'unavailable' } | { kind: 'closed' };

/* The store opens once its key ships; until then a person installs what someone shared as a `.rex`. */
export function storeIsOpen(): boolean {
    return EXTENSION_STORE_PUBLIC_KEY !== '';
}

/* A signature over the whole index is what ties every hash in it to the store, wherever the bytes came from. */
export async function readStore(fetcher: typeof fetch = fetch): Promise<StoreAnswer> {
    if (!storeIsOpen()) {
        return { kind: 'closed' };
    }

    try {
        const [index, signature] = await Promise.all([fetcher(`${STORE_BASE}index.json`), fetcher(`${STORE_BASE}index.sig`)]);

        if (!index.ok || !signature.ok) {
            return { kind: 'unavailable' };
        }

        const text = await index.text();
        const verified = await verifySignature(EXTENSION_STORE_PUBLIC_KEY, extensionStoreMessage(text), (await signature.text()).trim());

        return verified ? { kind: 'entries', entries: ExtensionStoreIndexSchema.parse(JSON.parse(text)).extensions } : { kind: 'unavailable' };
    } catch {
        return { kind: 'unavailable' };
    }
}

/* Over the same address as the rest of the store; the signed index names the path. */
export function storeIconUrl(entry: ExtensionStoreEntry): string | null {
    return entry.icon === undefined ? null : `${STORE_BASE}${entry.icon}`;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource);

    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function base64Of(bytes: Uint8Array): string {
    let binary = '';

    for (let at = 0; at < bytes.length; at += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
    }

    return btoa(binary);
}

/*
 * The machine in front when a person pressed, taken before the first await. The shell's part of a change takes a
 * while, and a switch meanwhile must not send the rest, or the removal of `data/`, to another machine.
 */
function machineInFront(): Transport {
    return machineTransport(currentEndpointId());
}

export interface PackInstall {
    onMachine: boolean;
    // Why the machine did not take its part, unless only its owner may install there.
    machineFailure: string | null;
}

/*
 * Where the part of a change for a machine goes. An app without a machine of its own sends it to its quiet machine,
 * started for it, when the extension has a `server/` there or may have: that machine is the only one on this computer.
 */
async function machineFor(inFront: Transport, onHost: boolean): Promise<Transport> {
    return hasQuietHost() && onHost ? startHostLink() : inFront;
}

async function hasServerPart(bytes: Uint8Array): Promise<boolean> {
    const pack = await readExtensionPack(bytes, gunzip);

    return pack.ok && Object.keys(pack.files).some((path) => path.startsWith('server/'));
}

async function installOn(inFront: Transport, bytes: Uint8Array, fromStore: boolean): Promise<PackInstall> {
    await desktop()?.extensions?.install(bytes, { fromStore });

    const onHost = hasQuietHost() && (await hasServerPart(bytes));
    const result = await machineFor(inFront, onHost)
        .then((link) => extensionRequest(link, 'extension.install', { pack: base64Of(bytes) }))
        .then(
            () => ({ onMachine: true, machineFailure: null }),
            (e: unknown) => ({
                onMachine: false,
                machineFailure: e instanceof TransportError && e.code === 'forbidden' ? null : e instanceof Error ? e.message : String(e)
            })
        );

    await syncExtensions();

    return result;
}

/*
 * The client part goes to the shell of this computer and the rest to the machine in front. A machine only
 * takes it from its owner, so on someone else's the client part still works and this says what is missing.
 */
export function installPack(bytes: Uint8Array): Promise<PackInstall> {
    return installOn(machineInFront(), bytes, false);
}

export async function installFromStore(entry: ExtensionStoreEntry, fetcher: typeof fetch = fetch): Promise<PackInstall> {
    const link = machineInFront();
    const response = await fetcher(`${STORE_BASE}${entry.path}`);
    const bytes = new Uint8Array(await response.arrayBuffer());

    if ((await sha256Hex(bytes)) !== entry.sha256) {
        throw new Error('This pack is not the one the store reviewed');
    }

    return installOn(link, bytes, true);
}

export interface PackPreview {
    bytes: Uint8Array;
    manifest: ExtensionManifest;
    icon: string | null;
    // What its `locales/` hold, by language.
    words: Readonly<Record<string, ExtensionWords>>;
}

/* The stream whole, refused once it grows past what a pack may unpack to. */
async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
    const reader = new Blob([bytes as BufferSource]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;

    for (let read = await reader.read(); !read.done; read = await reader.read()) {
        size += read.value.byteLength;

        if (size > EXTENSION_PACK_MAX_UNPACKED_BYTES) {
            await reader.cancel();

            throw new PackTooLargeError();
        }

        chunks.push(read.value);
    }

    return new Uint8Array(await new Blob(chunks as BlobPart[]).arrayBuffer());
}

/* What a `.rex` from a file says it is, so a person sees its name and permissions before it runs anywhere. */
export async function readPack(file: Blob): Promise<PackPreview> {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const pack = await readExtensionPack(bytes, gunzip);

    if (!pack.ok) {
        throw new Error(pack.message);
    }

    const icon = pack.files[EXTENSION_ICON_PATH];

    return { bytes, manifest: pack.manifest, icon: icon === undefined ? null : `data:image/svg+xml;base64,${icon}`, words: wordsInPack(pack.files) };
}

function wordsInPack(files: Readonly<Record<string, string>>): Record<string, ExtensionWords> {
    return Object.fromEntries(
        Object.entries(files).flatMap(([path, base64]) => {
            const language = /^locales\/([^/]+)\.json$/.exec(path)?.[1];

            if (language === undefined) {
                return [];
            }

            try {
                return [[language, parseExtensionWords(new TextDecoder().decode(Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))))]];
            } catch {
                // A pack from another tool; the manifest says it all then.
                return [];
            }
        })
    );
}

/*
 * What the machine said of its part of a change: null once it made it or had no such part, and why otherwise. Its
 * own list says whether it has one, since an extension with only a client part is no failure on the machine.
 */
async function changeOnMachine(machine: Promise<Transport>, id: string, change: (link: Transport) => Promise<unknown>): Promise<string | null> {
    try {
        const link = await machine;

        // A machine from before the extension API has no part to change.
        if (!machineAnswers(link.connection, 'extension.list')) {
            return null;
        }

        const { extensions } = await extensionRequest(link, 'extension.list', {});

        if (extensions.some((entry) => entry.manifest.id === id)) {
            await change(link);
        }

        return null;
    } catch (e) {
        return e instanceof Error ? e.message : String(e);
    }
}

export interface MachineChange {
    // Why the machine kept its part as it was, so a person hears that its server part still runs.
    machineFailure: string | null;
}

/*
 * A host that does not run may still hold the extension, and only it can say: a person's removal or switch starts it,
 * unless this window already knows the host holds none of that id.
 */
function mayBeOnHost(id: string): boolean {
    const onHost = useInstalledExtensions.getState().onHost;

    return onHost === undefined || onHost.includes(id);
}

export async function removeExtension(id: string): Promise<MachineChange> {
    const inFront = machineInFront();

    await desktop()?.extensions?.remove(id);

    const machineFailure = await changeOnMachine(machineFor(inFront, mayBeOnHost(id)), id, (link) => extensionRequest(link, 'extension.remove', { id }));

    await syncExtensions();

    return { machineFailure };
}

export async function setExtensionEnabled(id: string, enabled: boolean): Promise<MachineChange> {
    const inFront = machineInFront();

    await desktop()?.extensions?.setEnabled(id, enabled);

    const machineFailure = await changeOnMachine(machineFor(inFront, mayBeOnHost(id)), id, (link) =>
        extensionRequest(link, 'extension.setEnabled', { id, enabled })
    );

    await syncExtensions();

    return { machineFailure };
}
