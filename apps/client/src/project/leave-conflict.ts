import { create } from 'zustand';
import { currentProjectKey, DROPS_NOTHING, type LeaveAnswer, useProject } from '@/state/project';

/* A project about to be deleted, with the line that names what is not saved in it. */
interface Deleting {
    readonly name: string;
    readonly lost: string;
}

/* What would lose the edits: an open conflict, a save that failed on the way out, or a deletion. */
export type LeaveReason = 'conflict' | 'unsaved' | Deleting;

export const useLeaveConflict = create<{ answer: ((leave: boolean) => void) | null; reason: LeaveReason }>(() => ({ answer: null, reason: 'conflict' }));

/* Whether the person leaves without the edits that cannot be saved. */
export function askToLeave(reason: LeaveReason): Promise<boolean> {
    // A second question replaces the first, which counts as staying.
    useLeaveConflict.getState().answer?.(false);

    return new Promise<boolean>((resolve) => {
        const answer = (leave: boolean): void => {
            if (useLeaveConflict.getState().answer === answer) {
                useLeaveConflict.setState({ answer: null });
            }

            resolve(leave);
        };

        useLeaveConflict.setState({ answer, reason });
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

    if (!(await askToLeave('conflict'))) {
        asked.stop();

        return null;
    }

    return asked;
}
