import type { CloseAnswer } from '@ruimte/desktop-bridge';
import { desktop } from '@/desktop/bridge';
import { basenameOf } from '@/paths/file-path';
import { askToLeave, confirmLeavingConflict } from '@/project/leave-conflict';
import { splitKey } from '@/state/keys';
import { useProject } from '@/state/project';
import { isUnsavedDraft, textDrafts, useTextDrafts, type UnsavedText } from '@/state/text-drafts';
import { workspaceIsLive } from '@/workspace/connections';
import { windowWorkspace } from '@/workspace/window';

/* Long enough for a slow machine; a person who closes a window waits no longer without a word. */
const SAVE_WAIT_MS = 5000;

/* Comes before the wait above, and the shell gives a page that asks nothing ten seconds in all. */
const TEXT_WAIT_MS = 3000;

/* For text typed during those two, and with them still within the ten seconds. */
const LATE_TEXT_WAIT_MS = 1000;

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

/* The text the person lets go of with this window, until it turns out to stay open. */
let agreed: readonly UnsavedText[] = [];

/* The question that is up now. A second close of this window takes its answer. */
let question: Promise<boolean> | null = null;

export function forgetAgreed(): void {
    agreed = [];
}

function isAgreed({ key, text }: UnsavedText): boolean {
    return agreed.some((entry) => entry.key === key && entry.text === text);
}

/* The text that goes with this window and nobody agreed to lose: the browser storage has no room for it, and its machine did not take it just now. */
async function textToLose(ms: number, after: After): Promise<UnsavedText[]> {
    const lost = (): UnsavedText[] => textDrafts.lostWithPage().filter((text) => !isAgreed(text));

    const saves = lost().map(({ key }) => {
        const { endpointId, id } = splitKey(key);

        return textDrafts.save(endpointId, id, 'afterDelay');
    });

    if (saves.length === 0) {
        return [];
    }

    await saveWithin(Promise.all(saves), ms, after);

    return lost();
}

/* The names of the files whose text goes with this window. */
export async function filesToLose(): Promise<string[]> {
    return (await textToLose(TEXT_WAIT_MS, afterTimeout)).map(({ path }) => basenameOf(path));
}

/* Whether the person lets go of these texts; true at once when there are none. */
async function agreesToLose(texts: readonly UnsavedText[], asking: () => void): Promise<boolean> {
    const ask = desktop()?.askToLoseText;

    if (ask === undefined || texts.length === 0) {
        return true;
    }

    asking();

    while (question !== null) {
        if (!(await question)) {
            return false;
        }
    }

    const fresh = texts.filter((text) => !isAgreed(text));

    if (fresh.length === 0) {
        return true;
    }

    question = ask(fresh.map(({ path }) => basenameOf(path)))
        .then((closes) => {
            if (closes) {
                agreed = [...agreed, ...fresh];
            }

            return closes;
        })
        .finally(() => {
            question = null;
        });

    return question;
}

/* What `letTextGo` has under way. */
let going: Promise<boolean> | null = null;

/*
 * Asks before `run` takes the last thing this window shows, so a Cancel keeps all of it. False when the
 * person stays or `run` did not go through. The drafts in `except` are left out, since their own tab asks
 * about them. Asked again while it is under way, it answers the same.
 */
export function letTextGo(run: () => Promise<boolean>, except: readonly string[] = []): Promise<boolean> {
    going ??= askAndRun(run, except).finally(() => {
        going = null;
    });

    return going;
}

async function askAndRun(run: () => Promise<boolean>, except: readonly string[]): Promise<boolean> {
    const texts = (await textToLose(TEXT_WAIT_MS, afterTimeout)).filter(({ key }) => !except.includes(key));
    let gone = false;

    try {
        gone = (await agreesToLose(texts, () => undefined)) && (await run());
    } finally {
        if (!gone) {
            forgetAgreed();
        }
    }

    return gone;
}

let stayed: (() => void) | null = null;

/* Hears that this window stays open after it was asked to close. */
export function provideStayed(listener: (() => void) | null): void {
    stayed = listener;
}

/*
 * Whether this window may close: what it shows is saved, or kept on this computer for the next open, or
 * the person lets it go. The project stays live, since another window can still call a quit off.
 */
async function mayClose(asking: () => void, after: After): Promise<boolean> {
    // First, since a person who stays for it finds nothing else saved or dropped.
    if (!(await agreesToLose(await textToLose(TEXT_WAIT_MS, after), asking)) || !(await mayLeaveProject(asking, after))) {
        return false;
    }

    // The person could type on while the project was saved.
    return agreesToLose(await textToLose(LATE_TEXT_WAIT_MS, after), asking);
}

async function mayLeaveProject(asking: () => void, after: After): Promise<boolean> {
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

/* Runs once, when a file gets unsaved text it does not have now. */
function onceTyped(run: () => void): () => void {
    const before = useTextDrafts.getState().rows;

    const stop = useTextDrafts.subscribe(({ rows }) => {
        if (Object.entries(rows).some(([key, draft]) => isUnsavedDraft(draft) && draft.text !== before[key]?.text)) {
            stop();
            run();
        }
    });

    return stop;
}

/* Answers the shell when this window is about to close, which holds it open until then. */
export function startWindowClosing(after: After = afterTimeout): () => void {
    const shell = desktop();

    if (!shell?.onWindowClosing || !shell.answerWindowClosing) {
        return () => undefined;
    }

    let stopWatching: () => void = () => undefined;

    const answer = (what: CloseAnswer): void => shell.answerWindowClosing?.(what);

    const stop = shell.onWindowClosing(() => {
        stopWatching();

        void mayClose(() => answer('asking'), after).then(
            (closes) => {
                answer(closes ? 'close' : 'stay');

                if (closes) {
                    // A quit may wait minutes for the answer of another window, and this one can be typed in until then.
                    stopWatching = onceTyped(() => answer('ready'));
                } else {
                    forgetAgreed();
                    stayed?.();
                }
            },
            () => answer('close')
        );
    });
    // Another window called the quit off, so what was agreed to here no longer holds either.
    const stopStaying = shell.onWindowStaysOpen?.(forgetAgreed);
    answer('ready');

    return () => {
        stopWatching();
        stopStaying?.();
        stop();
        forgetAgreed();
        question = null;
        going = null;
    };
}
