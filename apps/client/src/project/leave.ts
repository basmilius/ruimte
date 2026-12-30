import i18next from 'i18next';
import { confirmLeavingConflict } from '@/project/leave-conflict';
import { projectSwitch } from '@/project/open';
import { DROPS_NOTHING, type LeaveAnswer, useProject } from '@/state/project';
import { textDrafts } from '@/state/text-drafts';
import { toastFailure } from '@/state/toasts';
import { unkeptTextMayGo } from '@/state/unsaved-close';
import { auxWindowId } from '@/state/window-target';
import { fireAndForget } from '@/transport-api/transport';
import { leaveWorkspace, showStart, workspaceIsLive, type Departure } from '@/workspace/connections';

/* The auxiliary windows of a project on its way out, which hold edits of their own. Both answer false, and say so, when one of them keeps the project. */
export interface AuxWindowsOf {
    /* Each writes what it has on screen, and stays open. */
    save(): Promise<boolean>;
    /* Each leaves the project and closes. */
    leave(): Promise<boolean>;
}

/* `unsaved` is a project that could not be saved and is still open, which its caller says. */
export type LeaveOutcome = 'left' | 'stayed' | { unsaved: unknown; leaving: LeaveAnswer };

/* Saves the project, lets go of it and hands it on, in that order. False is a project that stays, and throwing one that could not be saved. */
type Going = (leaving: LeaveAnswer) => Promise<boolean>;

interface Questions {
    confirm(): Promise<LeaveAnswer | null>;
    /* Whose text goes that is only in memory here: that of the whole window when its page may go, or of the project another window opens. */
    text: 'window' | 'project' | 'none';
}

/* The part of an exit that asks nothing any more, with the window to itself. */
async function goHolding(departure: Departure, leaving: LeaveAnswer, go: Going): Promise<LeaveOutcome> {
    const release = departure.hold();

    if (release === null) {
        return 'stayed';
    }

    try {
        return (await go(leaving)) ? 'left' : 'stayed';
    } catch (e) {
        return { unsaved: e, leaving };
    } finally {
        release();
    }
}

/*
 * Every way out of a project a person takes. It asks everything first: about an open conflict, and about text that is
 * kept nowhere. Only then does it take the window, save, let go and hand on, and it never goes back to asking.
 */
export async function leaveAsked(
    departure: Departure,
    { confirm = confirmLeavingConflict, text = 'none' }: Partial<Questions>,
    go: Going
): Promise<LeaveOutcome> {
    const leaving = await confirm();

    if (leaving === null || (text !== 'none' && !(await unkeptTextMayGo(text === 'project' ? departure.key : undefined)))) {
        return 'stayed';
    }

    return goHolding(departure, leaving, go);
}

/* The way out where nothing can wait for an answer. Text that is kept nowhere is asked about all the same, for the next try. */
export async function leaveUnasked(departure: Departure, go: Going): Promise<LeaveOutcome> {
    if (textDrafts.unkept().length > 0) {
        void fireAndForget('unkeptTextMayGo', unkeptTextMayGo());

        return 'stayed';
    }

    return goHolding(departure, DROPS_NOTHING, go);
}

/* Whether the project left. Says why one that could not be saved is still here, unless a conflict nobody was asked about yet says so in its own banner. */
export function saidLeft(outcome: LeaveOutcome): boolean {
    if (typeof outcome === 'string') {
        return outcome === 'left';
    }

    const { conflict, error } = useProject.getState();

    if (outcome.leaving.dropsConflict() || conflict === null) {
        toastFailure(i18next.t('project:error.projectNotSaved'), error === null ? outcome.unsaved : new Error(error));
    }

    return false;
}

/* Closes the project on screen: saved here and in its auxiliary windows, which go first. Answers whether it closed, and says why it could not be saved. */
export async function closeAsked(
    departure: Departure,
    questions: Partial<Questions>,
    aux: AuxWindowsOf | undefined,
    close: (leaving: LeaveAnswer) => Promise<void>
): Promise<boolean> {
    return saidLeft(
        await leaveAsked(departure, questions, async (leaving) => {
            await departure.workspace.connection.projects.saveForLeaving(leaving);

            if ((await aux?.leave()) === false) {
                return false;
            }

            await close(leaving);

            return true;
        })
    );
}

/* The screen of a window that left its project: Home, or nothing for an auxiliary window, which never leaves its project and closes. */
export function showLeft(): void {
    if (auxWindowId() === null) {
        showStart();
    } else {
        window.close();
    }
}

/* Away from the project, which is left as it is on its machine. */
export async function leaveForStart(departure: Departure): Promise<LeaveOutcome> {
    // A project that was let go of and is only still drawn has nothing left to save, unless a switch is about to replace it.
    if (!workspaceIsLive() && !projectSwitch.busy) {
        projectSwitch.dismiss();
        showLeft();

        return 'left';
    }

    return leaveAsked(departure, { text: auxWindowId() === null ? 'none' : 'window' }, async (leaving) => {
        await leaveWorkspace(leaving);
        showLeft();

        return true;
    });
}
