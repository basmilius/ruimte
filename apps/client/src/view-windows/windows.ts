import { auxWindowKey, splitAuxWindowKey } from '@ruimte/desktop-bridge';
import i18next from 'i18next';
import { desktop, type WindowPoint } from '@/desktop/bridge';
import { locateView, viewIdsIn } from '@/layout/split';
import { designChatInFront } from '@/project/views';
import { useDocument } from '@/state/document';
import { useFiles } from '@/state/files';
import { currentProjectKey } from '@/state/project';
import { useToasts } from '@/state/toasts';
import { auxWindowId } from '@/state/window-target';
import { bringPromptToFront } from '@/surface/canvas/prompt-stack';
import { looseTabLabel } from '@/surface/panels/tab-label';
import { fireAndForget } from '@/transport-api/transport';
import { windowWorkspace } from '@/workspace/window';
import { idOf, itemsOf, letGo, placeItems, stands, type TakenItems } from './items';
import { canMoveViews, ownWindowKey, postToWindow, tellWindow, type WindowItem, type WindowMessage, type WindowPlace } from './messages';

/* The views for a window this one just opened, by that window's key, until it asks for them. */
const pending = new Map<string, WindowItem[]>();

/*
 * The views this window was just handed. It may place them although the list of who has what
 * (`registry.ts`) still names the window they came from.
 */
const granted = new Set<string>();

export function isGranted(viewId: string): boolean {
    return granted.has(viewId);
}

export function grant(ids: readonly string[]): void {
    for (const id of ids) {
        granted.add(id);
    }
}

export function ungrant(ids: Iterable<string>): void {
    for (const id of ids) {
        granted.delete(id);
    }
}

/*
 * What this auxiliary window asked of the window that has the project and has no answer to yet. The
 * shell also hands a message to a page that is still loading, where nobody hears it, so this goes out
 * again once that window says it is `ready`.
 */
const unanswered = { ids: new Set<string>(), commands: new Map<string, string>() };

interface Following {
    key: string;
    ids: readonly string[];
    items: WindowItem[];
    /* The window is up and asked for its views, so they go to it directly when the drag ends. */
    asked: boolean;
}

/* The auxiliary window that follows the pointer during the drag under way. */
let following: Following | null = null;

export function resetWindows(): void {
    pending.clear();
    granted.clear();
    unanswered.ids.clear();
    unanswered.commands.clear();
    following = null;
}

/* The other window reads this window's record next, so it is written now and not on the save clock. */
function keepLocal(): void {
    windowWorkspace()?.connection.projects.keepLocal();
}

function sayHeld({ held }: TakenItems): void {
    const [first] = held;

    if (first !== undefined) {
        useToasts.getState().show({ kind: 'error', title: i18next.t('shell:viewWindows.held', { name: looseTabLabel(first) }) });
    }
}

/*
 * The other window only knows a view that is in the project's file, and one made a moment ago may not
 * be yet. Not waited for: that window places a view once its document has it (`placeItems`), and a
 * round trip to the machine before every move is a pause a person sees.
 */
function flushProject(): void {
    void fireAndForget('projects.flush', windowWorkspace()?.connection.projects.flush());
}

/*
 * The new window asks for the views once it is up (`ready`). `at` is where its corner goes on the screen.
 * The `aux` of a window that closed puts it where that one stood, since the shell keeps the bounds by key.
 */
export async function moveToNewWindow(ids: readonly string[], at?: WindowPoint, aux: string = crypto.randomUUID()): Promise<void> {
    const project = currentProjectKey();

    if (project === null || !canMoveViews()) {
        return;
    }

    const taken = itemsOf(ids);
    sayHeld(taken);

    if (taken.items.length === 0) {
        return;
    }

    flushProject();

    const key = auxWindowKey(project, aux);
    pending.set(key, taken.items);
    letGo(taken.items.map(idOf));
    keepLocal();
    desktop()?.openWindow?.(key, undefined, at);
}

export function isFollowing(): boolean {
    return following !== null;
}

/*
 * The drag left this window, so the auxiliary window the views would become opens and follows the
 * pointer. The views stay here until the drag ends: a tab that left the page mid-drag would take the
 * end of the drag with it.
 */
export function startFollowing(ids: readonly string[], items: WindowItem[]): void {
    const project = currentProjectKey();
    const drag = desktop()?.viewDrag;

    if (project === null || drag === undefined || following !== null) {
        return;
    }

    const started: Following = { key: auxWindowKey(project, crypto.randomUUID()), ids, items, asked: false };
    following = started;

    void fireAndForget(
        'viewDrag',
        drag('start', started.key, false).then((opened) => {
            if (!opened && following === started) {
                following = null;
            }
        })
    );
}

