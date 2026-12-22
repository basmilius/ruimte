import { canvasHolding } from '../node-info.ts';
import { ExtensionRefusal } from '../refusal.ts';
import { folderOf, type ProjectCallHandlers } from './call.ts';

export const notificationsCalls: ProjectCallHandlers<'notifications'> = {
    'notifications.send': async (context, { title, body, opens }) => {
        const { machine, projectId, server } = context;

        if (server === null) {
            throw new ExtensionRefusal('unavailable', 'Only server/ sends a notification');
        }

        folderOf(context);

        const content = await machine.projects().content(projectId);
        const canvas = content.views.some((view) => view.id === opens.id) ? null : canvasHolding(content, opens.id);

        if (canvas === null && !content.views.some((view) => view.id === opens.id)) {
            throw new ExtensionRefusal('not-found', `No view or node ${opens.id} in this project`);
        }

        // Only one that goes out counts.
        context.countNotification();
        server.notify({ projectId, title, body, ...(canvas === null ? { viewId: opens.id } : { viewId: canvas.id, nodeId: opens.id }) });
    }
};
