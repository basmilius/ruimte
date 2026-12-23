import { useSyncExternalStore } from 'react';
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

export function runsOnHost(id: string): boolean {
    return useInstalledExtensions.getState().onHost?.includes(id) === true;
}

/* Never the machine in front for an extension of the quiet one: a write there would land where its `server/` never looks. */
export async function serverLinkOf<Link extends Pick<Transport, 'request' | 'connection'>>(id: string, inFront: Link): Promise<Link | Transport> {
    // Settled before anything is awaited, so two calls in a row reach the machine in front in that order.
    if (!runsOnHost(id) && (!hasQuietHost() || useInstalledExtensions.getState().onHost !== undefined)) {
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
 * Follows the machine that runs `server/` with `follow`, which answers how to stop. A link to the quiet machine that does not
 * open is logged, and nothing is heard until the next follow.
 */
export function followServerLink(id: string, inFront: Transport, follow: (link: Transport) => () => void): () => void {
    // At once where no quiet machine holds it, so nothing said right after a call is missed.
    if (!runsOnHost(id)) {
        return follow(inFront);
    }

    let stopped = false;
    let stopFollowing = (): void => undefined;

    void orNull('extension server link', serverLinkOf(id, inFront)).then((link) => {
        if (!stopped && link !== null) {
            stopFollowing = follow(link);
        }
    });

    return () => {
        stopped = true;
        stopFollowing();
    };
}

/* The machine that runs `server/`, for a surface that draws what it keeps. */
export function useServerMachine(id: string): { transport: Transport; endpointId: string } {
    const inFront = useFocusedMachine();
    const onHost = useInstalledExtensions((state) => state.onHost?.includes(id) === true);
    // Opened before the quiet machine could say that it holds the extension, and the same one from then on.
    const host = useSyncExternalStore(watchHostLink, peekHostLink);

    return onHost && host !== null ? { transport: host, endpointId: QUIET_MACHINE } : inFront;
}
