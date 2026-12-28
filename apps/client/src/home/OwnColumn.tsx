import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { isDesktop } from '@/desktop/bridge';
import { HeldRoutines } from '@/routines/HeldRoutines';
import { useAgentStores } from '@/sidebar/agent-node';
import { IncompleteSources, type IncompleteSource } from '@/sidebar/IncompleteSources';
import { useSidebarGroups } from '@/sidebar/sidebar-groups';
import { useEndpoints } from '@/state/endpoints';
import { listedEndpoints } from '@/state/local-machine';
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

/* The machines whose rows are missing. One that never had a project open is only known by its link. */
function useAwayMachines(incomplete: readonly IncompleteSource[]): IncompleteSource[] {
    const endpoints = useEndpoints((state) => state.endpoints);
    const connections = useConnections();
    const named = new Set(incomplete.map((source) => source.label));
    const failed = listedEndpoints(endpoints).filter(
        ({ id, label }) =>
            !named.has(label) && connections[id]?.status === 'closed' && (connections[id].attempts > 1 || typeof connections[id].failure === 'string')
    );

    return [...incomplete.filter((source) => source.state !== 'loading'), ...failed.map(({ label }) => ({ label, state: 'offline' as const }))];
}

/*
 * Ruimte's own column: what needs a person, what goes on and what ended, over every machine. `homeChatId` is
 * the Home chat, whose questions are answered at the prompt box.
 */
export function OwnColumn({ homeChatId }: { homeChatId: string | null }) {
    const { t } = useTranslation(['home', 'shell']);
    const stores = useAgentStores();
    const { groups, incomplete } = useSidebarGroups(true, null, NOTHING_EXPANDED, stores);
    const away = useAwayMachines(incomplete);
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
            {/* A list that lacks a machine cannot say that nothing waits. */}
            {waiting === 0 && projects.length > 0 && incomplete.length === 0 && away.length === 0 && (
                <p className="px-2 text-xs text-text-faint">{t('shell:attention.empty')}</p>
            )}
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
