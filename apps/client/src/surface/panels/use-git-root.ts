import type { GitStatus } from '@ruimte/contracts';
import { useEffect, useState } from 'react';
import { useGitSignal } from '@/controllers/git-watch';
import { dirnameOf } from '@/paths/file-path';
import { useEndpointId } from '@/state/current-endpoint';
import { isConnectionError, readOnEveryOpen, type Transport } from '@/transport-api/transport';
import { useTransport } from '@/workspace/context';

interface Checkout {
    root: string | null;
    branch: string | null;
}

const asking = new WeakMap<Transport, Map<string, Promise<GitStatus>>>();

/* The status of a folder, asked once for every file in it that asks at the same time, as all files of a canvas do when it opens. */
function sharedStatus(transport: Transport, cwd: string): Promise<GitStatus> {
    const folders = asking.get(transport) ?? new Map<string, Promise<GitStatus>>();
    const running = folders.get(cwd);

    if (running !== undefined) {
        return running;
    }

    const request = transport.request('git.status', { cwd }).finally(() => folders.delete(cwd));

    asking.set(transport, folders.set(cwd, request));

    return request;
}

/*
 * The checkout a file is in, undefined while the machine is still being asked. With `follow` it is
 * asked again whenever a commit, a checkout or a stage moved that repository.
 */
function useCheckoutOf(path: string, follow: boolean): Checkout | undefined {
    const transport = useTransport();
    const endpointId = useEndpointId();
    const key = `${endpointId}\u0000${path}`;
    const [found, setFound] = useState<(Checkout & { key: string }) | null>(null);
    const current = found?.key === key ? found : undefined;
    const signal = useGitSignal(follow ? (current?.root ?? null) : null);

    useEffect(() => {
        let alive = true;
        let answered = false;

        const ask = (): void => {
            if (answered) {
                return;
            }

            const cwd = dirnameOf(path);
            // After a change, a request that was already on its way may answer with what was there before it.
            const request = signal === 0 ? sharedStatus(transport, cwd) : transport.request('git.status', { cwd });

            request
                .then((status) => {
                    answered = true;

                    if (alive) {
                        setFound({ key, root: status.repo ? status.root : null, branch: status.repo ? status.branch : null });
                    }
                })
                .catch((error: unknown) => {
                    // A question the link dropped is asked again once it is back.
                    if (isConnectionError(error)) {
                        return;
                    }

                    console.debug('[request] git.status failed and was read as no repository', error);
                    answered = true;

                    if (alive) {
                        setFound((previous) => (previous?.key === key ? previous : { key, root: null, branch: null }));
                    }
                });
        };

        const stop = readOnEveryOpen(transport, ask);

        return () => {
            alive = false;
            stop();
        };
    }, [transport, key, path, signal]);

    return current;
}

/* The root of the repository a file is in: null for a file in none, undefined while the machine is still being asked. */
export function useGitRoot(path: string): string | null | undefined {
    return useCheckoutOf(path, false)?.root;
}

/* The branch of the checkout a file is in, or null outside a repository and on a detached head. */
export function useFileBranch(path: string): string | null {
    return useCheckoutOf(path, true)?.branch ?? null;
}
