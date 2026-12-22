import type { ProjectCallHost, WindowCalls } from '@/extensions/host/project/calls';
import { callScope, currentProjectId } from '@/extensions/host/project/scope';
import { extensionRequest } from '@/extensions/machine-request';

export function contextCalls({ id }: ProjectCallHost): WindowCalls<'context'> {
    return {
        'context.read': async ({ nodes, view }) => {
            const { sources } = await extensionRequest(callScope().link, 'extension.contextRead', {
                id,
                projectId: currentProjectId(),
                ...(nodes === undefined ? {} : { nodeIds: nodes.map((node) => node.id) }),
                ...(view === undefined ? {} : { viewId: view.id })
            });

            return sources;
        }
    };
}
