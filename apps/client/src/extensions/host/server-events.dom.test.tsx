import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from 'bun:test';
import type { ExtensionManifest } from '@ruimte/contracts';
import { clientApiFor, type LoadedExtension } from '@/extensions/host/client-api';
import { forgetExtension, registerExtension } from '@/extensions/host/runtime';
import { useInstalledExtensions } from '@/extensions/installed';
import { until } from '../../../testing/dom';
import { connectFakeMachine, FakeMachine } from '../../../testing/fake-machine';

// The quiet machine of mode `none`, beside the machine in front.
const quiet = new FakeMachine();

// A copy, since a mock changes a module's exports in place, and the files after this one get the real ones back.
const hostTransport = { ...(await import('@/transport/host-transport')) };

let disconnect: (() => void) | null = null;

beforeAll(async () => {
    await mock.module('@/transport/host-transport', () => ({ ...hostTransport, hostLink: async () => quiet }));
});

afterAll(async () => {
    await mock.module('@/transport/host-transport', () => hostTransport);
});

afterEach(() => {
    disconnect?.();
    disconnect = null;
    forgetExtension('acme.probe');
    useInstalledExtensions.setState({ onHost: undefined });
});

function loaded(): ReturnType<typeof clientApiFor> {
    const manifest: ExtensionManifest = { id: 'acme.probe', name: 'Probe', version: '0.1.0', api: '1.0', permissions: {} };
    const extension: LoadedExtension = { manifest, base: '/', disposers: [], settings: null };

    registerExtension(extension);

    return clientApiFor(extension);
}

describe('what server/ says', () => {
    test('is heard on the quiet machine that runs it, where its calls go, and not on the machine in front', async () => {
        const inFront = new FakeMachine();
        const api = loaded();
        const heard: string[] = [];

        disconnect = connectFakeMachine(inFront);
        useInstalledExtensions.setState({ onHost: ['acme.probe'] });

        const stop = api.serverEvents<{ counted: { count: number } }>().on('counted', ({ count }) => void heard.push(`counted ${count}`));

        // The link to the quiet machine comes after a turn of the event loop, and what it says before then is lost.
        await until(() => {
            if (heard.length === 0) {
                quiet.emit('extension.message', { id: 'acme.probe', name: 'counted', payload: { count: 1 } });
            }

            return heard.length > 0;
        });
        inFront.emit('extension.message', { id: 'acme.probe', name: 'counted', payload: { count: 2 } });
        stop();
        quiet.emit('extension.message', { id: 'acme.probe', name: 'counted', payload: { count: 3 } });

        expect(heard).toEqual(['counted 1']);
    });
});
