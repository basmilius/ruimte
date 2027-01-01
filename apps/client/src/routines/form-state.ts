import type { RoutineEntry } from '@ruimte/contracts';
import { create } from 'zustand';

export interface RoutineFormRequest {
    /* The machine of the project, where that is not the one the dialog stands on. */
    endpointId?: string;
    projectId: string;
    editing?: RoutineEntry;
    pickProject?: boolean;
    /* Asks which machine as well, and then which project on it. */
    pickMachine?: boolean;
}

export const useRoutineForm = create<{ request: RoutineFormRequest | null; round: number }>(() => ({ request: null, round: 0 }));

export function openRoutineForm(request: RoutineFormRequest): void {
    useRoutineForm.setState((state) => ({ request, round: state.round + 1 }));
}

/* The same form about another machine, with what a person filled in. */
export function moveRoutineForm(endpointId: string): void {
    useRoutineForm.setState(({ request }) => (request === null ? {} : { request: { ...request, endpointId } }));
}

export function closeRoutineForm(): void {
    useRoutineForm.setState({ request: null });
}
