import type { Area } from '../area.ts';
import type { BrowserControl } from '../browser/control.ts';
import { probeDevServers } from '../browser/dev-servers.ts';
import type { BrowserManager } from '../browser/manager.ts';
import type { BrowserPages } from '../browser/pages.ts';
import type { Dispatcher } from '../dispatcher.ts';
import { streamingGate } from '../streams/streaming-gate.ts';

interface BrowserDeps {
    browsers: BrowserManager;
    pages: BrowserPages;
    control: BrowserControl;
    streamingAllowed(): boolean;
}

export function browserArea(deps: BrowserDeps): Area {
    const { browsers, pages, control } = deps;

    return {
        name: 'browser',
        sources: [browsers, pages],
        holders: [browsers, pages, control],
        connect: ({ client, sink }) => [control.connect(client, sink)],
        handlers: (dispatcher) => registerRequests(dispatcher, deps),
        stop: [{ phase: 'end', label: 'Closing browsers', run: () => browsers.closeAll() }]
    };
}

function registerRequests(dispatcher: Dispatcher, { browsers, pages, control, streamingAllowed }: BrowserDeps): void {
    const requireStreaming = streamingGate(streamingAllowed);

    dispatcher.register('browser.open', (payload, client) => {
        requireStreaming();
        return browsers.open(
            payload.browserId,
            client.id,
            payload.url,
            payload.width,
            payload.height,
            payload.stream,
            payload.deviceScaleFactor,
            payload.binary
        );
    });
    // Detach and kill let a client clean up after the policy changed, so they stay open.
    dispatcher.register('browser.detach', (payload, client) => {
        browsers.detach(payload.browserId, client.id);
        return {};
    });
    dispatcher.register('browser.kill', (payload, client) => {
        browsers.kill(payload.browserId, client.id);
        return {};
    });
    dispatcher.register(
        'browser.navigate',
        (payload, client) => {
            requireStreaming();
            return browsers.navigate(payload.browserId, client.id, payload.url);
        },
        { count: ['actions.browser'] }
    );
    dispatcher.register(
        'browser.command',
        (payload, client) => {
            requireStreaming();
            return browsers.command(payload.browserId, client.id, payload.command, payload.ignoreCache);
        },
        { count: ['actions.browser'] }
    );
    dispatcher.register('browser.resize', async (payload, client) => {
        requireStreaming();
        await browsers.resize(payload.browserId, client.id, payload.width, payload.height, payload.deviceScaleFactor);
        return {};
    });
    dispatcher.register('browser.input', async (payload, client) => {
        requireStreaming();
        await browsers.input(payload.browserId, client.id, payload.input);
        return {};
    });
    dispatcher.register('browser.errors', (payload, client) => {
        requireStreaming();
        return { pageErrors: browsers.errorsFor(payload.browserId, client.id) };
    });
    /*
     * Holding a page and answering for it. Outside the streaming gate: these open no browser here.
     * The page is the client's own, and all this machine does is remember who has it and pass an
     * agent's word along to them.
     */
    dispatcher.register('browser.hold', async (payload, client) => {
        if (payload.control) {
            if (!(await control.hold(client, payload.state.browserId, payload.control))) {
                return {};
            }
        } else {
            control.release(client.id, payload.state.browserId);
        }
        if (!client.closed) {
            pages.hold(client.id, payload.state, payload.control);
        }
        return {};
    });
    dispatcher.register('browser.release', (payload, client) => {
        control.release(client.id, payload.browserId);
        pages.release(client.id, payload.browserId);
        return {};
    });
    dispatcher.register('browser.controlSet', (payload, client) => control.set(client, payload));
    dispatcher.register('browser.controlState', (payload, client) => control.state(client, payload.projectId));
    dispatcher.register('browser.controlReply', async (payload, client) => {
        await control.incoming(client, payload);
        return {};
    });
    dispatcher.register('browser.controlEvent', async (payload, client) => {
        await control.incoming(client, payload);
        return {};
    });
    dispatcher.register('browser.controlClose', async (payload, client) => {
        await control.close(client, payload.binding, payload.seq);
        return {};
    });
    dispatcher.register('browser.controlClosed', (payload, client) => {
        control.closed(client, payload.binding, payload.seq);
        return {};
    });
    dispatcher.register('browser.driveResult', (payload, client) => {
        pages.settle(client.id, payload, (recipient) => control.isCurrent(recipient));
        return {};
    });
    // Outside the gate: it opens no browser and only reports which local ports answer.
    dispatcher.register('browser.devServers', async (payload) => ({ servers: await probeDevServers(payload.ports, fetch, payload.host) }));
}
