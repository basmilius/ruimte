import { useSyncExternalStore } from 'react';
import type { StorageLink } from '@/extensions/host/machine-storage';
import { useInstalledExtensions } from '@/extensions/installed';
import { extensionRequest } from '@/extensions/machine-request';
import { hasQuietHost } from '@/state/local-machine';
import { TransportError, type Transport } from '@/transport';
import { orNull } from '@/transport-api/transport';
import { hostLink, peekHostLink, watchHostLink } from '@/transport/host-transport';
import { useFocusedMachine } from '@/workspace/connections';

/*
 * The machine that runs the `server/` of an extension, which is where a client writes what `server/` reads as its own
 * machine: the methods, `emit`, `storage.machine` and the settings of the machine. That is the machine in front, except in
 * an app without a machine of its own, whose quiet machine runs what it holds.
 */

// The quiet machine has no id in this window, since it is in no list of machines.
const QUIET_MACHINE = 'quiet-machine';

function runsOnHost(id: string): boolean {
    return useInstalledExtensions.getState().onHost?.includes(id) === true;
}

/* `unknown` right after the app started, before its quiet machine said what it holds, and as long as that one does not run. */
function placeOf(id: string): 'front' | 'host' | 'unknown' {
    if (runsOnHost(id)) {
        return 'host';
    }

    return hasQuietHost() && useInstalledExtensions.getState().onHost === undefined ? 'unknown' : 'front';
}

/* Never the machine in front for an extension of the quiet one: a write there would land where its `server/` never looks. */
export async function serverLinkOf<Link extends Pick<Transport, 'request' | 'connection'>>(id: string, inFront: Link): Promise<Link | Transport> {
    // Settled before anything is awaited, so two calls in a row reach the machine in front in that order.
    if (placeOf(id) === 'front') {
        return inFront;
    }

    const host = await hostLink();

    if (host === null) {
        if (!runsOnHost(id)) {
            return inFront;
        }

        throw new TransportError('unavailable', 'The machine for extensions on this computer does not run');
    }

    if (runsOnHost(id)) {
        return host;
    }

    // Right after the app started, before the quiet machine said what it holds.
    const { extensions } = await extensionRequest(host, 'extension.list', {});

    return extensions.some((entry) => entry.manifest.id === id) ? host : inFront;
}

/*
 * Follows the machine that runs `server/` with `follow`, which answers how to stop, and anew once the quiet machine said
 * whether it holds the extension. A link to the quiet machine that does not open is logged, and nothing is heard until the
 * next follow.
 */
export function followServerLink(id: string, inFront: Transport, follow: (link: Transport) => () => void): () => void {
    let place: ReturnType<typeof placeOf> | null = null;
    let attempt = 0;
    let stopFollowing = (): void => undefined;
    const start = (): void => {
        const next = placeOf(id);

        if (next === place) {
            return;
        }

        place = next;
        attempt += 1;
        stopFollowing();
        stopFollowing = () => undefined;

        // At once where no quiet machine holds it, so nothing said right after a call is missed.
        if (next === 'front') {
            stopFollowing = follow(inFront);

            return;
        }

        const own = attempt;

        void orNull('extension server link', serverLinkOf(id, inFront)).then((link) => {
            if (attempt === own && link !== null) {
                stopFollowing = follow(link);
            }
        });
    };

    start();

    const stopInstalled = useInstalledExtensions.subscribe(start);

    return () => {
        attempt += 1;
        stopInstalled();
        stopFollowing();
    };
}

const undecided = new WeakMap<Transport, Map<string, StorageLink>>();

/*
 * What an extension keeps while it is not known which machine that is. Each request waits for the answer and goes there, so
 * a key reads as not there yet and a write never lands where `server/` does not look. One per machine in front and
 * extension, since a surface follows anew for each other link it is handed.
 */
function undecidedLink(id: string, inFront: Transport): StorageLink {
    const links = undecided.get(inFront) ?? new Map<string, StorageLink>();
    const kept = links.get(id);

    if (kept !== undefined) {
        return kept;
    }

    const link: StorageLink = {
        // Not asked of this link: the machine it turns out to be is held to what it answers.
        connection: { features: ['extension.storageGet', 'extension.storageSet'] },
        request: async (type, payload) => extensionRequest(await serverLinkOf(id, inFront), type, payload),
        on: (event, handler) => followServerLink(id, inFront, (machine) => machine.on(event, handler)),
        subscribeStatus: (handler) => followServerLink(id, inFront, (machine) => machine.subscribeStatus(handler))
    };

    links.set(id, link);
    undecided.set(inFront, links);

    return link;
}

/* Where a surface reads and writes what the machine that runs `server/` keeps, also before that machine is known. */
export function useServerStorage(id: string): { link: StorageLink; endpointId: string } {
    const { transport, endpointId } = useServerMachine(id);
    // Read with the list, which goes from unknown to known once; the mode of the app never changes under a window.
    const unknown = useInstalledExtensions((state) => state.onHost === undefined) && hasQuietHost();
    const held = useInstalledExtensions((state) => state.onHost?.includes(id) === true);

    if (unknown || (held && endpointId !== QUIET_MACHINE)) {
        return { link: undecidedLink(id, transport), endpointId: `undecided:${endpointId}` };
    }

    return { link: transport, endpointId };
}

/*
 * The machine that runs `server/`, for a surface that calls it or hears it, each of which finds the machine anew
 * (`serverLinkOf`, `followServerLink`): until the quiet one is known this is the machine in front.
 */
export function useServerMachine(id: string): { transport: Transport; endpointId: string } {
    const inFront = useFocusedMachine();
    const onHost = useInstalledExtensions((state) => state.onHost?.includes(id) === true);
    // Opened before the quiet machine could say that it holds the extension, and the same one from then on.
    const host = useSyncExternalStore(watchHostLink, peekHostLink);

    return onHost && host !== null ? { transport: host, endpointId: QUIET_MACHINE } : inFront;
}
