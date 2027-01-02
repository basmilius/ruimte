import type { RoutineEntry } from '@ruimte/contracts';
import { create } from 'zustand';
import { currentProjectKey, useCurrentProjectKey } from '@/state/project';
import { closeRoutineCard, openRoutinesPanel, useRoutinesPanel } from '@/state/routines-panel';

export interface RoutineFormRequest {
    /* The machine of the project, where that is not the one the panel stands on. */
    endpointId?: string;
    projectId: string;
    editing?: RoutineEntry;
    pickProject?: boolean;
    /* Asks which machine as well, and then which project on it. */
    pickMachine?: boolean;
}

interface RoutineFormState {
    request: RoutineFormRequest | null;
    round: number;
    /* As a window over the whole page rather than a card beside the panel. */
    expanded: boolean;
    /* The project on screen as it opened, null for Home: a form never stands over another one. */
    over: string | null;
}

export const useRoutineForm = create<RoutineFormState>(() => ({ request: null, round: 0, expanded: false, over: null }));

/*
 * Opens the form where the card of a routine stands, which comes back once an edit of that routine is given up. One that
 * is open stays as it is until a person saves or cancels it, with what they filled in.
 */
export function openRoutineForm(request: RoutineFormRequest): void {
    const open = useRoutineForm.getState();

    if (open.request !== null && open.over === currentProjectKey()) {
        openRoutinesPanel();

        return;
    }

    const { card } = useRoutinesPanel.getState();
    const ofCard = card !== null && request.editing !== undefined && card.routineId === request.editing.routine.id && card.projectId === request.projectId;

    if (!ofCard) {
        closeRoutineCard();
    }

    openRoutinesPanel();
    useRoutineForm.setState((state) => ({ request, round: state.round + 1, expanded: ofCard && card.expanded, over: currentProjectKey() }));
}

/* What the form on screen is about, null while there is none. */
export function useRoutineFormRequest(): RoutineFormRequest | null {
    const over = useCurrentProjectKey();

    return useRoutineForm((state) => (state.over === over ? state.request : null));
}

export function expandRoutineForm(): void {
    useRoutineForm.setState({ expanded: true });
}

/* The same form about another machine, with what a person filled in. */
export function moveRoutineForm(endpointId: string): void {
    useRoutineForm.setState(({ request }) => (request === null ? {} : { request: { ...request, endpointId } }));
}

export function closeRoutineForm(): void {
    useRoutineForm.setState({ request: null });
}
