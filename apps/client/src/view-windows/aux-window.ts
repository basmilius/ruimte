import { auxWindowKey } from '@ruimte/desktop-bridge';
import { provideCommandRelay } from '@/commands/behavior';
import { desktop } from '@/desktop/bridge';
import { closeWindow } from '@/desktop/close-window';
import { viewIdsIn } from '@/layout/split';
import { letTextGo, provideStayed, requestClose } from '@/project/window-closing';
import { currentEndpointId } from '@/state/current-endpoint';
import { useDocument } from '@/state/document';
import { useFiles } from '@/state/files';
import { endpointKey, isOfEndpoint } from '@/state/keys';
import { currentProjectKey, useProject } from '@/state/project';
import { useSettings } from '@/state/settings';
import { textDrafts } from '@/state/text-drafts';
import { provideViewHomes } from '@/state/view-homes';
import { auxWindowId } from '@/state/window-target';
import { fireAndForget } from '@/transport-api/transport';
import { leaveWorkspace } from '@/workspace/connections';
import { AUX_COMMAND_RELAY } from './aux-commands';
import { addHandedDeletion } from './handed-deletions';
import { idOf, placeItems } from './items';
import { ownWindowKey, postToWindow, readWindowMessage } from './messages';
import { usePendingViews } from './pending-views';
import { writeAuxViews } from './registry';
import { answerWindow, grant, isGranted, isOfProject, isWholeWindow, resetWindows, ungrant } from './windows';

interface AuxWindowDeps {
    /* Replaced in a test, which has no window to lose. The page is asked first, unless its project already went. */
    close(asksFirst: boolean): void;
}

const REAL_DEPS: AuxWindowDeps = {
    close: (asksFirst) => (asksFirst ? requestClose(closeWindow) : window.close())
};

/* Loose views are left out: they are no views of the project, so two windows may show the same one. */
function ownViewIds(): string[] {
    const { layout, views } = useDocument.getState();

    return layout === null ? [] : viewIdsIn(layout).filter((id) => views.some((view) => view.id === id));
}

/* The grid went empty and the person kept the window for its text, so the files with that text come back in it. */
function putTextBack(): void {
    const { layout } = useDocument.getState();

    if (layout !== null && viewIdsIn(layout).length > 0) {
        return;
    }

    const lost = textDrafts.lostWithPage().filter(({ key }) => isOfEndpoint(key, currentEndpointId()));
    grant(lost.map(({ path }) => path));
    lost.forEach(({ path }) => useFiles.getState().open(path, useSettings.getState().filesTabLimit));
}

/*
 * An auxiliary window shows only the views it was handed. For any other view the window that has the
 * project comes to the front. It tells the other windows which views it has, and closes with its last one.
 */
