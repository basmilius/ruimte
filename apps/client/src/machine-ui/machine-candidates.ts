import { messageOf } from '@adecore/ui';
import type { MachineCandidate } from '@ruimte/contracts';
import { useEffect, useState } from 'react';
import { usePulsarAccount } from '@/pulsar/account';
import { LOCAL_ENDPOINT_ID } from '@/state/endpoints';
import { useProject } from '@/state/project';
import { transportFor, type Transport } from '@/transport';
import { orNull } from '@/transport-api/transport';
import { useMachineAnswers } from '@/transport/features';
import { peekHostLink, startHostLink } from '@/transport/host-transport';
import { useEndpointConnection } from '@/transport/status';
import { joinStartedMachine, refreshAccountMachines } from '@/workspace/account-machines';

/* Which place of which source, as the row and the detail name it. */
export function candidateKey(candidate: MachineCandidate): string {
    return [candidate.source.extension, candidate.source.id, candidate.id].join('\n');
}

const UNDER_WAY: readonly MachineCandidate['state'][] = ['preparing', 'starting', 'joining'];

export function underWay(candidate: MachineCandidate): boolean {
    return UNDER_WAY.includes(candidate.state);
}

/*
 * Which machine on this computer runs the sources: the machine of mode `local`, or the quiet machine of mode `none`,
 * which opens no project and lists the places of a folder the app picked (`hostMachineFolder`).
 */
export type CandidateMachine = 'local' | 'host';

function linkOf(machine: CandidateMachine): Transport | null {
    return machine === 'host' ? peekHostLink() : transportFor(LOCAL_ENDPOINT_ID);
}

interface Listed {
    projectId: string;
    candidates: MachineCandidate[];
}

/* Lists what the sources have in a project on `link` and follows every start after, until the caller lets go. */
function followCandidates(link: Transport, projectId: string, listed: (update: (before: Listed | null) => Listed) => void): () => void {
    let alive = true;
    const off = link.on('extension.machineChanged', (event) => {
        if (event.projectId !== projectId) {
            return;
        }

        if (event.candidate.state === 'done') {
            // The new machine is on the account now, which only the account's own list says.
            void refreshAccountMachines();
        }

        listed((before) => {
            const candidates = before?.projectId === projectId ? before.candidates : [];
            const key = candidateKey(event.candidate);
            const known = candidates.some((candidate) => candidateKey(candidate) === key);

            return {
                projectId,
                candidates: known
                    ? candidates.map((candidate) => (candidateKey(candidate) === key ? event.candidate : candidate))
                    : [...candidates, event.candidate]
            };
        });
    });

    void orNull('extension.machineList', link.request('extension.machineList', { projectId })).then((answer) => {
        if (alive && answer !== null) {
            listed(() => ({ projectId, candidates: answer.candidates }));
        }
    });

    return () => {
        alive = false;
        off();
    };
}

/*
 * The places the extensions of this computer's machine can start a machine in, for the project on screen. Only the app
 * on that computer asks: a start runs programs there, and its machine answers these requests to nobody else. A window
 * on another machine, and the web client, list none.
 */
export function useMachineCandidates(): { projectId: string | null; candidates: readonly MachineCandidate[] } {
    const projectId = useProject((s) => (s.currentEndpointId === LOCAL_ENDPOINT_ID ? (s.current?.projectId ?? null) : null));
    const answers = useMachineAnswers(LOCAL_ENDPOINT_ID, 'extension.machineList');
    const status = useEndpointConnection(LOCAL_ENDPOINT_ID).status;
    const [listed, setListed] = useState<Listed | null>(null);
    const asks = projectId !== null && answers && status === 'open';

    useEffect(() => {
        const link = asks ? transportFor(LOCAL_ENDPOINT_ID) : null;

        if (link === null || projectId === null) {
            return;
        }

        return followCandidates(link, projectId, setListed);
    }, [asks, projectId]);

    return { projectId, candidates: asks && listed?.projectId === projectId ? listed.candidates : [] };
}

/*
 * A folder the app picked, named on its quiet machine so the sources there are asked about it: that machine opens no
 * project. Starts the machine when it does not run, since a person asked.
 */
export async function hostMachineFolder(folder: string): Promise<{ projectId: string; name: string }> {
    return (await startHostLink()).request('extension.machineFolder', { folder });
}

/* The same places on the quiet machine of mode `none`, for a folder `hostMachineFolder` named. */
export function useHostMachineCandidates(projectId: string | null): readonly MachineCandidate[] {
    const [listed, setListed] = useState<Listed | null>(null);

    useEffect(() => {
        const link = projectId === null ? null : peekHostLink();

        if (link === null || projectId === null) {
            return;
        }

        return followCandidates(link, projectId, setListed);
    }, [projectId]);

    return listed !== null && listed.projectId === projectId ? listed.candidates : [];
}

export interface CandidateJoin {
    /* The new machine signed, and nobody is signed in here to post it. */
    needsSignIn: boolean;
    /* Why the account did not take it. */
    failure: string | null;
    retry(): void;
}

/*
 * Finishes what a start left for a client: the new machine signed itself onto the account, and a client signed in to it
 * posts that. Whoever looks at the place does, so a start whose window closed in between is finished by the next one.
 */
export function useCandidateJoin(projectId: string, candidate: MachineCandidate, machine: CandidateMachine = 'local'): CandidateJoin {
    const accountId = usePulsarAccount((s) => s.account?.id ?? null);
    const [failure, setFailure] = useState<string | null>(null);
    const [attempt, setAttempt] = useState(0);
    const signed = candidate.state === 'joining' && candidate.join === 'signed';
    const { extension, id: source } = candidate.source;
    const place = candidate.id;

    useEffect(() => {
        if (!signed || accountId === null) {
            return;
        }

        let alive = true;

        joinStartedMachine({ projectId, extension, source, candidate: place }, linkOf(machine)).catch((e: unknown) => {
            if (alive) {
                setFailure(messageOf(e));
            }
        });

        return () => {
            alive = false;
        };
    }, [signed, accountId, attempt, projectId, extension, source, place, machine]);

    return {
        needsSignIn: signed && accountId === null,
        failure: signed ? failure : null,
        retry() {
            setFailure(null);
            setAttempt((before) => before + 1);
        }
    };
}

export interface CandidateActions {
    failure: string | null;
    /* `approve` is the person's yes to what the start was held with. */
    start(approve?: string): void;
    stop(): void;
}

/*
 * Starting and stopping one place, with the reason the machine gave when it would not. How the start goes arrives as
 * events. The quiet machine is on no account, so a start there names the account this app is signed in to, which the
 * new machine joins.
 */
export function useCandidateActions(projectId: string, candidate: MachineCandidate, machine: CandidateMachine = 'local'): CandidateActions {
    const [failure, setFailure] = useState<string | null>(null);
    const accountId = usePulsarAccount((s) => s.account?.id ?? null);
    const target = { projectId, extension: candidate.source.extension, source: candidate.source.id, candidate: candidate.id };

    return {
        failure,
        start(approve) {
            setFailure(null);
            linkOf(machine)
                ?.request('extension.machineStart', {
                    ...target,
                    ...(approve === undefined ? {} : { approve }),
                    ...(machine === 'host' && accountId !== null ? { account: accountId } : {})
                })
                .catch((e: unknown) => setFailure(messageOf(e)));
        },
        stop() {
            setFailure(null);
            linkOf(machine)
                ?.request('extension.machineStop', target)
                .catch((e: unknown) => setFailure(messageOf(e)));
        }
    };
}
