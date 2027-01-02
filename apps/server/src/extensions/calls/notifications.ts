import type { ExtensionNotificationEvent } from '@ruimte/contracts';
import type { ProjectNotifications } from '../../../../../packages/extension/server';
import { canvasHolding } from '../node-info.ts';
import { ExtensionRefusal } from '../refusal.ts';
import { folderOf, type ProjectCallContext, type ProjectCallHandlers } from './call.ts';

type Opens = Parameters<ProjectNotifications['send']>[0]['opens'];

/* Where a click goes, as a client reads it. Only a view or a node is looked up: which panels there are, only `client/` knows. */
async function placeOf({ machine, projectId }: ProjectCallContext, opens: Opens): Promise<Pick<ExtensionNotificationEvent, 'viewId' | 'nodeId' | 'panel'>> {
    if (opens === undefined || 'panel' in opens) {
        return opens === undefined ? {} : { panel: opens.panel };
    }

    const content = await machine.projects().content(projectId);

    if (content.views.some((view) => view.id === opens.id)) {
        return { viewId: opens.id };
    }

    const canvas = canvasHolding(content, opens.id);

    if (canvas === null) {
        throw new ExtensionRefusal('not-found', `No view or node ${opens.id} in this project`);
    }

    return { viewId: canvas.id, nodeId: opens.id };
}

export const notificationsCalls: ProjectCallHandlers<'notifications'> = {
    'notifications.send': async (context, { title, body, opens }) => {
        const { projectId, server } = context;

        if (server === null) {
            throw new ExtensionRefusal('unavailable', 'Only server/ sends a notification');
        }

        folderOf(context);

        const place = await placeOf(context, opens);

        // Only one that goes out counts.
        context.countNotification();
        server.notify({ projectId, title, body, ...place });
    }
};
