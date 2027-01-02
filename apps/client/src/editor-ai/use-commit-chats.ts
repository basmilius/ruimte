import { PROVENANCE_LIMITS, type ProvenanceCommit } from '@ruimte/contracts';
import { useEffect, useState } from 'react';
import { useEndpointId } from '@/state/current-endpoint';
import { orNull } from '@/transport-api/transport';
import { useMachineAnswers } from '@/transport/features';
import { useTransportStatus } from '@/transport/status';
import { useTransport } from '@/workspace/context';

const NONE: ReadonlyMap<string, ProvenanceCommit> = new Map();

/* The commits of one checkout a list shows, by their full hashes. */
interface AskedCommits {
    readonly cwd: string;
    readonly hashes: readonly string[];
}

/* Which chat each of these commits came from, by hash; a commit nobody knows a chat of is left out. */
export function useCommitChats(commits: readonly AskedCommits[]): ReadonlyMap<string, ProvenanceCommit> {
    const transport = useTransport();
    const endpointId = useEndpointId();
    const connected = useTransportStatus() === 'open';
    const answers = useMachineAnswers(endpointId, 'provenance.commits');
    const [nonce, setNonce] = useState(0);
    const [held, setHeld] = useState<{ endpointId: string; byHash: ReadonlyMap<string, ProvenanceCommit> } | null>(null);
    // As a string, so a list that is built again with the same commits asks nothing.
    const asked = JSON.stringify(commits.flatMap(inPages));

    // A turn is only noted once it ended, which is after the log already showed its commit.
    useEffect(() => transport.on('provenance.committed', () => setNonce((count) => count + 1)), [transport]);

    useEffect(() => {
        const pages = JSON.parse(asked) as AskedCommits[];

        if (!answers || !connected || pages.length === 0) {
            return;
        }

        let alive = true;

        void Promise.all(
            pages.map(({ cwd, hashes }) => orNull('provenance.commits', transport.request('provenance.commits', { cwd, hashes: [...hashes] })))
        ).then((replies) => {
            if (alive) {
                setHeld({ endpointId, byHash: new Map(replies.flatMap((reply) => reply?.commits ?? []).map((commit) => [commit.hash, commit])) });
            }
        });

        return () => {
            alive = false;
        };
    }, [transport, endpointId, answers, connected, asked, nonce]);

    return held?.endpointId === endpointId ? held.byHash : NONE;
}

function inPages({ cwd, hashes }: AskedCommits): AskedCommits[] {
    const pages: AskedCommits[] = [];

    for (let i = 0; i < hashes.length; i += PROVENANCE_LIMITS.commits) {
        pages.push({ cwd, hashes: hashes.slice(i, i + PROVENANCE_LIMITS.commits) });
    }

    return pages;
}
