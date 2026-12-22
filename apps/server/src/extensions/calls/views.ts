import { execute, type ProjectCallHandlers } from './call.ts';

export const viewsCalls: ProjectCallHandlers<'views'> = {
    'views.createCanvas': async (context, name) => {
        const { viewId } = await execute(context, 'view.create', { kind: 'canvas', name, url: null, command: null, path: null, provider: null });

        return { id: viewId };
    },
    'views.rename': async (context, view, name) => {
        await execute(context, 'view.rename', { viewId: view.id, name });
    }
};
