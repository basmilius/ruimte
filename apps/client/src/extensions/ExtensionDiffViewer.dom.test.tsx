import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { act } from 'react';
import { contribute } from '@/state/extension-registry';
import { useFiles } from '@/state/files';
import { mount, until, type Mounted } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const CWD = '/work/atlas';
const FILE = `${CWD}/src/board.poc`;
const CANVAS = { kind: 'canvas', id: 'canvas', name: 'Canvas', nodes: [], edges: [], texts: [], groups: [] };

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let removeViewer: () => void;
let reads = 0;

beforeEach(async () => {
    reads = 0;
    machine = new FakeMachine();
    machine.answer('git.diff', () => {
        reads += 1;

        return { path: 'src/board.poc', diff: `patch ${reads}`, added: 1, deleted: 1, binary: false };
    });
    removeViewer = contribute('diffViewers', {
        id: 'acme.poc/diff',
        title: 'Board',
        extensions: ['poc'],
        component: ({ diff }: { diff: string }) => <p data-testid="extension-diff">{diff}</p>
    });
    workspace = await openFakeWorkspace(machine, { views: [CANVAS] } as never, { activeViewId: CANVAS.id, views: {} });
    page = mount();
    await page.renderApp();
});

afterEach(async () => {
    await page.unmount();
    removeViewer();
    workspace.close();
});

function shown(): string | null {
    return document.querySelector('[data-testid="extension-diff"]')?.textContent ?? null;
}

describe("an extension's diff viewer", () => {
    test("reads the diff Ruimte's own viewer reads, and again when the checkout changes", async () => {
        await act(async () => useFiles.getState().open(FILE, 8, { kind: 'diff', cwd: CWD, scope: 'base', staged: true, base: 'main' }));
        await until(() => shown() === 'patch 1');

        expect(machine.requests('git.diff')[0]).toMatchObject({ cwd: CWD, path: 'src/board.poc', scope: 'base', staged: true, base: 'main' });

        await act(async () => machine.emit('git.changed', { cwd: CWD }));
        await until(() => shown() === 'patch 2');
    });

    test("gives way to Ruimte's own viewer, which says why, while the diff cannot be read", async () => {
        const answer = { path: 'src/board.poc', diff: 'patch', added: 1, deleted: 1, binary: false };
        const failing = (): never => {
            throw new Error('index.lock is in the way');
        };

        machine.answer('git.diff', failing);
        await act(async () => useFiles.getState().open(FILE, 8, { kind: 'diff', cwd: CWD, scope: 'worktree', staged: false }));
        await until(() => document.body.textContent?.includes('index.lock is in the way') ?? false);

        expect(shown()).toBeNull();

        machine.answer('git.diff', () => answer);
        await act(async () => machine.emit('git.changed', { cwd: CWD }));
        await until(() => shown() === 'patch');
    });
});
