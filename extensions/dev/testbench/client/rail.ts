import { currentProject, definePanel, getServer, onEvent, onServerEvent } from '@ruimte/extension/client';
import type { Api } from '../server';
import type { Events } from '../server/types';

export const panel = definePanel({
    id: 'tests',
    title: { t: 'panel.title' },
    icon: 'flask-conical',
    minWidth: 300,
    component: () => import('./Panel')
});

function showFailing(failing: number): void {
    panel.setBadge(failing === 0 ? null : String(failing));
}

// The badge counts for the project in front, of which the one already open comes first.
onEvent('project.opened', async ({ project }) => {
    const failing = await getServer<Api>().failing();

    if (currentProject()?.id === project.id) {
        showFailing(failing.ok ? failing.value : 0);
    }
});

onEvent('project.closed', () => showFailing(0));

onServerEvent<Events['results.changed']>('results.changed', ({ project, failing }) => {
    if (currentProject()?.id === project) {
        showFailing(failing);
    }
});
