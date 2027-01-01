import type { HomeAgent } from '../home/home-agent.ts';
import { homeToolkit } from '../tools/home-tools.ts';
import { defineAgentFeature } from './feature.ts';

declare module '../agent-calls/host.ts' {
    interface AgentHost {
        /* The pages of Home, for its chat and the routines in Chats; absent on a host that keeps none. */
        home?: HomeAgent;
    }
}

export const homeFeature = defineAgentFeature({
    name: 'home',
    toolkit: homeToolkit,
    host: ({ home }) => ({ home: home.agent })
});
