import type { CloseAnswer } from '@ruimte/desktop-bridge';
import { desktop } from '@/desktop/bridge';
import { basenameOf } from '@/paths/file-path';
import { askToLeave, confirmLeavingConflict } from '@/project/leave-conflict';
import { splitKey } from '@/state/keys';
import { useProject } from '@/state/project';
import { textDrafts } from '@/state/text-drafts';
import { workspaceIsLive } from '@/workspace/connections';
import { windowWorkspace } from '@/workspace/window';

/* Long enough for a slow machine; a person who closes a window waits no longer without a word. */
const SAVE_WAIT_MS = 5000;

/* Comes before the wait above, and the shell gives a page that asks nothing ten seconds in all. */
const TEXT_WAIT_MS = 3000;

type After = (run: () => void, ms: number) => () => void;

function afterTimeout(run: () => void, ms: number): () => void {
    const timer = setTimeout(run, ms);

    return () => clearTimeout(timer);
}

async function saveWithin(save: Promise<unknown>, ms: number, after: After): Promise<boolean> {
    const { promise: late, resolve } = Promise.withResolvers<boolean>();
    const cancel = after(() => resolve(false), ms);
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

/* The names of the files whose text goes with this window: the browser storage has no room for it, and their machine did not take it just now. */
export async function filesToLose(after: After = afterTimeout): Promise<string[]> {
    const saves = textDrafts.lostWithPage().map(({ key }) => {
        const { endpointId, id } = splitKey(key);

        return textDrafts.save(endpointId, id, 'afterDelay');
    });

    if (saves.length === 0) {
        return [];
    }

    await saveWithin(Promise.all(saves), TEXT_WAIT_MS, after);

    return textDrafts.lostWithPage().map(({ path }) => basenameOf(path));
}

let letGo = false;

/* A window that gave its views or its project away asks about no text on its way out, since one that stayed would show and save nothing. */
export function setLetGo(gone: boolean): void {
    letGo = gone;
}

/* Whether the person lets go of text that is kept nowhere; true at once when there is none. */
async function mayLoseText(asking: () => void, after: After): Promise<boolean> {
    const ask = desktop()?.askToLoseText;

    if (ask === undefined || letGo) {
        return true;
    }

    const files = await filesToLose(after);

    if (files.length === 0) {
        return true;
    }

    asking();

    // The window may have let go while the question stood.
    return (await ask(files)) || letGo;
}

/*
 * Whether this window may close: what it shows is saved, or kept on this computer for the next open, or
 * the person lets it go. The project stays live, since another window can still call a quit off.
 */
async function mayClose(asking: () => void, after: After): Promise<boolean> {
    // First, since a person who stays for it finds nothing else saved or dropped.
    if (!(await mayLoseText(asking, after))) {
        return false;
    }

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
        await projects.flushOrDrop(leaving);
    };

    if (await saveWithin(save(), SAVE_WAIT_MS, after)) {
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

    letGo = false;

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
