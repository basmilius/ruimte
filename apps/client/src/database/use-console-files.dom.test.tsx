import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { act } from 'react';
import { useConsoleFiles } from '@/database/use-console-files';
import { useProject } from '@/state/project';
import { TransportError } from '@/transport-api/transport';
import type { Connection } from '@/workspace/connections';
import { ConnectionContext } from '@/workspace/context';
import { mount, until, type Mounted } from '../../testing/dom';
import { FakeLink } from '../../testing/fake-link';

const LISTED = {
    entries: [
        { kind: 'directory', name: 'shop', path: '/repo/.ruimte/private/consoles/shop' },
        { kind: 'file', name: 'shop 1.sql', path: '/repo/.ruimte/private/consoles/shop/shop 1.sql' }
    ]
};

function Probe() {
    return <p>{Object.values(useConsoleFiles()).flat().join(',')}</p>;
}

describe('the consoles of a project', () => {
    let page: Mounted;
    let link: FakeLink;
    let failure: TransportError | null;

    async function show(folder: string): Promise<void> {
        await act(async () => useProject.setState({ current: { projectId: folder, folder } } as never));
    }

    /* A socket that comes back, which reads the consoles again. */
    async function reopen(): Promise<void> {
        await act(async () => {
            link.setStatus('closed');
            link.setStatus('open');
        });
    }

    beforeEach(async () => {
        failure = null;
        link = new FakeLink();
        link.setStatus('open');
        link.request = async () => {
            if (failure !== null) {
                throw failure;
            }
            return LISTED as never;
        };
        page = mount();
        await show('/repo');
        await page.render(
            <ConnectionContext.Provider value={{ endpointId: 'consoles-test', transport: link } as unknown as Connection}>
                <Probe />
            </ConnectionContext.Provider>
        );
        await until(() => page.host.textContent.includes('shop 1.sql'));
    });

    afterEach(async () => {
        await page.unmount();
        useProject.setState({ current: null } as never);
    });

    test('stay as they were when a read fails, and go once their folder is gone', async () => {
        failure = new TransportError('not-readable', 'No permission');
        await reopen();
        expect(page.host.textContent).toContain('shop 1.sql');

        failure = new TransportError('not-found', 'No such folder');
        await reopen();
        expect(page.host.textContent).toBe('');
    });

    test('are never those of the project before when its own cannot be read', async () => {
        failure = new TransportError('not-readable', 'No permission');
        await show('/other');
        expect(page.host.textContent).toBe('');
    });
});
