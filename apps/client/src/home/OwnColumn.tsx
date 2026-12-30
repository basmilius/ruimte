import { useNow } from '@adecore/ui';
import type { HomeState, ProjectSummary } from '@ruimte/contracts';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useComputer } from '@/computer/computer';
import { isDesktop } from '@/desktop/bridge';
import { HeldRoutines } from '@/routines/HeldRoutines';
import { useAgentStores, type AgentStores } from '@/sidebar/agent-node';
import { IncompleteSources, type IncompleteSource } from '@/sidebar/IncompleteSources';
import { useSidebarGroups } from '@/sidebar/sidebar-groups';
import { useEndpoints } from '@/state/endpoints';
import { useHome } from '@/state/home';
import { listedEndpoints } from '@/state/local-machine';
import { useProjectList } from '@/state/project-list';
import { useTurnEnds } from '@/state/push-attention';
import { useConnections } from '@/transport/status';
import { onFirstTry } from './first-try';
import { FoldingSection } from './FoldingSection';
import { useHomeMachine, type HomeMachine } from './home-machine';
import { NeedsYou } from './NeedsYou';
import { homeGroups, type HomeProject, type HomeRow } from './own-rows';
import { OwnProjects } from './OwnProjects';
import { OwnRow } from './OwnRow';
import { OwnWays, SignInCard } from './OwnWays';
import { usePager } from './pager-state';
import { byWait, replacedRows } from './replaced-rows';
import { useWays } from './ways';

const NOTHING_EXPANDED: ReadonlySet<string> = new Set();
/* Stands in while the list of projects names no Chats. */
const UNLISTED_CHATS: Omit<ProjectSummary, 'projectId'> = {
    name: 'Chats',
    color: '',
    folder: '/',
    lastOpenedAt: 0,
    available: true,
    icon: { kind: 'initial', value: 'C' },
    nameSource: 'folder',
    scratch: true
};
const LISTS = ['working', 'stopped', 'finished'] as const;
const MINUTE_MS = 60_000;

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
 * The chats of Home that wait on a person past the prompt box. On a machine Home is no longer on, that is every chat
 * it had there, since no box asks for the last one either.
 */
function useReplacedRows(machine: HomeMachine | null, home: HomeState | null, stores: AgentStores): HomeRow[] {
    const { t } = useTranslation('home');
    const listed = useProjectList((state) => state.projects);
    const approvals = useComputer((state) => state.approvals);
    const kept = useHome((state) => state.chats);
    const connections = useConnections();
    const { machine: keeper, machines } = useHomeMachine();

    return machines.flatMap(({ id: endpointId, name }) => {
        const leaving = machine === null ? [] : (home?.leaving ?? []).map(({ chatId }) => chatId);
        const chatIds = endpointId === keeper?.id ? leaving : connections[endpointId]?.status === 'open' ? (kept[endpointId] ?? []) : [];
        const chats = listed.find((row) => row.endpointId === endpointId && row.summary.scratch === true)?.summary;

        return replacedRows(
            {
                endpointId,
                machineLabel: name,
                summary: chats ?? { ...UNLISTED_CHATS, projectId: '' },
                chatIds,
                approvals: approvals[endpointId] ?? [],
                untitled: t('needsYou.replaced')
            },
            stores
        );
    });
}

/*
 * Ruimte's own column: what needs a person, what goes on and what ended, over every machine. Of the chats of Home
 * only the ones past the prompt box wait here, since that asks for the last one. `machine` is null while that of Home is away.
 */
export function OwnColumn({ machine, home, startsOnPage }: { machine: HomeMachine | null; home: HomeState | null; startsOnPage: boolean }) {
    const { t } = useTranslation(['home', 'shell']);
    const stores = useAgentStores();
    const turnEnds = useTurnEnds();
    const now = useNow(MINUTE_MS);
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
    const homeChats = useHome((state) => state.chats);
    const lists = homeGroups(projects, { ...stores, turnEnds }, new Set(Object.values(homeChats).flat()), now);
    const replaced = useReplacedRows(machine, home, stores);
    const waits = replaced.length === 0 ? lists.waiting : byWait([...lists.waiting, ...replaced]);
    const waiting = waits.length;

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
            <NeedsYou rows={waits} showMachine={machines.length > 1} />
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
            <OwnWays startsOnPage={startsOnPage} />
        </div>
    );
}
