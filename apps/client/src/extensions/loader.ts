import { EXTENSION_ICON_PATH, extensionRunRefusal, type ExtensionInfo, type ExtensionProvenance } from '@ruimte/contracts';
import type { InstalledClientExtension } from '@ruimte/desktop-bridge';
import { desktop } from '@/desktop/bridge';
import { wantsLoading, watchActivation } from '@/extensions/activation';
import type { LoadedExtension } from '@/extensions/host/client-api';
import { machineBuiltInsOf, provenanceOf, useInstalledExtensions } from '@/extensions/installed';
import { extensionsInSafeMode } from '@/extensions/safe-mode';
import { machineExtensions } from '@/extensions/station-files';
import { refreshExtensionTheme } from '@/extensions/themes';
import { useEndpoints } from '@/state/endpoints';
import { IS_STATION } from '@/station';
import { machineTransport } from '@/transport';

export { useInstalledExtensions, type ExtensionsState } from '@/extensions/installed';

type Runtime = typeof import('@/extensions/host/runtime');

const loaded = new Map<string, string>();
/*
 * Counts the loads begun. A page runs a module once per address, so each load asks for its whole module graph under
 * `<version>~<load>/`, which the files' server answers as the version: turned on again, every chunk runs anew, and no
 * chunk of an earlier load reaches the one in place.
 */
let loads = 0;
// By id, while its stylesheet and module load.
const loading = new Set<string>();
// How long a stylesheet may take to answer and load, past which its extension runs unstyled.
const STYLESHEET_DEADLINE_MS = 15_000;
let stopActivation: (() => void) | null = null;
// Counts the syncs begun, so one whose list came in after a newer one began leaves the newer one's to apply.
let syncs = 0;
// On Station, the machine whose list this window runs, or null while it runs no machine's.
let runningFor: string | null = null;

export { extensionsInSafeMode };

export function extensionIconUrl(entry: InstalledClientExtension): string | null {
    return entry.hasIcon === true ? `${entry.base}${EXTENSION_ICON_PATH}` : null;
}

/*
 * Why this window does not load an extension, in words for its row in Settings: one made for a later minor of the API
 * than this client has, or one a person installed that names or uses a proposed part. `dev` comes from the machine's
 * own dev links, never from the manifest, and a built-in is loaded elsewhere and always may (`built-ins.ts`).
 */
function notLoadedReason(entry: InstalledClientExtension): string | null {
    return extensionRunRefusal(entry.manifest, entry.dev ? 'dev-link' : 'installed');
}

function failed(id: string, e: unknown): void {
    useInstalledExtensions.setState((state) => ({ failures: { ...state.failures, [id]: e instanceof Error ? e.message : String(e) } }));
}

/*
 * What this computer has. On Station that is what the machine in front has, over that machine's own link for the whole
 * read; an extension whose files did not come keeps the version it had of that machine, with why on its row.
 */
async function installedNow(
    endpointId: string,
    current: () => boolean
): Promise<{ installed: readonly InstalledClientExtension[]; failures: Record<string, string>; provenance?: Record<string, ExtensionProvenance> } | null> {
    if (!IS_STATION) {
        const installed = (await desktop()?.extensions?.list()) ?? null;

        return installed === null ? null : { installed, failures: {} };
    }

    const previous = useInstalledExtensions.getState().installed;

    try {
        return await machineExtensions(machineTransport(endpointId), endpointId, { previous, current });
    } catch {
        return null;
    }
}

function takeDown(runtime: Runtime, id: string): void {
    runtime.forgetExtension(id);
    dropStylesheet(id);
    loaded.delete(id);
}

/*
 * On Station, what the machine before had goes once another is in front, before that one's list is asked: its code
 * would otherwise run on against the new machine while the list does not come, or never does.
 */
async function withdrawOtherMachine(endpointId: string): Promise<void> {
    if (runningFor === null || runningFor === endpointId) {
        return;
    }

    // Taken now, so a load of the new machine that begins while the runtime comes in stays.
    const stale = [...loaded];

    runningFor = null;
    useInstalledExtensions.setState({ installed: [], failures: {}, listed: false });
    await refreshExtensionTheme([]);

    if (stale.length === 0) {
        return;
    }

    const runtime = await import('@/extensions/host/runtime');

    for (const [id, base] of stale) {
        if (loaded.get(id) === base) {
            takeDown(runtime, id);
        }
    }
}