export function startAuxWindow(overrides: Partial<AuxWindowDeps> = {}): () => void {
    const deps = { ...REAL_DEPS, ...overrides };
    const shell = desktop();
    const project = currentProjectKey();
    const own = ownWindowKey();
    const aux = auxWindowId();

    if (project === null || own === null || aux === null) {
        return () => undefined;
    }

    let closing = false;

    const close = (asksFirst = true): void => {
        // Its project going still closes a window that a person kept, or that is asking them.
        if (closing && asksFirst) {
            return;
        }

        closing = true;
        writeAuxViews(own, null);
        deps.close(asksFirst);
    };

    provideStayed(putTextBack);

    provideCommandRelay(AUX_COMMAND_RELAY);
    provideViewHomes({
        elsewhere: (viewId) => !isGranted(viewId),
        // The window that has the project shows the view, or raises the auxiliary window that has it.
        reach: (viewId) => shell?.openWindow?.(project, viewId),
        handDeletion: (viewId) => {
            if (!isWholeWindow([viewId])) {
                return false;
            }

            addHandedDeletion(project, { viewId, aux });
            // The Undo stands there, so a person has to see that window.
            shell?.openWindow?.(project);
            // The window goes with it, in `follow`.
            useDocument.getState().closeViewTab(viewId);

            return true;
        },
        closeLast: (viewIds, closeViews) =>
            isWholeWindow(viewIds)
                ? // The key of a loose file is its path, and its tab does not close over text it cannot save.
                  letTextGo(viewIds.join('\n'), closeViews, (key) => viewIds.some((id) => endpointKey(currentEndpointId(), id) === key))
                : closeViews()
    });

    const first = useDocument.getState().layout;
    let standing = first === null ? [] : viewIdsIn(first);
    let filled = standing.length > 0;
    let undoable: string[] = [];
    // A view made a moment ago lands only once the project's change does, and the grid is empty until then.
    let expecting = false;
    /*
     * The views of a drag that is still under way, which this window shows already. The window they
     * are dragged out of keeps them until the drag ends, so the other windows do not hear of them here.
     */
    const previewing = new Set<string>();
    let waiting = 0;

    const follow = (): void => {
        const { layout, loading, trashed, views } = useDocument.getState();

        if (loading || useProject.getState().current === null) {
            return;
        }

        const now = layout === null ? [] : viewIdsIn(layout);
        const restored = undoable.filter((id) => views.some((view) => view.id === id) && !now.includes(id));
        undoable = trashed.map((entry) => entry.view.id);

        // An Undo puts the view back in the list first and in the grid right after, and until then this window still has it.
        if (restored.length > 0) {
            return;
        }

        // A view deleted here stays this window's while its Undo stands, so that puts it back in this grid.
        const kept = [...now, ...undoable];
        grant(undoable);
        // A view that left this grid needs a new grant to come back.
        ungrant(standing.filter((id) => !kept.includes(id)));
        standing = kept;
        writeAuxViews(own, [...ownViewIds().filter((id) => !previewing.has(id)), ...undoable]);

        if (now.length > 0) {
            filled = true;
            closing = false;
        } else if (filled) {
            close();
        }
    };

    const declined = (): void => {
        waiting -= 1;

        if (waiting === 0 && !filled && !expecting) {
            close();
        }
    };

    /* The window that opened this one has its views, and this one does not know which that is. It asks them all, and closes when none has any. */
    const askForViews = async (): Promise<void> => {
        const others = (await shell?.auxWindows?.(project).catch(() => [])) ?? [];
        const targets = [project, ...others.filter((id) => id !== aux).map((id) => auxWindowKey(project, id))];
        waiting = targets.length;

        for (const target of targets) {
            if (!(await postToWindow(target, { type: 'ready' }))) {
                declined();
            }
        }
    };

    follow();

    if (!filled) {
        void fireAndForget('askForViews', askForViews());
    }

    const stops = [
        useDocument.subscribe(follow),
        shell?.onWindowMessage?.((from, text) => {
            const message = isOfProject(from, project) ? readWindowMessage(text) : null;

            if (message?.type === 'give' || message?.type === 'wait') {
                expecting = true;
            }

            if (message?.type === 'wait') {
                // Shown at once, so the window is full by the time the drag lets go. They are not this window's yet.
                const ids = message.items.map(idOf);
                ids.forEach((id) => previewing.add(id));
                usePendingViews.getState().set(message.items);
                grant(ids);
                placeItems(message.items, null);

                return;
            }

            if (message?.type === 'give') {
                message.items.forEach((item) => previewing.delete(idOf(item)));
            }

            if (message === null || answerWindow(from, message)) {
                // A view that was shown ahead of the drag's end moves nothing in the grid when it is given, so the list is written here.
                follow();

                return;
            }

            if (message.type === 'none') {
                declined();
            } else if (message.type === 'leave') {
                // The window that closes the project waits until this one is gone, so the machine hears of the leave first.
                void fireAndForget(
                    'leaveWorkspace',
                    leaveWorkspace().finally(() => close(false))
                );
            }
        })
    ];

    return () => {
        for (const stop of stops) {
            stop?.();
        }

        provideStayed(null);
        provideCommandRelay(null);
        provideViewHomes(null);
        resetWindows();
    };
}
