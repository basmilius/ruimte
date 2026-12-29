import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { isDesktop } from '@/desktop/bridge';
import { HeldRoutines } from '@/routines/HeldRoutines';
import { useAgentStores } from '@/sidebar/agent-node';
import { IncompleteSources, type IncompleteSource } from '@/sidebar/IncompleteSources';
import { useSidebarGroups } from '@/sidebar/sidebar-groups';
import { useEndpoints } from '@/state/endpoints';
import { listedEndpoints } from '@/state/local-machine';
import { useFinishedAt } from '@/state/push-attention';
import { useConnections } from '@/transport/status';
import { onFirstTry } from './first-try';
import { FoldingSection } from './FoldingSection';
import { useHomeMachine } from './home-machine';
import { NeedsYou } from './NeedsYou';
import { homeGroups, type HomeProject } from './own-rows';
import { OwnProjects } from './OwnProjects';
import { OwnRow } from './OwnRow';
import { OwnWays, SignInCard } from './OwnWays';
import { usePager } from './pager-state';
import { useWays } from './ways';

const NOTHING_EXPANDED: ReadonlySet<string> = new Set();
const LISTS = ['working', 'stopped', 'finished'] as const;

/* The machines whose rows are missing. One that never had a project open is only known by its link. */
function useAwayMachines(incomplete: readonly IncompleteSource[]): IncompleteSource[] {
    const endpoints = listedEndpoints(useEndpoints((state) => state.endpoints));
    const connections = useConnections();
    const named = new Set(incomplete.map((source) => source.endpointId));
    const failed = endpoints.filter(
        ({ id }) => !named.has(id) && connections[id]?.status === 'closed' && (connections[id].attempts > 1 || typeof connections[id].failure === 'string')
    );

    return [
        ...incomplete.filter((source) => source.state !== 'loading' && (source.endpointId === undefined || !onFirstTry(connections[source.endpointId]))),
        ...failed.map(({ id, label }) => ({ label, endpointId: id, state: 'offline' as const }))
    ];
}

/*
 * Ruimte's own column: what needs a person, what goes on and what ended, over every machine. `homeChatIds` are
 * the chats at the prompt box, whose questions are answered there.
 */
export function OwnColumn({ homeChatIds }: { homeChatIds: readonly string[] }) {
    const { t } = useTranslation(['home', 'shell']);
    const stores = useAgentStores();
    const finishedAt = useFinishedAt();
    const { groups, incomplete } = useSidebarGroups(true, null, NOTHING_EXPANDED, stores);
    const away = useAwayMachines(incomplete);
    const { before } = useWays();
    const connections = useConnections();
    const { machines: listed } = useHomeMachine();
    const connecting = before === null && listed.length > 0 && listed.every(({ id }) => onFirstTry(connections[id]));

    const projects: HomeProject[] = groups
        // What a machine said before it went away is not what its agents do now.
        .filter((group) => group.state === 'ready')
        .map((group) => ({
            key: group.key,
            endpointId: group.endpointId,
            projectId: group.summary.projectId,
            place: null,
            project: group.project,
            summary: group.summary,
            machineLabel: group.machineLabel
        }));
    const machines = [...new Set(projects.map((project) => project.endpointId))];
    const lists = homeGroups(projects, { ...stores, finishedAt }, new Set(homeChatIds));
    const waiting = lists.waiting.length;

    useEffect(() => {
        usePager.setState({ waiting });

        return () => usePager.setState({ waiting: 0 });
    }, [waiting]);

    return (
        <div className="flex min-w-0 flex-col gap-3">
            <HeldRoutines endpointIds={machines} />
            {before === 'sign-in' && <SignInCard description={t(isDesktop() ? 'shell:start.signInForMachinesApp' : 'shell:start.signInForMachines')} />}
            {(before === 'loading' || before === 'signing-in' || connecting) && (
                <p role="status" className="px-2 text-sm text-text-muted">
                    {t(connecting ? 'own.connecting' : before === 'signing-in' ? 'shell:linkMachine.signingIn' : 'shell:start.lookingUpMachines')}
                </p>
            )}
            <NeedsYou rows={lists.waiting} showMachine={machines.length > 1} />
            <IncompleteSources className="px-2" sources={away} />
            {LISTS.map(
                (list) =>
                    lists[list].length > 0 && (
                        <FoldingSection key={list} id={list} label={t(`own.${list}`)} count={lists[list].length}>
                            {lists[list].map((row) => (
                                <OwnRow key={row.key} row={row} showMachine={machines.length > 1} />
                            ))}
                        </FoldingSection>
                    )
            )}
            <OwnProjects />
            <OwnWays />
        </div>
    );
}
