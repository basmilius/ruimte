import type { Area } from '../area.ts';
import type { BrowserRuns } from '../browser-runs/browser-runs.ts';
import type { Dispatcher } from '../dispatcher.ts';
import { streamingGate } from '../streams/streaming-gate.ts';

interface BrowserRunsDeps {
    runs: BrowserRuns;
    streamingAllowed(): boolean;
}

/* What a person sees and does of the browsers agents run: the live pages, pause and stop, and the card for a public address. */
export function browserRunsArea(deps: BrowserRunsDeps): Area {
    const { runs } = deps;

    return {
        name: 'browserRuns',
        sources: [runs, runs.films],
        holders: [runs.films],
        handlers: (dispatcher) => registerRequests(dispatcher, deps),
        stop: [{ phase: 'end', label: "Ending the agents' browsers", run: () => runs.endAll('gone') }]
    };
}

function registerRequests(dispatcher: Dispatcher, { runs, streamingAllowed }: BrowserRunsDeps): void {
    const requireStreaming = streamingGate(streamingAllowed);

    dispatcher.register('browserRun.status', () => runs.status());

    // Outside the streaming gate: a person stops what they cannot watch.
    dispatcher.register('browserRun.control', (payload) => runs.control(payload.sessionId, payload.action), { count: ['actions.browser'] });

    dispatcher.register('browserRun.answer', (payload) => ({ accepted: runs.answerApproval(payload.requestId, payload.allow) }));

    dispatcher.register('browserRun.watch', async (payload, client) => {
        requireStreaming();
        await runs.watch(client.id, payload);

        return {};
    });

    dispatcher.register('browserRun.unwatch', (payload, client) => {
        runs.films.unwatch(client.id, payload.watchId);

        return {};
    });
}
