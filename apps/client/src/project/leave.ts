import i18next from 'i18next';
import { confirmLeavingConflict } from '@/project/leave-conflict';
import { DROPS_NOTHING, type LeaveAnswer, useProject } from '@/state/project';
import { textDrafts } from '@/state/text-drafts';
import { toastFailure } from '@/state/toasts';
import { unkeptTextMayGo } from '@/state/unsaved-close';
import { auxWindowId } from '@/state/window-target';
import { fireAndForget } from '@/transport-api/transport';
import { leaveWorkspace, showStart, type Departure } from '@/workspace/connections';

/* The auxiliary windows of a project on its way out, which hold edits of their own. Both answer false, and say so, when one of them keeps the project. */
export interface AuxWindowsOf {
    /* Each writes what it has on screen, and stays open. */
    save(): Promise<boolean>;
    /* Each leaves the project and closes. */
    leave(): Promise<boolean>;
}

/* Why the project stays in this window. A conflict nobody was asked about yet has its own banner on screen. */
export function sayNotSaved(departure: Departure, leaving: LeaveAnswer, e: unknown): void {
    const { conflict, error } = departure.onScreen() ? useProject.getState() : { conflict: null, error: null };

    if (leaving.dropsConflict() || conflict === null) {
        toastFailure(i18next.t('project:error.projectNotSaved'), error === null ? e : new Error(error));
    }
}

export async function saveDeparture(departure: Departure, leaving: LeaveAnswer): Promise<void> {
    await departure.workspace.connection.projects.saveForLeaving(leaving);
}

/* Whether a step of an exit went through. False for a project that is no longer open here, and for an edit that stopped it, which it says. */
export async function stepped(
    departure: Departure,
    leaving: LeaveAnswer,
    step: (departure: Departure, leaving: LeaveAnswer) => Promise<void>
): Promise<boolean> {
    if (!departure.stands()) {
        return false;
    }

    try {
        await step(departure, leaving);
    } catch (e) {
        sayNotSaved(departure, leaving, e);

        return false;
    }

    return true;
}

interface Questions {
    confirm(): Promise<LeaveAnswer | null>;
    /* Whose text goes that is only in memory here: that of the whole window when its page may go, or of the project another window opens. */
    text: 'window' | 'project' | 'none';
}

/*
 * What every exit asks before it saves or lets go of anything: about an open conflict, and about text that is kept
 * nowhere. Null is a project that stays, which the person chose, or one that is no longer on screen. The answer holds
 * only as long as its conflict, so an exit hands it on to where the edits go.
 */
export async function readyToLeave(
    departure: Departure,
    { confirm = confirmLeavingConflict, text = 'none' }: Partial<Questions> = {}
): Promise<LeaveAnswer | null> {
    if (!departure.stands()) {
        return null;
    }

    const leaving = await confirm();

    if (leaving === null || !departure.stands()) {
        return null;
    }

    if (text !== 'none' && !(await unkeptTextMayGo(text === 'project' ? departure.key : undefined))) {
        return null;
    }

    return departure.stands() ? leaving : null;
}

/* The save where nothing can wait for an answer. Text that is kept nowhere is asked about all the same, for the next try. */
export async function savedUnasked(departure: Departure, save = saveDeparture): Promise<boolean> {
    if (textDrafts.unkept().length > 0) {
        void fireAndForget('unkeptTextMayGo', unkeptTextMayGo());

        return false;
    }

    return (await stepped(departure, DROPS_NOTHING, save)) && departure.stands();
}

/* The screen of a window that left its project: Home, or nothing for an auxiliary window, which never leaves its project and closes. */
export function showLeft(close: () => void = () => window.close()): void {
    if (auxWindowId() === null) {
        showStart();
    } else {
        close();
    }
}

/* `unsaved` is a project that could be neither saved nor kept, which its caller says. */
export type LeaveOutcome = 'left' | 'stayed' | { unsaved: unknown; leaving: LeaveAnswer };

/* Away from the project, which is left as it is on its machine. */
export async function leaveForStart(departure: Departure): Promise<LeaveOutcome> {
    const leaving = await readyToLeave(departure);

    if (leaving === null) {
        return 'stayed';
    }

    try {
        await leaveWorkspace(leaving, departure.workspace);
    } catch (e) {
        return departure.onScreen() ? { unsaved: e, leaving } : 'stayed';
    }

    if (!departure.onScreen()) {
        return 'stayed';
    }

    showLeft();

    return 'left';
}
