import { folderOf, type ProjectCallHandlers } from './call.ts';

export const agentsCalls: ProjectCallHandlers<'agents'> = {
    'agents.run': (context, prompt, options) =>
        context.machine
            .chats()
            .run(folderOf(context), { prompt: [prompt, ...(options?.context ?? [])].join('\n\n'), provider: options?.provider }, context.signal),
    'agents.start': async ({ machine, extension, projectId, grant }, options = {}) => {
        const { near, view, folder, hidden, prompt, provider, title, mode } = options;
        // A chat in another project's folder has no canvas of this one to stand on, and one the extension draws stands on none.
        const placed = folder === undefined && hidden !== true;
        const { nodeId } = await machine
            .chats()
            .start(
                extension,
                { projectId, folder, hidden, prompt, provider, title, mode, viewId: placed ? view?.id : undefined, beside: placed ? near?.[0]?.id : undefined },
                grant.check
            );

        return { id: nodeId };
    }
};
