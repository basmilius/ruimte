import type { MenuFacts, MenuHost } from '@/commands/menu-context';
import { chosenLaunchId, offersBeforeStart, worktreeTaskCandidates } from '@/launches/actions';
import { launchViews } from '@/launches/model';
import { useLaunches } from '@/launches/state';
import { currentEndpointId } from '@/state/current-endpoint';
import { endpointKey } from '@/state/keys';
import { useProject } from '@/state/project';

interface MenuLaunch {
    id: string;
    name: string;
    /* A process of it runs, or is being stopped; a group through its members. */
    live: boolean;
}

declare module '@/commands/menu-context' {
    interface MenuFacts {
        launches: MenuLaunch[];
        /* The launch on the chip, which the Run menu's first rows act on. */
        chosenLaunch: string | null;
        /* The tasks that may prepare a new worktree, and the one that does, or null for none; no tasks on a machine that prepares none. */
        beforeStart: { tasks: { id: string; name: string }[]; chosen: string | null };

        /* The tasks that may run after a worktree chat settles, and the one that does, or null for none. */
        afterSettle: { tasks: { id: string; name: string }[]; chosen: string | null };
    }
}

export function launchFacts(_host: MenuHost): Pick<MenuFacts, 'launches' | 'chosenLaunch' | 'beforeStart' | 'afterSettle'> {
    const projectId = useProject.getState().current?.projectId;
    const key = projectId === undefined ? null : endpointKey(currentEndpointId(), projectId);
    const { documents, statuses } = useLaunches.getState();
    const document = key === null ? undefined : documents[key];
    if (key === null || document === undefined) {
        return { launches: [], chosenLaunch: chosenLaunchId(), beforeStart: { tasks: [], chosen: null }, afterSettle: { tasks: [], chosen: null } };
    }
    const views = launchViews(document, statuses[key] ?? {});
    const tasks = worktreeTaskCandidates(document).map((launch) => ({ id: launch.id, name: launch.name }));

    return {
        launches: document.launches.map((launch) => ({ id: launch.id, name: launch.name, live: views.get(launch.id)?.live === true })),
        chosenLaunch: chosenLaunchId(),
        beforeStart: { tasks: offersBeforeStart() ? tasks : [], chosen: document.beforeStart?.launchId ?? null },
        afterSettle: { tasks, chosen: document.afterSettle?.launchId ?? null }
    };
}
