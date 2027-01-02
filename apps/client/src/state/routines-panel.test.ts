import { describe, expect, test } from 'bun:test';
import { useHomePanel } from '@/state/home-panel';
import {
    changeRoutineCard,
    openRoutineCard,
    setRoutinesDay,
    setRoutinesScope,
    setRoutinesView,
    showRoutine,
    showRoutineRun,
    toggleRoutines,
    useRoutinesPanel
} from '@/state/routines-panel';

const MORNING = { projectId: 'project-atlas', routineId: 'morning' };

function openCard(): void {
    openRoutineCard({ ...MORNING, moment: 'newest', rowKey: 'next/morning', expanded: false });
}

describe('the Routines panel', () => {
    test('opens on the view picked last, at today with nothing beside it, and keeps the scope', () => {
        toggleRoutines();
        setRoutinesScope('all');
        setRoutinesView('week');
        setRoutinesDay('2026-10-20');
        openCard();
        toggleRoutines();
        expect(useHomePanel.getState()).toMatchObject({ open: false });

        toggleRoutines();
        expect(useHomePanel.getState()).toMatchObject({ open: true, kind: 'routines' });
        expect(useRoutinesPanel.getState()).toEqual({ view: 'week', picked: 'week', day: null, scope: 'all', card: null });
    });

    test('closes the card with another view, day or scope, whose rows are others', () => {
        for (const change of [() => setRoutinesView('results'), () => setRoutinesDay('2026-10-20'), () => setRoutinesScope('all')]) {
            openCard();
            change();
            expect(useRoutinesPanel.getState().card).toBeNull();
        }
    });

    test('a routine shown from elsewhere is under what comes next, in every project where it is not of the open one', () => {
        setRoutinesView('results');
        showRoutineRun({ ...MORNING, runId: 'run-1' });
        expect(useHomePanel.getState()).toMatchObject({ open: true, kind: 'routines' });
        expect(useRoutinesPanel.getState()).toMatchObject({ view: 'next', scope: 'all', card: { ...MORNING, moment: { runId: 'run-1' }, expanded: false } });

        toggleRoutines();
        toggleRoutines();
        expect(useRoutinesPanel.getState()).toMatchObject({ view: 'results', card: null });
    });

    test('another run keeps the size of the card, and another routine starts small', () => {
        showRoutine(MORNING);
        changeRoutineCard({ expanded: true, tab: 'settings' });
        changeRoutineCard({ moment: { runId: 'run-2' }, tab: null });
        expect(useRoutinesPanel.getState().card).toMatchObject({ moment: { runId: 'run-2' }, tab: null, expanded: true });

        showRoutine({ ...MORNING, routineId: 'nightly' });
        expect(useRoutinesPanel.getState().card).toMatchObject({ routineId: 'nightly', expanded: false });
    });
});
