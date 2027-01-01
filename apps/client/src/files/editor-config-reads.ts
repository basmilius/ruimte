import { type FsReadResult } from '@ruimte/contracts';
import { pathAffected } from '@/state/changed-paths';
import { isConnectionError, type Transport } from '@/transport-api/transport';

interface Reads {
    readonly byPath: Map<string, Promise<FsReadResult>>;
    readonly stop: () => void;
    holders: number;
}

const byTransport = new Map<Transport, Reads>();

function startReads(transport: Transport): Reads {
    const byPath = new Map<string, Promise<FsReadResult>>();
    const offChanged = transport.on('fs.changed', (payload) => {
        for (const path of [...byPath.keys()]) {
            if (pathAffected(path, payload.changedPaths ?? payload.paths)) {
                byPath.delete(path);
            }
        }
    });

    // What changed while the link was down was told to nobody.
    const offStatus = transport.subscribeStatus((status) => {
        if (status !== 'open') {
            byPath.clear();
        }
    });

    return {
        byPath,
        holders: 0,
        stop: () => {
            offChanged();
            offStatus();
        }
    };
}

interface EditorConfigReads {
    read(path: string): Promise<FsReadResult>;
    release(): void;
}

/*
 * The `.editorconfig` files the editors of one machine share, a missing one included, so the editors of a canvas ask
 * once per folder. Kept only while an editor holds them: without one nobody hears of a change. Hold it before
 * listening to `fs.changed` yourself, so a read from that listener finds the old answer gone.
 */
export function holdEditorConfigReads(transport: Transport): EditorConfigReads {
    const reads = byTransport.get(transport) ?? startReads(transport);
    byTransport.set(transport, reads);
    reads.holders += 1;

    return {
        read: (path) => {
            const held = reads.byPath.get(path);

            if (held !== undefined) {
                return held;
            }

            const asked = transport.request('fs.read', { path });
            reads.byPath.set(path, asked);

            asked.catch((error: unknown) => {
                if (isConnectionError(error) && reads.byPath.get(path) === asked) {
                    reads.byPath.delete(path);
                }
            });

            return asked;
        },
        // A moment later, so editors that all start over in one commit, for a new list of worktrees, still hold what they read.
        release: () =>
            queueMicrotask(() => {
                reads.holders -= 1;

                if (reads.holders === 0) {
                    reads.stop();
                    byTransport.delete(transport);
                }
            })
    };
}