/* Loads what is on and new, and takes down what went or moved to another version. One extension failing leaves the others alone. */
export async function syncExtensions(): Promise<void> {
    const sync = ++syncs;
    const endpointId = useEndpoints.getState().activeId;

    if (IS_STATION) {
        await withdrawOtherMachine(endpointId);
    }

    const answer = await installedNow(endpointId, () => sync === syncs);

    if (answer === null || sync !== syncs) {
        return;
    }

    const { installed } = answer;

    if (IS_STATION) {
        runningFor = endpointId;
    }

    // Only Station reads it here, with the list; a desktop window hears it from its own machine (`followDevLinks`).
    useInstalledExtensions.setState({ installed, listed: true, ...(IS_STATION ? { provenance: answer.provenance ?? {} } : {}) });

    for (const [id, failure] of Object.entries(answer.failures)) {
        failed(id, failure);
    }

    if (extensionsInSafeMode()) {
        return;
    }

    await refreshExtensionTheme(installed);

    const refused = new Map(installed.flatMap((entry) => (entry.enabled ? [[entry.manifest.id, notLoadedReason(entry)] as const] : [])));

    for (const [id, reason] of refused) {
        if (reason !== null) {
            failed(id, reason);
        }
    }

    const wanted = installed.filter(
        (entry) =>
            entry.enabled &&
            entry.hasClient &&
            refused.get(entry.manifest.id) === null &&
            (loaded.has(entry.manifest.id) || wantsLoading(entry.manifest.id, entry.manifest.activation))
    );

    if (installed.some((entry) => entry.manifest.activation !== undefined) && stopActivation === null) {
        stopActivation = watchActivation(() => void syncExtensions());
    }

    if (wanted.length === 0 && loaded.size === 0) {
        return;
    }

    const runtime = await import('@/extensions/host/runtime');

    if (sync !== syncs) {
        return;
    }

    for (const [id, base] of [...loaded]) {
        if (!wanted.some((entry) => entry.manifest.id === id && entry.base === base)) {
            takeDown(runtime, id);
        }
    }

    // A load still under way that was taken down settles first, and syncs again once it has.
    const fresh = wanted.filter((entry) => !loaded.has(entry.manifest.id) && !loading.has(entry.manifest.id));

    // Each on its own, so a module whose top-level await never ends holds up only itself.
    await Promise.all(fresh.map((entry) => load(entry, runtime)));
}

async function load(entry: InstalledClientExtension, { registerExtension, forgetExtension, speak }: Runtime): Promise<void> {
    const { id } = entry.manifest;
    const extension: LoadedExtension = {
        manifest: entry.manifest,
        base: entry.base,
        iconUrl: extensionIconUrl(entry),
        dev: entry.dev,
        disposers: [],
        settings: null
    };
    const root = `${entry.base.slice(0, -1)}~${++loads}/`;
    const current = registerExtension(extension, root);

    let failedToLoad = false;

    loaded.set(id, entry.base);
    loading.add(id);

    try {
        // The entry names its titles by key, so its words are there before it runs.
        await Promise.all([linkStylesheet(id, entry.base), speak(extension)]);

        if (!current()) {
            dropStylesheet(id);

            return;
        }

        await import(/* @vite-ignore */ `${root}client/index.js`);
        useInstalledExtensions.setState(({ failures: { [id]: _cleared, ...failures } }) => ({ failures }));
    } catch (e) {
        // Taken down while it loaded: what failed is a load nobody wants any more.
        if (!current()) {
            return;
        }

        failedToLoad = true;
        forgetExtension(id);
        dropStylesheet(id);
        loaded.delete(id);
        failed(id, e);

        if (entry.dev) {
            const { sendDevLog } = await import('@/extensions/dev-log');

            sendDevLog(id, 'error', [e]);
        }
    } finally {
        loading.delete(id);

        if (!failedToLoad && !current()) {
            void syncExtensions();
        }
    }
}

function stylesheetId(id: string): string {
    return `ruimte-extension-css-${id}`;
}

/*
 * The CSS the client part imported, bundled into one file. Linked and loaded before the code runs, so its first frame
 * is styled. A sheet that fails to load, or neither loads nor fails within the deadline, leaves the code to run unstyled
 * rather than not at all, and never keeps its extension loading.
 */
async function linkStylesheet(id: string, base: string): Promise<void> {
    const href = `${base}client/index.css`;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<false>((resolve) => {
        timer = setTimeout(() => {
            abort.abort();
            resolve(false);
        }, STYLESHEET_DEADLINE_MS);
    });

    try {
        const answered = fetch(href, { method: 'HEAD', signal: abort.signal }).then(
            (answer) => answer.ok,
            () => false
        );

        if (!(await Promise.race([answered, deadline]))) {
            return;
        }

        const link = document.createElement('link');
        const settled = new Promise<void>((resolve) => {
            link.addEventListener('load', () => resolve(), { once: true });
            link.addEventListener('error', () => resolve(), { once: true });
        });

        link.id = stylesheetId(id);
        link.rel = 'stylesheet';
        link.href = href;
        document.head.append(link);
        await Promise.race([settled, deadline]);
    } finally {
        clearTimeout(timer);
    }
}

function dropStylesheet(id: string): void {
    document.getElementById(stylesheetId(id))?.remove();
}

/*
 * What `ruimte extension dev` linked on the machine on this computer, and the built-ins it carries: the machine of mode
 * `local`, or the quiet one of mode `none` (`onHost`). A window on another machine has no such folder to read.
 */
export async function followDevLinks(machineExtensions: readonly ExtensionInfo[], onHost = false): Promise<void> {
    const bridge = desktop()?.extensions;

    if (bridge === undefined) {
        return;
    }

    const linked = machineExtensions.filter((entry) => entry.devFolder !== undefined);
    const known = await bridge.list();

    useInstalledExtensions.setState({
        provenance: provenanceOf(machineExtensions),
        machineBuiltIns: machineBuiltInsOf(machineExtensions),
        ...(onHost ? { onHost: machineExtensions.map((entry) => entry.manifest.id) } : {})
    });

    for (const entry of known.filter((each) => each.dev && !linked.some((link) => link.manifest.id === each.manifest.id))) {
        await bridge.unlink(entry.manifest.id);
    }

    // On or off as the machine keeps it, in the link itself: no window ever hears of a link a person turned off as on.
    for (const entry of linked) {
        try {
            await bridge.link(entry.devFolder as string, entry.revision ?? 0, entry.enabled);
        } catch (e) {
            // The shell refuses a manifest it cannot read, such as one from another branch, and the links after it still load.
            failed(entry.manifest.id, e);
        }
    }

    await syncExtensions();
}
