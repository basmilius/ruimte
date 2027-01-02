import { toolActions } from '../actions/tool-actions.ts';
import { toolToolkit } from '../tools/tool-tools.ts';
import { defineAgentFeature } from './feature.ts';

declare module '../agent-calls/host.ts' {
    interface AgentHost {
        /* The tools extensions bring, which an agent lists and runs; absent on a host without extensions. */
        extensions?: {
            agentTools(): readonly { id: string; description: string; parameters: unknown }[];
            /* `projectId` is the project the call works in, which is another than the caller's own once it named one. */
            runAgentTool(id: string, input: unknown, context: { caller: string; projectId: string }): Promise<string>;
        };
    }
}

export const toolFeature = defineAgentFeature({
    name: 'tool',
    toolkit: toolToolkit,
    actions: toolActions,
    host: ({ extensions }) => ({ extensions })
});
