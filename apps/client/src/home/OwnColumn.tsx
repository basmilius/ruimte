import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { isDesktop } from '@/desktop/bridge';
import { useMachineEntries } from '@/machines/use-machine-entries';
import { HeldRoutines } from '@/routines/HeldRoutines';
import { useRoutineLists } from '@/routines/routine-list';
import { useAgentStores } from '@/sidebar/agent-node';
import { IncompleteSources, type IncompleteSource } from '@/sidebar/IncompleteSources';
import { useSidebarGroups } from '@/sidebar/sidebar-groups';
import { useEndpoints } from '@/state/endpoints';
import { listedEndpoints } from '@/state/local-machine';
import { machineAnswers } from '@/transport/features';
import { useConnections } from '@/transport/status';
import { FoldingSection } from './FoldingSection';
import { NeedsYou } from './NeedsYou';
import { homeGroups, type HomeProject } from './own-rows';
import { OwnRow } from './OwnRow';
import { OwnWays, SignInCard } from './OwnWays';
import { usePager } from './pager-state';
import { RecentProjects } from './RecentProjects';
import { useWays } from './ways';

const NOTHING_EXPANDED: ReadonlySet<string> = new Set();
const LISTS = ['working', 'stopped', 'finished'] as const;

/* The machines whose rows are missing, all or those of its routines. One that never had a project open is only known by its link. */
function useAwayMachines(incomplete: readonly IncompleteSource[], withProjects: readonly string[]): { away: IncompleteSource[]; complete: boolean } {
    const endpoints = listedEndpoints(useEndpoints((state) => state.endpoints));
    // A machine of the account has no row until its link is asked for.
    const unopened = useMachineEntries().some((entry) => entry.endpoint === null);
    const connections = useConnections();
    const routines = useRoutineLists((state) => state.lists);
    const unread = endpoints.filter(
        ({ id }) => withProjects.includes(id) && machineAnswers(connections[id], 'routine.list') && routines[id]?.status !== 'ready'
    );
    const named = new Set(incomplete.map((source) => source.endpointId));
    const failed = endpoints.filter(
        ({ id }) => !named.has(id) && connections[id]?.status === 'closed' && (connections[id].attempts > 1 || typeof connections[id].failure === 'string')
    );

    return {
        away: [
            ...incomplete.filter((source) => source.state !== 'loading'),
            ...failed.map(({ id, label }) => ({ label, endpointId: id, state: 'offline' as const })),
            ...unread.filter(({ id }) => routines[id]?.status === 'failed').map(({ id, label }) => ({ label, endpointId: id, state: 'routines' as const }))
        ],
        complete: incomplete.length === 0 && !unopened && unread.length === 0 && endpoints.every(({ id }) => connections[id]?.status === 'open')
    };
}

/*
 * Ruimte's own column: what needs a person, what goes on and what ended, over every machine. `homeChatId` is
 * the Home chat, whose questions are answered at the prompt box.
 */
export function OwnColumn({ homeChatId }: { homeChatId: string | null }) {
    const { t } = useTranslation(['home', 'shell']);
    const stores = useAgentStores();
    const { groups, incomplete } = useSidebarGroups(true, null, NOTHING_EXPANDED, stores);
    const { before } = useWays();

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
    const { away, complete } = useAwayMachines(incomplete, machines);
    const lists = homeGroups(projects, stores, new Set(homeChatId === null ? [] : [homeChatId]));
    const waiting = lists.waiting.length;

    useEffect(() => {
        usePager.setState({ waiting });

        return () => usePager.setState({ waiting: 0 });
    }, [waiting]);

    return (
        <div className="flex min-w-0 flex-col gap-3">
            <HeldRoutines endpointIds={machines} />
            {before === 'sign-in' && <SignInCard description={t(isDesktop() ? 'shell:start.signInForMachinesApp' : 'shell:start.signInForMachines')} />}
            {(before === 'loading' || before === 'signing-in') && (
                <p role="status" className="px-2 text-sm text-text-muted">
                    {t(before === 'signing-in' ? 'shell:linkMachine.signingIn' : 'shell:start.lookingUpMachines')}
                </p>
            )}
            <NeedsYou rows={lists.waiting} showMachine={machines.length > 1} />
            <IncompleteSources className="px-2" sources={away} />
            {/* A list that lacks a machine, or still waits for one, cannot say that nothing waits. */}
            {waiting === 0 && projects.length > 0 && complete && <p className="px-2 text-xs text-text-faint">{t('shell:attention.empty')}</p>}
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
            <RecentProjects />
            <OwnWays />
        </div>
    );
}
