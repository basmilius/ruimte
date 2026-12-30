/* A person's yes to leaving the project on screen. It is asked again right where the edits go, since it covers only what they were asked about. */
export interface LeaveAnswer {
    /* Whether the edits of the open conflict may go: only in the project and for the conflict they were asked about. */
    dropsConflict(): boolean;
}

export const DROPS_NOTHING: LeaveAnswer = { dropsConflict: () => false };
