import { browserActions } from '../actions/browser-actions.ts';
import { browserRunActions } from '../actions/browser-run-actions.ts';
import type { BrowserRunHost } from '../browser-runs/browser-runs.ts';
import type { BrowserDriveHost } from '../browser/agent-host.ts';
import { browserToolkit } from '../tools/browser-tools.ts';
import { defineAgentFeature } from './feature.ts';

declare module '../agent-calls/host.ts' {
    interface AgentHost {
        /* Driving the page under a browser node, wherever that page is open; absent on a host without one. */
        browsers?: BrowserDriveHost;
        /* The headless browsers a chat starts for its own work; absent on a host without them. */
        browserRuns?: BrowserRunHost;
    }
}

export const browserFeature = defineAgentFeature({
    name: 'browser',
    toolkit: browserToolkit,
    actions: { ...browserActions, ...browserRunActions },
    host: ({ devices, browserRuns }) => ({ browsers: devices.browserDriver, browserRuns })
});
