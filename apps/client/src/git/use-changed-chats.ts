import { absoluteOf, isPathBelow, PROVENANCE_LIMITS } from '@ruimte/contracts';
import { useEffect, useMemo, useState } from 'react';
import type { GitCheckout } from '@/controllers/git-repos';
import { GIT_PANEL_PACE_MS, paced } from '@/controllers/pace';
import { fileId } from '@/files/git-tree';
import { NO_CHATS, type ChatsByFile } from '@/git/changed-chats';
import { useEndpointId } from '@/state/current-endpoint';
import { endpointKey } from '@/state/keys';
import { useProject } from '@/state/project';
import { orNull } from '@/transport-api/transport';
import { useMachineAnswers } from '@/transport/features';
import { useTransportStatus } from '@/transport/status';
import { useTransport } from '@/workspace/context';

/* A changed file as the question names it, with its counts, so an edit that leaves the list of files alone asks again. */
type Asked = [cwd: string, path: string, added: number, deleted: number];

/*
 * Which chats still have lines in the files the panel lists. The machine only keeps this for the project folder, so a
 * worktree and a repository outside it have none.
 */
export function useChangedChats(checkouts: readonly GitCheckout[]): ChatsByFile {
    const transport = useTransport();
    const endpointId = useEndpointId();
    const connected = useTransportStatus() === 'open';
    const answers = useMachineAnswers(endpointId, 'provenance.files');
    const projectId = useProject((s) => s.current?.projectId ?? null);
    const folder = useProject((s) => s.current?.folder ?? null);
    const [nonce, setNonce] = useState(0);
    const [held, setHeld] = useState<{ project: string; chats: ChatsByFile } | null>(null);
    const project = endpointKey(endpointId, projectId ?? '');
    const asked = useMemo(() => {
        const files = checkouts.flatMap(({ path: cwd, status }) =>
            (status?.files ?? [])
                .filter((file) => file.state !== 'conflicted' && !file.path.endsWith('/') && folder !== null && isPathBelow(folder, absoluteOf(cwd, file.path)))
                .map((file): Asked => [cwd, file.path, file.added, file.deleted])
        );

        return JSON.stringify(files.slice(0, PROVENANCE_LIMITS.files));
    }, [checkouts, folder]);

    useEffect(() => {
        const pace = paced(GIT_PANEL_PACE_MS, () => setNonce((count) => count + 1));
        const stop = transport.on('provenance.changed', (event) => {
            if (event.projectId === projectId) {
                pace.offer(undefined);
            }
        });

        return () => {
            stop();
            pace.stop();
        };
    }, [transport, projectId]);

    useEffect(() => {
        const files = JSON.parse(asked) as Asked[];

        if (!answers || !connected || projectId === null || files.length === 0) {
            return;
        }

        let alive = true;
        const ids = new Map(files.map(([cwd, path]) => [absoluteOf(cwd, path), fileId(cwd, path)]));

        void orNull('provenance.files', transport.request('provenance.files', { projectId, paths: [...ids.keys()] })).then((answer) => {
            if (alive && answer !== null) {
                setHeld({ project, chats: new Map(answer.files.map((file) => [ids.get(file.path) ?? file.path, file.chats])) });
            }
        });

        return () => {
            alive = false;
        };
    }, [transport, answers, connected, projectId, project, asked, nonce]);

    return held?.project === project ? held.chats : NO_CHATS;
}