/* `keep` leaves the window where the drag ended and hands it the views. Otherwise something else took them, or nothing should, and the window closes. */
export async function endFollowing(keep: boolean): Promise<void> {
    const ended = following;
    following = null;

    if (ended === null) {
        return;
    }

    const taken = keep ? itemsOf(ended.ids) : null;
    const moves = taken !== null && taken.items.length > 0;

    // The views go first, so the window fills while this one is still letting go of them.
    if (taken !== null && moves) {
        if (ended.asked) {
            tellWindow(ended.key, { type: 'give', items: taken.items });
        } else {
            pending.set(ended.key, taken.items);
        }
    }

    await fireAndForget('viewDrag', desktop()?.viewDrag?.('end', ended.key, moves));

    if (taken === null || !moves) {
        return;
    }

    flushProject();
    letGo(taken.items.map(idOf));
    keepLocal();
}

/*
 * The views stay here until the window that has the project says it took them, which can be never. So the
 * question about unkept text waits until they left and this window closes.
 */
export async function moveToMainWindow(ids: readonly string[]): Promise<void> {
    const project = currentProjectKey();

    if (project === null || auxWindowId() === null || !canMoveViews()) {
        return;
    }

    const taken = itemsOf(ids);
    sayHeld(taken);

    if (taken.items.length === 0) {
        return;
    }

    const given = taken.items.map(idOf);

    flushProject();
    // Raised first, since a window that keeps the project as a tab in the back takes the views only once it shows the project.
    desktop()?.openWindow?.(project);
    given.forEach((id) => unanswered.ids.add(id));

    if (!(await postToWindow(project, { type: 'give', items: taken.items }))) {
        given.forEach((id) => unanswered.ids.delete(id));
    }
}

export function runInMainWindow(command: string): void {
    const project = currentProjectKey();

    if (project === null) {
        return;
    }

    const id = crypto.randomUUID();
    unanswered.commands.set(id, command);
    desktop()?.openWindow?.(project);
    tellWindow(project, { type: 'run', id, command });
}

function askAgain(project: string): void {
    // A view that left this grid since is no longer this window's to give.
    const { items } = itemsOf([...unanswered.ids].filter(stands));
    unanswered.ids = new Set(items.map(idOf));

    if (items.length > 0) {
        tellWindow(project, { type: 'give', items });
    }

    for (const [id, command] of unanswered.commands) {
        tellWindow(project, { type: 'run', id, command });
    }
}

/* Whether the views are all this window shows. An auxiliary window that gives those away is no window any more. */
export function isWholeWindow(ids: readonly string[]): boolean {
    const { layout } = useDocument.getState();

    return layout !== null && viewIdsIn(layout).every((id) => ids.includes(id));
}

/* This window has the views of another one now, which hears it and lets go of them. */
export function takeFromWindow(from: string, items: readonly WindowItem[], place: WindowPlace | null): void {
    const ids = items.map(idOf);
    grant(ids);
    placeItems(items, place);
    keepLocal();
    tellWindow(from, { type: 'took', ids });
}

function gaveAway(ids: readonly string[]): void {
    const { views } = useDocument.getState();

    for (const id of ids) {
        unanswered.ids.delete(id);

        if (views.some((view) => view.id === id)) {
            useDocument.getState().closeViewTab(id);
        } else {
            // Through its own close, which saves unsaved text first. The other window read the file before that.
            void fireAndForget('closeGuarded', useFiles.getState().closeGuarded(id));
        }
    }

    keepLocal();
}

function showHere(viewId: string): void {
    const { layout } = useDocument.getState();

    if (layout !== null && locateView(layout, viewId) !== null) {
        useDocument.getState().activateTab(viewId);
    }
}

/* The messages every window answers the same way. False for one that only the window that has the project or only an auxiliary window answers. */
export function answerWindow(from: string, message: WindowMessage): boolean {
    switch (message.type) {
        case 'ready': {
            if (following?.key === from) {
                following.asked = true;
                tellWindow(from, { type: 'wait', items: following.items });

                return true;
            }

            if (from === currentProjectKey()) {
                askAgain(from);

                return true;
            }

            const items = pending.get(from);
            pending.delete(from);
            tellWindow(from, items === undefined ? { type: 'none' } : { type: 'give', items });

            return true;
        }

        case 'give':
            grant(message.items.map(idOf));
            placeItems(message.items, null);
            keepLocal();

            return true;

        case 'took':
            gaveAway(message.ids);

            return true;

        case 'ran':
            unanswered.commands.delete(message.id);

            return true;

        case 'show':
            showHere(message.viewId);

            if (message.nodeId !== undefined) {
                designChatInFront(message.nodeId);
                bringPromptToFront(message.nodeId);
            }

            return true;

        default:
            return false;
    }
}

/* Whether `from` is another window of the project on screen. */
export function isOfProject(from: string, project: string | null = currentProjectKey()): boolean {
    return project !== null && from !== ownWindowKey() && (from === project || splitAuxWindowKey(from)?.project === project);
}
