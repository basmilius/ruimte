import type { CloseAnswer } from '@ruimte/desktop-bridge';
import { desktop } from '@/desktop/bridge';
import { askToLeave, confirmLeavingConflict } from '@/project/leave-conflict';
import { useProject } from '@/state/project';
import { workspaceIsLive } from '@/workspace/connections';
import { windowWorkspace } from '@/workspace/window';

/* Long enough for a slow machine; a person who closes a window waits no longer without a word. */
const SAVE_WAIT_MS = 5000;

type After = (run: () => void, ms: number) => () => void;

function afterTimeout(run: () => void, ms: number): () => void {
    const timer = setTimeout(run, ms);

    return () => clearTimeout(timer);
}

async function saveWithin(save: Promise<unknown>, after: After): Promise<boolean> {
    const { promise: late, resolve } = Promise.withResolvers<boolean>();
    const cancel = after(() => resolve(false), SAVE_WAIT_MS);
    const saved = await Promise.race([
        save.then(
            () => true,
            () => false
        ),
        late
    ]);
    cancel();

    return saved;
}

/*
 * Whether this window may close: what it shows is saved, or kept on this computer for the next open, or
 * the person lets it go. The project stays live, since another window can still call a quit off.
 */
async function mayClose(asking: () => void, after: After): Promise<boolean> {
    const workspace = windowWorkspace();

    if (workspace === null || !workspaceIsLive()) {
        return true;
    }

    const { drawings, diagrams, projects } = workspace.connection;

    if (useProject.getState().conflict !== null) {
        asking();
    }

    const leaving = await confirmLeavingConflict();

    if (leaving === null) {
        return false;
    }

    const save = async (): Promise<void> => {
        await Promise.all([drawings.flushOrKeep(), diagrams.flushOrKeep()]);

        if (!leaving.dropsConflict()) {
            await projects.flush();
        }
    };

    if (await saveWithin(save(), after)) {
        return true;
    }

    asking();

    return askToLeave(useProject.getState().conflict === null ? 'unsaved' : 'conflict');
}

/* Answers the shell when this window is about to close, which holds it open until then. */
export function startWindowClosing(after: After = afterTimeout): () => void {
    const shell = desktop();

    if (!shell?.onWindowClosing || !shell.answerWindowClosing) {
        return () => undefined;
    }

    const answer = (what: CloseAnswer): void => shell.answerWindowClosing?.(what);

    const stop = shell.onWindowClosing(() => {
        void mayClose(() => answer('asking'), after).then(
            (closes) => answer(closes ? 'close' : 'stay'),
            () => answer('close')
        );
    });
    answer('ready');

    return stop;
}
