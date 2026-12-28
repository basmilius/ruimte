import { messageOf } from '@adecore/ui';
import type { ArtifactGetResult } from '@ruimte/contracts';
import { useEffect, useState } from 'react';
import { holdArtifacts, useArtifactRevision } from '@/output/artifacts';
import { machineTransport } from '@/transport';
import { isConnectionError, TransportError } from '@/transport-api/transport';
import { useEndpointConnection } from '@/transport/status';

type ArtifactState =
    | { status: 'loading' }
    | { status: 'ready'; result: ArtifactGetResult }
    // The machine no longer has it: a person removed it, or a cleanup took every version.
    | { status: 'gone' }
    | { status: 'unreachable' }
    | { status: 'failed'; message: string };

function failedState(error: unknown): ArtifactState {
    if (isConnectionError(error)) {
        return UNREACHABLE;
    }
    if (error instanceof TransportError && error.code === 'not-found') {
        return { status: 'gone' };
    }
    return { status: 'failed', message: messageOf(error) };
}

export function useArtifact(endpointId: string, artifactId: string, answers: boolean): ArtifactState {
    const revision = useArtifactRevision(endpointId, artifactId);
    const [held, setHeld] = useState<{ key: string; state: ArtifactState } | null>(null);
    const open = useEndpointConnection(endpointId).status === 'open';
    const key = `${endpointId}\n${artifactId}`;

    useEffect(() => (answers ? holdArtifacts(endpointId, null) : undefined), [endpointId, answers]);

    useEffect(() => {
        if (!answers || !open) {
            return;
        }
        let live = true;
        machineTransport(endpointId)
            .request('artifact.get', { artifactId })
            .then((result) => {
                if (live) {
                    setHeld({ key, state: { status: 'ready', result } });
                }
            })
            .catch((error: unknown) => {
                if (!live) {
                    return;
                }
                const state = failedState(error);
                if (state.status === 'failed') {
                    console.debug('[request] artifact.get failed', error);
                }
                // What was on screen stays unless the machine removed it, so a reconnect or a slow answer does not blank the view.
                setHeld((current) => (state.status !== 'gone' && current?.key === key && current.state.status === 'ready' ? current : { key, state }));
            });
        return () => {
            live = false;
        };
    }, [endpointId, artifactId, key, revision, answers, open]);

    if (held !== null && held.key === key) {
        return held.state;
    }
    return open ? LOADING : UNREACHABLE;
}

const LOADING: ArtifactState = { status: 'loading' };
const UNREACHABLE: ArtifactState = { status: 'unreachable' };
