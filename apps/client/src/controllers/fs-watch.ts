import { isPathBelow } from '@ruimte/contracts';
import { useEffect } from 'react';
import { HeldWatches, type HeldWatch } from '@/controllers/held-watches';
import { endpointKey } from '@/state/keys';
import type { Transport } from '@/transport-api/transport';
import { machineTransport } from '@/transport/index';

/*
 * The folders this client is watching, counted. The files panel closing while a file node reads the
 * same folder would otherwise leave that node blind to every write after it.
 */
export class FolderWatches extends HeldWatches {
    private readonly prepared = new Map<string, () => void>();

    /* Starts the watch while a view loads; its first reader takes over the hold. */
    prepare(endpointId: string, path: string): () => void {
        const key = endpointKey(endpointId, path);
        const held = super.watch(endpointId, path);
        const previous = this.prepared.get(key);
        const release = (): void => {
            if (this.prepared.get(key) === release) {
                this.prepared.delete(key);
            }
            held.release();
        };
        this.prepared.set(key, release);
        previous?.();
        return release;
    }

    override watch(endpointId: string, path: string, renewed?: () => void, ask?: (link: Transport) => Promise<unknown>): HeldWatch {
        const held = super.watch(endpointId, path, renewed, ask);
        this.prepared.get(endpointKey(endpointId, path))?.();
        return held;
    }

    /*
     * A reader that only follows what lies inside `within`, as the machine judges the real path. Resolves once it does, and
     * rejects holding nothing where it does not. Counted from the start, so another reader that lets go meanwhile ends nothing.
     */
    async watchWithin(endpointId: string, path: string, within: string, renewed: () => void): Promise<HeldWatch> {
        let asked: Promise<unknown> | null = null;
        const ask = (link: Transport): Promise<unknown> => (asked = link.request('fs.watch', { path, within }));
        const held = this.watch(endpointId, path, renewed, ask);

        try {
            // One that joins a reader without this bound asks it for itself; the machine keeps one watch of a path.
            await (asked ?? ask(machineTransport(endpointId)));
        } catch (e) {
            held.release();
            throw e;
        }

        return held;
    }

    protected ask(link: Transport, path: string): Promise<unknown> {
        return link.request('fs.watch', { path });
    }

    protected unask(link: Transport, path: string): Promise<unknown> {
        return link.request('fs.unwatch', { path });
    }

    /* An ancestor can replace the native stream of the folders below it, so those read again past the gap. */
    protected override opened(endpointId: string, path: string): void {
        this.renew(endpointId, (other) => isPathBelow(path, other));
    }

    protected override released(endpointId: string, path: string): void {
        this.renew(endpointId, (other) => isPathBelow(path, other));
    }
}

export const folderWatches = new FolderWatches(machineTransport);

/* One folder watched for as long as the caller is on screen. Null asks for nothing. */
export function useFolderWatch(endpointId: string, path: string | null): void {
    useEffect(() => {
        if (path === null) {
            return;
        }
        const watch = folderWatches.watch(endpointId, path);
        return watch.release;
    }, [endpointId, path]);
}
