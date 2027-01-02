import { locateView } from '@/layout/split';
import { useWindowTabs } from '@/project/window-tabs';
import { useDocument, viewOfNode } from '@/state/document';
import { useHome } from '@/state/home';
import { endpointKey } from '@/state/keys';
import { currentProjectKey, useProject } from '@/state/project';
import { isElsewhere } from '@/state/view-homes';
import { nodesOfView } from '@/state/view-nodes';
import { auxWindowId } from '@/state/window-target';
import type { ProjectPlace } from './announced-nodes';

function tabLock(key: string): string {
    return `ruimte-window-project-${key}`;
}

function shownLock(key: string): string {
    return `ruimte-shown-project-${key}`;
}

/* Held next to `shownLock` by the window that has the project, and by none of its auxiliary windows. */
function mainLock(key: string): string {
    return `ruimte-main-window-project-${key}`;
}

/* Held by every window that shows the Home of this machine. */
function homeLock(endpointId: string): string {
    return `ruimte-shown-home-${endpointId}`;
}

function lockManager(): LockManager | null {
    return typeof navigator === 'undefined' ? null : ((navigator.locks as LockManager | undefined) ?? null);
}

/* One for each project this window keeps as a tab, and one of its own for the project or the Home on screen. */
function windowLocks(): Set<string> {
    const shown = currentProjectKey();
    const home = useHome.getState().shown;
    const tabs = useWindowTabs.getState().tabs.keys.map(tabLock);
    const project = shown === null ? [] : [shownLock(shown), ...(auxWindowId() === null ? [mainLock(shown)] : [])];

    return new Set([...tabs, ...project, ...(home === null ? [] : [homeLock(home)])]);
}

function hold(name: string): () => void {
    const { promise, resolve } = Promise.withResolvers<void>();
    // Shared, since an auxiliary window has the project of its main window too.
    void lockManager()
        ?.request(name, { mode: 'shared' }, () => promise)
        .catch((e: unknown) => console.warn('A project of this window was not held', e));

    return resolve;
}

/* Tells every other window which projects this one has and shows, by locks that go with the window. */
export function holdWindowProjects(): () => void {
    const held = new Map<string, () => void>();

    const follow = (names: ReadonlySet<string>): void => {
        for (const [name, release] of held) {
            if (!names.has(name)) {
                release();
                held.delete(name);
            }
        }

        for (const name of names) {
            if (!held.has(name)) {
                held.set(name, hold(name));
            }
        }
    };

    follow(windowLocks());
    const offProject = useProject.subscribe(() => follow(windowLocks()));
    const offTabs = useWindowTabs.subscribe(() => follow(windowLocks()));
    const offHome = useHome.subscribe(() => follow(windowLocks()));

    return () => {
        offProject();
        offTabs();
        offHome();
        follow(new Set());
    };
}

/* Whether another window shows the Home of this machine, and with it whether a person is looking at a chat of it. */
export async function isHomeLeftToAnotherWindow(endpointId: string): Promise<boolean> {
    const { held = [] } = (await lockManager()?.query()) ?? {};

    return held.some(({ name }) => name === homeLock(endpointId));
}

/*
 * Whether another window speaks for a node of the project on screen here. A node goes with the window its view stands
 * in, or with the main window when it stands in none. While the main window shows something else, any auxiliary window may.
 */
export async function isNodeLeftToAnotherWindow(nodeId: string, { endpointId, projectId }: ProjectPlace): Promise<boolean> {
    const { layout, views } = useDocument.getState();
    const view = viewOfNode(views, nodesOfView, nodeId);

    if (view === null || !isElsewhere(view.id) || (layout !== null && locateView(layout, view.id) !== null)) {
        return false;
    }

    if (auxWindowId() === null) {
        return true;
    }

    const { held = [] } = (await lockManager()?.query()) ?? {};

    return held.some(({ name }) => name === mainLock(endpointKey(endpointId, projectId)));
}

/*
 * Whether another window speaks for a project that is not on screen here: the one that shows it, else any that has it as a tab.
 * `ofRun` is for what the run of a routine started, which an auxiliary window never speaks for.
 */
export async function isLeftToAnotherWindow({ endpointId, projectId }: ProjectPlace, ofRun: boolean): Promise<boolean> {
    const key = endpointKey(endpointId, projectId);
    const { held = [] } = (await lockManager()?.query()) ?? {};
    const isTabHere = windowLocks().has(tabLock(key));
    const speaker = ofRun ? mainLock(key) : shownLock(key);

    return held.some(({ name }) => name === speaker || (name === tabLock(key) && !isTabHere));
}
