import i18next from 'i18next';
import { confirmLeavingConflict } from '@/project/leave-conflict';
import { DROPS_NOTHING, type LeaveAnswer } from '@/state/leave-answer';
import { useProject } from '@/state/project';
import { textDrafts } from '@/state/text-drafts';
import { toastFailure } from '@/state/toasts';
import { unkeptTextMayGo } from '@/state/unsaved-close';
import { fireAndForget } from '@/transport-api/transport';
import { leaveWorkspace, showStart } from '@/workspace/connections';
import { windowWorkspace } from '@/workspace/window';

/* The auxiliary windows of a project on its way out, which hold edits of their own. Both answer false, and say so, when one of them keeps the project. */
export interface AuxWindowsOf {
    /* Each writes what it has on screen, and stays open. */
    save(): Promise<boolean>;
    /* Each leaves the project and closes. */
    leave(): Promise<boolean>;
}

export const NO_AUX_WINDOWS: AuxWindowsOf = { save: async () => true, leave: async () => true };

/* Why the project stays in this window. A conflict nobody was asked about yet has its own banner on screen. */
export function sayNotSaved(leaving: LeaveAnswer, e: unknown): void {
    const { conflict, error } = useProject.getState();

    if (leaving.dropsConflict() || conflict === null) {
        toastFailure(i18next.t('project:error.projectNotSaved'), error === null ? e : new Error(error));
    }
}

export async function saveWorkspace(leaving: LeaveAnswer): Promise<void> {
    await windowWorkspace()?.connection.projects.saveForLeaving(leaving);
}

/* Whether everything on screen reached its files or is kept for the next open, but for the edits of a conflict the person leaves behind. Says so when it did not. */
export async function savedFor(leaving: LeaveAnswer, save: typeof saveWorkspace = saveWorkspace): Promise<boolean> {
    try {
        await save(leaving);

        return true;
    } catch (e) {
        sayNotSaved(leaving, e);

        return false;
    }
}

interface Exit {
    confirm(): Promise<LeaveAnswer | null>;
    save(leaving: LeaveAnswer): Promise<void>;
    /* The page of this window may go, or another one opens the project, and neither has the text that is only in memory here. */
    takesText: boolean;
}

/*
 * What every exit does before it lets go of anything: ask about an open conflict, ask about text that is kept nowhere,
 * and save the rest last, so nothing typed during a question is missed. Null is a project that stays, which the
 * person chose or was told. The answer holds only as long as its conflict, so an exit hands it on to where the edits go.
 */
export async function readyToLeave({ confirm = confirmLeavingConflict, save, takesText = false }: Partial<Exit> = {}): Promise<LeaveAnswer | null> {
    const workspace = windowWorkspace();
    const leaving = await confirm();

    if (leaving === null || (takesText && !(await unkeptTextMayGo())) || windowWorkspace() !== workspace) {
        return null;
    }

    return (await savedFor(leaving, save)) ? leaving : null;
}

/* The same where nothing can wait for an answer. Text that is kept nowhere is asked about all the same, for the next try. */
export async function savedUnasked(save?: Exit['save']): Promise<boolean> {
    if (textDrafts.unkept().length > 0) {
        void fireAndForget('unkeptTextMayGo', unkeptTextMayGo());

        return false;
    }

    return savedFor(DROPS_NOTHING, save);
}

/* `unsaved` is a project that could be neither saved nor kept, which its caller says. */
export type LeaveOutcome = 'left' | 'stayed' | { unsaved: unknown; leaving: LeaveAnswer };

/* To the start screen, with the project left as it is on its machine. */
export async function leaveForStart(): Promise<LeaveOutcome> {
    const workspace = windowWorkspace();
    const leaving = await confirmLeavingConflict();

    if (leaving === null || windowWorkspace() !== workspace) {
        return 'stayed';
    }

    try {
        await leaveWorkspace(leaving);
    } catch (e) {
        return { unsaved: e, leaving };
    }

    if (windowWorkspace() !== workspace) {
        return 'stayed';
    }

    showStart();

    return 'left';
}
