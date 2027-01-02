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

/* The waits above can come after the one of another close. From here the shell waits as for a question, well before its ten seconds. */
const LONG_CLOSE_MS = 8000;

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

/*
 * The text the person lets go of. It is a value of the one close it was asked for and is passed along with
 * that close, so a close that does not go through takes it along and the next one asks again.
 */
type Agreed = readonly UnsavedText[];

interface Question {
    /* Texts the person already let go of for this close. */
    readonly agreed: Agreed;
    readonly wait: number;
    readonly after: After;

    /* Drafts this close does not ask about, looked up again once the saves are done. */
    leavesOut(key: string): boolean;

    /* Runs when the person is asked, also when another close asks for this one. */
    asking(): void;
}

function lostBeside(agreed: Agreed): UnsavedText[] {
    return textDrafts.lostWithPage().filter(({ key, text }) => !agreed.some((entry) => entry.key === key && entry.text === text));
}

/* Another try for text the browser storage has no room for. */
async function saveTexts(texts: Agreed, ms: number, after: After): Promise<void> {
    if (texts.length === 0) {
        return;
    }

    const saves = texts.map(({ key }) => {
        const { endpointId, id } = splitKey(key);

        return textDrafts.save(endpointId, id, 'afterDelay');
    });

    await saveWithin(Promise.all(saves), ms, after);
}

function namesOf(texts: Agreed): string[] {
    return texts.map(({ path }) => basenameOf(path));
}

/* The names of the files whose text goes with this window. */
export async function filesToLose(): Promise<string[]> {
    await saveTexts(lostBeside([]), TEXT_WAIT_MS, afterTimeout);

    return namesOf(lostBeside([]));
}

/* The save and the question of one close. Another close that starts meanwhile takes the same answer. */
let deciding: Promise<Agreed | null> | null = null;
let isAsking = false;
const waiting = new Set<() => void>();

/* The text the person lets go of for this close, or null when they stay. */
async function agree(question: Question): Promise<Agreed | null> {
    const { asking } = question;
    let { agreed } = question;
    waiting.add(asking);

    if (isAsking) {
        asking();
    }

    try {
        while (deciding !== null) {
            const shared = await deciding;

            if (shared === null) {
                return null;
            }

            agreed = [...agreed, ...shared];
        }

        deciding = decide({ ...question, agreed }).finally(() => {
            deciding = null;
        });
        const fresh = await deciding;

        return fresh === null ? null : [...agreed, ...fresh];
    } finally {
        waiting.delete(asking);
    }
}

async function decide({ agreed, wait, after, leavesOut }: Question): Promise<Agreed | null> {
    const lost = (): UnsavedText[] => lostBeside(agreed).filter(({ key }) => !leavesOut(key));
    await saveTexts(lost(), wait, after);

    const texts = lost();
    const ask = desktop()?.askToLoseText;

    if (ask === undefined || texts.length === 0) {
        return texts;
    }

    isAsking = true;
    waiting.forEach((asking) => asking());

    try {
        return (await ask(namesOf(texts))) ? texts : null;
    } finally {
        isAsking = false;
    }
}

/* What `letTextGo` has under way, by what it closes. */
const going = new Map<string, Promise<boolean>>();
const goingWith = new Set<Agreed>();

/* The yes of a `letTextGo` that asked the shell to close this window, on its way to the `mayClose` that follows. */
let handedOver: Agreed = [];

/*
 * Asks before `run` takes the last thing this window shows, so a Cancel keeps all of it. False when the
 * person stays. The drafts in `leavesOut` are not asked about. Asked again for the same `what` while it is
 * under way, it answers the same.
 */
export function letTextGo(what: string, run: () => Promise<boolean>, leavesOut: (key: string) => boolean): Promise<boolean> {
    const running = going.get(what);

    if (running !== undefined) {
        return running;
    }

    const started = askAndRun(run, leavesOut).finally(() => going.delete(what));
    going.set(what, started);

    return started;
}

async function askAndRun(run: () => Promise<boolean>, leavesOut: (key: string) => boolean): Promise<boolean> {
    const agreed = await agree({ agreed: [], wait: TEXT_WAIT_MS, after: afterTimeout, leavesOut, asking: () => undefined });

    if (agreed === null) {
        return false;
    }

    goingWith.add(agreed);

    try {
        return await run();
    } finally {
        goingWith.delete(agreed);
    }
}

/*
 * Asks the shell to close this window, which answers false when it stays open. Only what the person agreed
 * to in a `letTextGo` still under way goes along.
 */
export async function requestClose(request: () => Promise<boolean> | void): Promise<boolean> {
    const handed = [...goingWith].flat();
    handedOver = handed;
    let closes = false;

    try {
        closes = (await request()) !== false;
    } finally {
        // Another close can have handed over its own by now.
        if (!closes && handedOver === handed) {
            endHandover();
        }
    }

    return closes;
}

function endHandover(): void {
    handedOver = [];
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
    const question = { after, asking, leavesOut: () => false };
    const cancel = after(asking, LONG_CLOSE_MS);

    try {
        // First, since a person who stays for it finds nothing else saved or dropped.
        const agreed = await agree({ ...question, agreed: handedOver, wait: TEXT_WAIT_MS });

        if (agreed === null || !(await mayLeaveProject(asking, after))) {
            return false;
        }

        // The person could type on while the project was saved.
        return (await agree({ ...question, agreed: [...agreed, ...handedOver], wait: LATE_TEXT_WAIT_MS })) !== null;
    } finally {
        cancel();
        endHandover();
    }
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
                    stayed?.();
                }
            },
            () => answer('close')
        );
    });
    // The shell can close a window it asked before without asking again, and a recording can still hold that close back.
    window.addEventListener('beforeunload', endHandover);
    answer('ready');

    return () => {
        stopWatching();
        stop();
        window.removeEventListener('beforeunload', endHandover);
        endHandover();
        deciding = null;
        isAsking = false;
        waiting.clear();
        going.clear();
        goingWith.clear();
    };
}
