import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { act } from 'react';
import { ReadImage } from '@/chat/ReadImage';
import { TransportError } from '@/transport-api/transport';
import { ConnectionProvider } from '@/workspace/ConnectionProvider';
import { windowWorkspace } from '@/workspace/window';
import { mount, until, type Mounted } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;

async function draw(path: string): Promise<void> {
    await page.render(
        <ConnectionProvider connection={windowWorkspace()!.connection}>
            <ReadImage path={path} />
        </ConnectionProvider>
    );
}

beforeEach(async () => {
    machine = new FakeMachine();
    machine.answer('fs.read', () => ({ kind: 'binary', size: 4, mtime: 1, mime: 'image/png' }) as const);
    workspace = await openFakeWorkspace(machine, { views: [] }, { activeViewId: null, views: {} });
    page = mount();
});

afterEach(async () => {
    await page.unmount();
    workspace.close();
});

describe('the image an agent read', () => {
    test('that is drawn while the link is down is read once it opens again, and never called gone', async () => {
        await act(async () => machine.blink());
        await draw('/work/atlas/shot.png');
        expect(page.host.textContent).not.toContain('That file is no longer there');

        await act(async () => machine.reopen());
        await until(() => page.host.querySelector('img') !== null);
        expect(page.host.textContent).not.toContain('That file is no longer there');
    });

    test('that is gone from the machine says so', async () => {
        machine.answer('fs.read', () => {
            throw new TransportError('not-found', 'No such file');
        });
        await draw('/work/atlas/gone.png');
        await until(() => page.host.textContent!.includes('That file is no longer there'));
    });

    test('that the machine could not read for another reason says that reason, and is never called gone', async () => {
        machine.answer('fs.read', () => {
            throw new TransportError('timeout', 'The machine did not answer in time');
        });
        await draw('/work/atlas/slow.png');
        await until(() => page.host.textContent!.includes('The machine did not answer in time'));
        expect(page.host.textContent).not.toContain('That file is no longer there');
    });
});
