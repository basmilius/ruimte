import type { Worktree } from '@ruimte/contracts';
import { useEffect, useState } from 'react';
import type { Transport } from '@/transport-api/transport';
import { useTransport } from '@/workspace/context';

/* The worktrees of one repository a dialog asks about. */
interface WorktreesRequest {
    folder: string;
    paths: string[];
}

type Reading = { request: WorktreesRequest; attempt: number; worktrees: Worktree[]; error: { message: string | null } | null };

/* The worktrees at these paths with their work counted now, in the order asked; one the machine no longer lists is left out. */
async function inspectWorktrees(transport: Transport, { folder, paths }: WorktreesRequest): Promise<Worktree[]> {
    const answer = await transport.request('git.worktree-list', { repo: folder, inspect: true, paths });

    return paths.map((path) => answer.worktrees.find((entry) => entry.path === path)).filter((entry) => entry !== undefined);
}

/* The worktrees of `request`, counted again for every new request and `attempt` and whenever the machine says one changed; null until the answer to this one is in. */
export function useWorktreeReading(request: WorktreesRequest | null, attempt = 0): Reading | null {
    const transport = useTransport();
    const [reading, setReading] = useState<Reading | null>(null);

    useEffect(() => {
        if (request === null) {
            return;
        }

        // Goes up with every ask and at the end, so only the answer to the last one lands.
        let asked = 0;

        const read = (): void => {
            const ask = ++asked;

            inspectWorktrees(transport, request)
                .then((worktrees) => {
                    if (ask === asked) {
                        setReading({ request, attempt, worktrees, error: null });
                    }
                })
                .catch((error: unknown) => {
                    if (ask === asked) {
                        setReading({ request, attempt, worktrees: [], error: { message: error instanceof Error ? error.message : null } });
                    }
                });
        };

        read();
        // The tests in a worktree may end while a person reads the question.
        const offChanged = transport.on('git.worktrees', read);

        return () => {
            asked++;
            offChanged();
        };
    }, [transport, request, attempt]);

    return reading !== null && reading.request === request && reading.attempt === attempt ? reading : null;
}
