import { messageOf } from '@adecore/ui';
import type { WorktreePortResult, WorktreePortSettings, WorktreePortTaken } from '@ruimte/contracts';
import i18next from 'i18next';
import { useEffect, useState } from 'react';
import { fireAndForget } from '@/transport-api/transport';
import { useMachineAnswers } from '@/transport/features';
import { transportFor } from '@/transport/index';

const CHECK_AFTER_MS = 200;

const TAKEN_BY = {
    launch: 'shell:worktreePort.takenByLaunch',
    worktree: 'shell:worktreePort.takenByWorktree',
    ruimte: 'shell:worktreePort.takenByRuimte',
    other: 'shell:worktreePort.takenByOther'
} as const;

/* Who has the port a person typed, and one that is free. */
function takenSentence({ by, name }: WorktreePortTaken, free: number): string {
    return by === 'launch' && name === undefined ? i18next.t(TAKEN_BY.other, { free }) : i18next.t(TAKEN_BY[by], { name, free });
}

function portIn(text: string): number | null {
    const port = Number(text.trim());

    return /^\d{1,5}$/.test(text.trim()) && port >= 1 && port <= 65_535 ? port : null;
}

export interface WorktreePort {
    /* What the project gives its worktrees and the port the next one gets; null until the machine answered. */
    result: WorktreePortResult | null;
    /* What a person typed, or null while the machine chooses. */
    typed: string | null;
    type(text: string): void;
    /* The port to ask for; null leaves the choice to the machine. */
    chosen: number | null;
    problem: string | null;
    /* False while a typed port is taken, no port at all or not checked yet. */
    ready: boolean;
    save(settings: WorktreePortSettings): Promise<void>;
}

/* The port a new worktree of a project gets on its machine; null on a machine that gives none. */
export function useWorktreePort(endpointId: string, projectId: string | null): WorktreePort | null {
    const answers = useMachineAnswers(endpointId, 'git.worktreePort');
    const [read, setRead] = useState<{ projectId: string; result: WorktreePortResult } | null>(null);
    const [typed, setTyped] = useState<string | null>(null);
    const [checked, setChecked] = useState<{ port: number; problem: string | null } | null>(null);
    const wanted = typed === null ? null : portIn(typed);
    const leftToMachine = typed === null || typed.trim() === '';

    useEffect(() => {
        const transport = transportFor(endpointId);

        if (!answers || transport === null || projectId === null) {
            return;
        }

        let current = true;
        // Without an answer the start goes on, and the machine still chooses a port.
        void fireAndForget(
            'git.worktreePort',
            transport.request('git.worktreePort', { projectId }).then((result) => {
                if (current) {
                    setRead({ projectId, result });
                }
            })
        );

        return () => {
            current = false;
        };
    }, [endpointId, projectId, answers]);

    useEffect(() => {
        const transport = transportFor(endpointId);

        if (transport === null || projectId === null || wanted === null) {
            return;
        }

        let current = true;
        const timer = setTimeout(() => {
            transport
                .request('git.worktreePort', { projectId, port: wanted })
                .then(({ taken, port }) => {
                    if (current) {
                        setChecked({ port: wanted, problem: taken === undefined ? null : takenSentence(taken, port) });
                    }
                })
                .catch((e: unknown) => {
                    if (current) {
                        setChecked({ port: wanted, problem: messageOf(e) });
                    }
                });
        }, CHECK_AFTER_MS);

        return () => {
            current = false;
            clearTimeout(timer);
        };
    }, [endpointId, projectId, wanted]);

    if (!answers || projectId === null) {
        return null;
    }

    const result = read?.projectId === projectId ? read.result : null;
    const verdict = wanted !== null && checked?.port === wanted ? checked : null;

    return {
        result,
        typed,
        type: setTyped,
        chosen: wanted,
        problem: !leftToMachine && wanted === null ? i18next.t('shell:worktreePort.invalid') : (verdict?.problem ?? null),
        ready: leftToMachine || (verdict !== null && verdict.problem === null),
        save: async (settings) => {
            const transport = transportFor(endpointId);

            if (transport === null || result === null) {
                throw new Error(i18next.t('shell:worktreePort.failed'));
            }

            await transport.request('git.worktreePortSave', { projectId, ...settings });
            setRead({ projectId, result: { ...result, ...settings } });
        }
    };
}
