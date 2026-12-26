import { afterEach, beforeEach, expect, test } from 'bun:test';
import { act } from 'react';
import { ConnectionProvider } from '@/workspace/ConnectionProvider';
import { windowWorkspace } from '@/workspace/window';
import { mount, until, type Mounted } from '../../../testing/dom';
import { FakeMachine } from '../../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../../testing/fake-workspace';
import { useFileBranch } from './use-git-root';

const STATUS = {
    repo: true,
    root: '/repo',
    branch: 'main',
    detached: false,
    upstream: null,
    ahead: 0,
    behind: 0,
    base: null,
    mergeBase: null,
    files: [],
    truncated: false,
    live: true
} as const;

function Reader() {
    return <output>{useFileBranch('/repo/src/file.txt')}</output>;
}

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;

beforeEach(async () => {
    machine = new FakeMachine();
    workspace = await openFakeWorkspace(machine, { views: [] }, { activeViewId: null, views: {} });
    machine.answer('git.status', () => ({ ...STATUS, files: [] }));
    page = mount();
});

afterEach(async () => {
    await page.unmount();
    workspace.close();
});

test('a file opened while the link is down learns its branch once the link is back', async () => {
    machine.drop();
    await page.render(
        <ConnectionProvider connection={windowWorkspace()!.connection}>
            <Reader />
        </ConnectionProvider>
    );
    expect(page.host.querySelector('output')?.textContent).toBe('');

    await act(async () => machine.reopen());
    await until(() => page.host.querySelector('output')?.textContent === 'main');
});
