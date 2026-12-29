import { browserActions } from '../actions/browser-actions.ts';
import type { AgentBrowserAccess } from '../agent-calls/browser-access.ts';
import { browserToolkit } from '../tools/browser-tools.ts';
import { defineAgentFeature } from './feature.ts';

declare module '../agent-calls/host.ts' {
    interface AgentHost {
        /* Driving the page under a browser node, wherever that page is open; absent on a host without one. */
        browsers?: AgentBrowserAccess;
    }
}

export const browserFeature = defineAgentFeature({
    name: 'browser',
    toolkit: browserToolkit,
    actions: browserActions,
    host: ({ agents }) => ({ browsers: agents.browserAccess })
});
