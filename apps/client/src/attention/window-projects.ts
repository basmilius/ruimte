import { useWindowTabs } from '@/project/window-tabs';
import { endpointKey } from '@/state/keys';
import { useProject } from '@/state/project';
import type { ProjectPlace } from './announced-nodes';

function lockName(key: string): string {
    return `ruimte-window-project-${key}`;
}

function lockManager(): LockManager | null {
    return typeof navigator === 'undefined' ? null : ((navigator.locks as LockManager | undefined) ?? null);
}

/* The project on screen and the ones this window keeps as tabs. */
function windowProjects(): Set<string> {
    const { current, currentEndpointId } = useProject.getState();
    const { keys } = useWindowTabs.getState().tabs;

    return new Set(current === null || currentEndpointId === null ? keys : [...keys, endpointKey(currentEndpointId, current.projectId)]);
}

function hold(key: string): () => void {
    const { promise, resolve } = Promise.withResolvers<void>();
    // Shared, since an auxiliary window has the project of its main window too.
    void lockManager()
        ?.request(lockName(key), { mode: 'shared' }, () => promise)
        .catch((e: unknown) => console.warn('A project of this window was not held', e));

    return resolve;
}

/* Tells every other window which projects this one has, by a lock on each that goes with the window. */
export function holdWindowProjects(): () => void {
    const held = new Map<string, () => void>();

    const follow = (projects: ReadonlySet<string>): void => {
        for (const [key, release] of held) {
            if (!projects.has(key)) {
                release();
                held.delete(key);
            }
        }

        for (const key of projects) {
            if (!held.has(key)) {
                held.set(key, hold(key));
            }
        }
    };

    follow(windowProjects());
    const offProject = useProject.subscribe(() => follow(windowProjects()));
    const offTabs = useWindowTabs.subscribe(() => follow(windowProjects()));

    return () => {
        offProject();
        offTabs();
        follow(new Set());
    };
}

export async function isInAnotherWindow({ endpointId, projectId }: ProjectPlace): Promise<boolean> {
    const key = endpointKey(endpointId, projectId);
    const locks = lockManager();

    if (locks === null || windowProjects().has(key)) {
        return false;
    }

    const { held = [] } = await locks.query();

    return held.some((lock) => lock.name === lockName(key));
}
