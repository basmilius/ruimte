import { create } from 'zustand';
import { useProject } from '@/state/project';

export const useLeaveConflict = create<{ answer: ((leave: boolean) => void) | null }>(() => ({ answer: null }));

/* A person's yes to leaving the project on screen. */
export interface LeaveAnswer {
    /* Whether the edits of the open conflict may go: only while the conflict they were asked about is still the one that stands. */
    dropsConflict(): boolean;
}

export const DROPS_NOTHING: LeaveAnswer = { dropsConflict: () => false };

/*
 * Follows the open conflict until it is settled, which leaving the project does too. The document under it may be
 * replaced meanwhile, since a file that moves again is still the same question.
 */
function openConflict(): LeaveAnswer {
    let stands = true;
    const stop = useProject.subscribe((state) => {
        if (state.conflict === null) {
            stands = false;
            stop();
        }
    });

    return { dropsConflict: () => stands };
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
    // A second question replaces the first, which counts as staying.
    useLeaveConflict.getState().answer?.(false);
    const leaves = await new Promise<boolean>((resolve) => {
        const answer = (leave: boolean): void => {
            if (useLeaveConflict.getState().answer === answer) {
                useLeaveConflict.setState({ answer: null });
            }
            resolve(leave);
        };
        useLeaveConflict.setState({ answer });
    });

    return leaves ? asked : null;
}
