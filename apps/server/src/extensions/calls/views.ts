import { isHiddenView, isProjectIconName } from '@ruimte/contracts';
import type { NewView } from '../../../../../packages/extension/project';
import { viewInfoOf } from '../node-info.ts';
import { ExtensionRefusal } from '../refusal.ts';
import { execute, folderOf, type ProjectCallContext, type ProjectCallHandlers } from './call.ts';
import { assertProjectFile } from './project-file.ts';
import { newViewName } from './view-name.ts';

async function create(context: ProjectCallContext, view: NewView): Promise<{ id: string }> {
    if (view.kind === 'file') {
        await assertProjectFile(context, view.path);
    }

    const { viewId } = await execute(context, 'view.create', {
        kind: view.kind,
        name: newViewName(view),
        url: view.kind === 'browser' ? view.url : null,
        path: view.kind === 'file' ? view.path : null,
        command: null,
        provider: null,
        ...(view.kind === 'database' ? { connection: view.connection.id, schema: view.schema, table: view.table } : {})
    });

    return { id: viewId };
}

export const viewsCalls: ProjectCallHandlers<'views'> = {
    'views.list': async (context) => {
        folderOf(context);

        const { views } = await context.machine.projects().content(context.projectId);

        return views.filter((view) => !isHiddenView(view)).map(viewInfoOf);
    },
    'views.create': create,
    'views.rename': async (context, view, name) => {
        await execute(context, 'view.rename', { viewId: view.id, name });
    },
    'views.duplicate': async (context, view) => {
        const { viewId } = await execute(context, 'view.duplicate', { viewId: view.id });

        return { id: viewId };
    },
    'views.setIcon': async (context, view, icon) => {
        // The action answers an agent with every name there is, which reads as something that was not found.
        if (icon !== null && !isProjectIconName(icon)) {
            throw new ExtensionRefusal('refused', `${icon} is no icon a person picks from`);
        }

        await execute(context, 'view.setIcon', { viewId: view.id, icon });
    }
};
