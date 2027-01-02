import { z } from 'zod';
import { create } from 'zustand';
import { toggleHomePanel, useHomePanel } from '@/state/home-panel';
import { currentProjectKey, useCurrentProjectKey, useProject } from '@/state/project';
import { storedJson } from '@/state/stored-json';
import { useShownPanel, useUi } from '@/state/ui';

export const ROUTINES_PANEL_KIND = 'routines';

export interface RoutineRef {
    /* The machine it is on, where the panel shows more than one. */
    endpointId?: string;
    projectId: string;
    routineId: string;
}

const RoutinesViewSchema = z.enum(['next', 'week', 'results']);
export type RoutinesView = z.infer<typeof RoutinesViewSchema>;

export type RoutinesScope = 'project' | 'all';

export type RoutineTab = 'result' | 'chat' | 'settings';

/* Which run of a routine is open. `next` is its coming time, which has no run yet. */
export type RoutineMoment = { runId: string } | 'newest' | 'next';

/* A routine opened over the work, beside the panel. */
export interface RoutineCard extends RoutineRef {
    moment: RoutineMoment;
    /* The row it was opened from. Null where no row was: the card then stands at the first row of its routine. */
    rowKey: string | null;
    /* As a window over the whole page, with all of the routine's runs. */
    expanded: boolean;
    /* What a person picked; null shows what suits the run. */
    tab: RoutineTab | null;
    /* The project on screen as it opened, null for Home: a card never stands over another one. */
    over: string | null;
}

interface RoutinesPanel {
    view: RoutinesView;
    /* The view a person picked last, which the panel opens on, also after a reload. */
    picked: RoutinesView;
    /* The day of the week a person looks at, `YYYY-MM-DD`; null is today. */
    day: string | null;
    scope: RoutinesScope;
    card: RoutineCard | null;
}

const storedView = storedJson('ruimte.routines.view', RoutinesViewSchema);

const picked = storedView.read() ?? 'next';

/* The Routines panel, one per window: what this client shows, never written to a project file. */
export const useRoutinesPanel = create<RoutinesPanel>(() => ({ view: picked, picked, day: null, scope: 'project', card: null }));

function panelOpen(): boolean {
    if (currentProjectKey() === null) {
        const { open, kind } = useHomePanel.getState();

        return open && kind === ROUTINES_PANEL_KIND;
    }

    const { open, kind } = useUi.getState().panel;

    return open && kind === ROUTINES_PANEL_KIND;
}

/* Whether the panel is on screen, on Home or in a project. */
export function useRoutinesPanelShown(): boolean {
    const onHome = useProject((state) => state.current === null);
    const home = useHomePanel((state) => state.open && state.kind === ROUTINES_PANEL_KIND);
    const panel = useShownPanel();

    return onHome ? home : panel.open && panel.kind === ROUTINES_PANEL_KIND;
}

/* The card of what is on screen now; one left over from another project is none. */
export function useRoutineCard(): RoutineCard | null {
    const over = useCurrentProjectKey();

    return useRoutinesPanel((state) => (state.card?.over === over ? state.card : null));
}

export function openRoutinesPanel(): void {
    if (currentProjectKey() === null) {
        useHomePanel.setState({ open: true, kind: ROUTINES_PANEL_KIND });
    } else {
        useUi.getState().setPanel({ open: true, kind: ROUTINES_PANEL_KIND });
    }
}

/* Opens on the view a person picked last, at today and with nothing open beside it. The scope stays. */
export function toggleRoutines(): void {
    if (!panelOpen()) {
        useRoutinesPanel.setState((state) => ({ view: state.picked, day: null, card: null }));
    }

    if (currentProjectKey() === null) {
        toggleHomePanel(ROUTINES_PANEL_KIND);
    } else {
        useUi.getState().togglePanel(ROUTINES_PANEL_KIND);
    }
}

export function closeRoutineCard(): void {
    if (useRoutinesPanel.getState().card !== null) {
        useRoutinesPanel.setState({ card: null });
    }
}

export function openRoutineCard(card: Omit<RoutineCard, 'over' | 'tab'>): void {
    useRoutinesPanel.setState({ card: { ...card, tab: null, over: currentProjectKey() } });
}

/* Another run, tab or size of the card that is open. */
export function changeRoutineCard(change: Partial<Pick<RoutineCard, 'moment' | 'tab' | 'expanded'>>): void {
    useRoutinesPanel.setState(({ card }) => (card === null ? {} : { card: { ...card, ...change } }));
}

/* The run a person just started, unless they went on to another routine while the machine started it. */
export function showStartedRun({ endpointId, projectId, routineId }: RoutineRef, runId: string): void {
    const { card } = useRoutinesPanel.getState();
    const same = card?.routineId === routineId && card.projectId === projectId && (card.endpointId === undefined || card.endpointId === endpointId);

    if (same) {
        changeRoutineCard({ moment: { runId }, tab: null });
    }
}

/* What shows a routine instead in a window without the panel. */
let elsewhere: ((routine: RoutineRef, moment: RoutineMoment) => void) | null = null;

export function provideRoutinesElsewhere(show: typeof elsewhere): void {
    elsewhere = show;
}

/* Shows a routine from anywhere: in the panel, on what comes next, with its card open. The view a person picked stays picked. */
export function showRoutine(routine: RoutineRef, moment: RoutineMoment = 'newest'): void {
    if (elsewhere !== null) {
        elsewhere(routine, moment);

        return;
    }

    const { scope } = useRoutinesPanel.getState();
    const own = useProject.getState().current?.projectId === routine.projectId;

    useRoutinesPanel.setState({ view: 'next', day: null, scope: own ? scope : 'all' });
    openRoutinesPanel();
    openRoutineCard({ ...routine, moment, rowKey: null, expanded: false });
}

export function showRoutineRun({ runId, ...routine }: RoutineRef & { runId: string }): void {
    showRoutine(routine, { runId });
}

/* Another view, day or scope has other rows, so the card of a row goes with the old ones. */
export function setRoutinesView(view: RoutinesView): void {
    storedView.write(view);
    useRoutinesPanel.setState({ view, picked: view, card: null });
}

export function setRoutinesDay(day: string | null): void {
    useRoutinesPanel.setState({ day, card: null });
}

export function setRoutinesScope(scope: RoutinesScope): void {
    useRoutinesPanel.setState({ scope, card: null });
}
