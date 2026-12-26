import type { RemoteLink } from '@ruimte/contracts';
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { useProject } from '@/state/project';
import { orNull } from '@/transport-api/transport';
import { machineAnswers } from '@/transport/features';
import { useEndpointConnection } from '@/transport/status';
import { useWorkspace } from '@/workspace/connections';

const NO_LINKS: readonly RemoteLink[] = [];

const useLinkChanges = create<{ count: number }>(() => ({ count: 0 }));

/* The wire has no event for a link, so whatever makes one says so here and every list on screen reads again. */
export function linksChanged(): void {
    useLinkChanges.setState((state) => ({ count: state.count + 1 }));
}

export function useLinkedMachines(): readonly RemoteLink[] {
    const workspace = useWorkspace();
    const projectId = useProject((s) => s.current?.projectId ?? null);
    const [held, setHeld] = useState<{ key: string; links: readonly RemoteLink[] } | null>(null);
    const endpointId = workspace?.connection.endpointId ?? '';
    const connection = useEndpointConnection(endpointId);
    const answers = connection.status === 'open' && machineAnswers(connection, 'remote.list');
    const changes = useLinkChanges((s) => s.count);
    const key = `${endpointId}\n${projectId ?? ''}`;
    useEffect(() => {
        if (workspace === null || projectId === null || !answers) {
            return;
        }
        let current = true;
        void orNull('remote.list', workspace.connection.transport.request('remote.list', { projectId })).then((answer) => {
            if (current && answer !== null) {
                setHeld({ key, links: answer.links });
            }
        });
        return () => {
            current = false;
        };
    }, [workspace, projectId, key, answers, changes]);
    return held !== null && held.key === key ? held.links : NO_LINKS;
}
