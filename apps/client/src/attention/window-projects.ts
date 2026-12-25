import { useWindowTabs } from '@/project/window-tabs';
import { endpointKey } from '@/state/keys';
import { useProject } from '@/state/project';
import type { ProjectPlace } from './announced-nodes';

function tabLock(key: string): string {
    return `ruimte-window-project-${key}`;
}

function shownLock(key: string): string {
    return `ruimte-shown-project-${key}`;
}

function lockManager(): LockManager | null {
    return typeof navigator === 'undefined' ? null : ((navigator.locks as LockManager | undefined) ?? null);
}

/* One for each project this window keeps as a tab, and one of its own for the project on screen. */
function windowLocks(): Set<string> {
    const { current, currentEndpointId } = useProject.getState();
    const tabs = useWindowTabs.getState().tabs.keys.map(tabLock);

    return new Set(current === null || currentEndpointId === null ? tabs : [...tabs, shownLock(endpointKey(currentEndpointId, current.projectId))]);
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

    return () => {
        offProject();
        offTabs();
        follow(new Set());
    };
}

/* Whether another window speaks for a project that is not on screen here: the one that shows it, else any that has it as a tab. */
export async function isLeftToAnotherWindow({ endpointId, projectId }: ProjectPlace): Promise<boolean> {
    const key = endpointKey(endpointId, projectId);
    const { held = [] } = (await lockManager()?.query()) ?? {};
    const isTabHere = windowLocks().has(tabLock(key));

    return held.some(({ name }) => name === shownLock(key) || (name === tabLock(key) && !isTabHere));
}
