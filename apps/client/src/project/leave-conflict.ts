import { create } from 'zustand';
import { currentProjectKey, DROPS_NOTHING, type LeaveAnswer, useProject } from '@/state/project';

/* A project about to be deleted while something of it is not saved, with the line that names what. */
interface Deleting {
    name: string;
    lost: string;
}

interface LeaveQuestion {
    answer: ((leave: boolean) => void) | null;
    /* Null when the project is left or closed; stays after the answer, so the words hold while the dialog goes. */
    deleting: Deleting | null;
}

export const useLeaveConflict = create<LeaveQuestion>(() => ({ answer: null, deleting: null }));

function ask(deleting: Deleting | null): Promise<boolean> {
    // A second question replaces the first, which counts as staying.
    useLeaveConflict.getState().answer?.(false);

    return new Promise<boolean>((resolve) => {
        const answer = (leave: boolean): void => {
            if (useLeaveConflict.getState().answer === answer) {
                useLeaveConflict.setState({ answer: null });
            }

            resolve(leave);
        };

        useLeaveConflict.setState({ answer, deleting });
    });
}

/*
 * Follows the open conflict until it is settled or another project takes the window. The document under it may be
 * replaced meanwhile, since a file that moves again is still the same question. `stop` is for a person who stays.
 */
function openConflict(): LeaveAnswer & { stop(): void } {
    const project = currentProjectKey();
    let stands = true;
    const stop = useProject.subscribe((state) => {
        if (state.conflict === null || currentProjectKey() !== project) {
            stands = false;
            stop();
        }
    });

    return { dropsConflict: () => stands, stop };
}

/*
 * Asked before the project on screen is switched away from or closed. While the conflict dialog is
 * open nothing saves, so leaving then drops every edit made since. Without a conflict the answer is
 * yes at once, and null is a person who stays.
 */
export async function confirmLeavingConflict(): Promise<LeaveAnswer | null> {
    if (useProject.getState().conflict === null) {
        return DROPS_NOTHING;
    }
    const asked = openConflict();

    if (!(await ask(null))) {
        asked.stop();

        return null;
    }

    return asked;
}

/* Asked before a project with unsaved work is deleted. False is a person who keeps it. */
export function confirmDeletingUnsaved(name: string, lost: string): Promise<boolean> {
    return ask({ name, lost });
}
