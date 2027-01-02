import type { AgentRunOptions } from '../../../../../packages/extension/project';
import { agentStartRefusal } from '../policy.ts';
import { ExtensionRefusal, refuse } from '../refusal.ts';
import { folderOf, type ProjectCallHandlers } from './call.ts';

type RunOptions = Omit<AgentRunOptions, 'signal'>;

/* A prompt with its context under it, as the CLI is handed it. */
function promptOf(prompt: string, { context = [], provider }: RunOptions = {}): { prompt: string; provider: string | undefined } {
    return { prompt: [prompt, ...context].join('\n\n'), provider };
}

export const agentsCalls: ProjectCallHandlers<'agents'> = {
    'agents.list': (context) => {
        folderOf(context);

        return context.machine.agents().list(context.projectId);
    },
    'agents.run': (context, prompt, options) => context.machine.chats().run(folderOf(context), promptOf(prompt, options), context.signal),
    // The pieces go to the process as they come, and the answer is only that the run ended.
    'agents.stream': async (context, prompt, options, run) => {
        const { server, signal } = context;
        const folder = folderOf(context);

        if (server === null) {
            throw new ExtensionRefusal('unavailable', 'A client streams a run through a request of its own');
        }

        await context.machine.chats().stream(
            folder,
            promptOf(prompt, options),
            (text) => {
                if (!signal.aborted) {
                    server.agentPiece(run, text);
                }
            },
            signal
        );

        return null;
    },
    'agents.start': async ({ machine, extension, projectId, grant }, options = {}) => {
        const { view, beside, worktree, ...start } = options;

        refuse(agentStartRefusal(extension, options, grant.permissions));

        const { nodeId, worktree: made } = await machine
            .chats()
            .start(extension, { ...start, projectId, viewId: view?.id, beside: beside?.id, worktree: worktree === true ? {} : worktree }, grant.check);

        return { id: nodeId, worktree: made };
    }
};
