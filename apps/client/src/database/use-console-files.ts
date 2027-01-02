import { absoluteOf, consolesFolderOf, isPathBelow, PRIVATE_DIR, PROJECT_DIR } from '@ruimte/contracts';
import { useEffect, useState } from 'react';
import { useFolderWatch } from '@/controllers/fs-watch';
import { consoleFilesOf } from '@/database/console-file';
import { endpointKey } from '@/state/keys';
import { useProject } from '@/state/project';
import { fireAndForget, readOnEveryOpen, TransportError } from '@/transport-api/transport';
import { useConnection } from '@/workspace/context';

type ConsoleFiles = Record<string, string[]>;

const NONE: ConsoleFiles = {};

/* The console files of the open project by connection id, read again whenever something under the private state changes. */
export function useConsoleFiles(): ConsoleFiles {
    const folder = useProject((state) => state.current?.folder ?? null);
    const { endpointId, transport } = useConnection();
    /* With the folder they were read from, so what a failed read leaves standing is never another project's. */
    const [held, setHeld] = useState<{ key: string; files: ConsoleFiles } | null>(null);
    const [reads, setReads] = useState(0);
    const key = folder === null ? null : endpointKey(endpointId, folder);
    // The private state is there once the machine opened the project; the consoles folder only once a console is.
    const watched = folder === null ? null : absoluteOf(folder, `${PROJECT_DIR}/${PRIVATE_DIR}`);

    useFolderWatch(endpointId, watched);

    useEffect(() => {
        if (folder === null || key === null) {
            return;
        }
        let live = true;
        const take = (files: ConsoleFiles): void => {
            if (live) {
                setHeld({ key, files });
            }
        };
        const read = async (): Promise<void> => {
            try {
                // Two levels: a folder per connection, and the consoles in it. Git ignores them, so the listing hides them unless asked.
                const result = await transport.request('fs.list', { path: consolesFolderOf(folder), depth: 2, hidden: true });
                take(consoleFilesOf(folder, result.entries));
            } catch (error: unknown) {
                // Only a folder that is not there holds no consoles; any other failure leaves the ones already known.
                if (!(error instanceof TransportError && error.code === 'not-found')) {
                    throw error;
                }
                take(NONE);
            }
        };
        const stop = readOnEveryOpen(transport, () => void fireAndForget('fs.list', read()));

        return () => {
            live = false;
            stop();
        };
    }, [folder, key, transport, reads]);

    useEffect(() => {
        if (watched === null) {
            return;
        }
        return transport.on('fs.changed', (payload) => {
            if (payload.paths.some((path) => path === watched || isPathBelow(watched, path))) {
                setReads((count) => count + 1);
            }
        });
    }, [transport, watched]);

    return held !== null && held.key === key ? held.files : NONE;
}
