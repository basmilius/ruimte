import { definePanel, getServer, onEvent, onServerEvent } from '@ruimte/extension/client';
import type { Api } from '../server';
import type { Events, ProjectAt } from '../server/types';

export const panel = definePanel({
    id: 'tests',
    title: { t: 'panel.title' },
    icon: 'flask-conical',
    minWidth: 300,
    component: () => import('./Panel')
});

let front: string | null = null;

function showFailing(failing: number): void {
    panel.setBadge(failing === 0 ? null : String(failing));
}

/** The badge counts for the project in front, which only a hook and an event tell. */
export async function follow(project: ProjectAt): Promise<void> {
    if (front === project.id) {
        return;
    }

    front = project.id;

    const failing = await getServer<Api>().failing(project);

    if (front === project.id) {
        showFailing(failing.ok ? failing.value : 0);
    }
}

onEvent('project.opened', ({ project }) => {
    if (project.folder === null) {
        front = null;
        showFailing(0);

        return;
    }

    void follow({ id: project.id, folder: project.folder });
});

onServerEvent<Events['results.changed']>('results.changed', ({ project, failing }) => {
    if (project === front) {
        showFailing(failing);
    }
});
