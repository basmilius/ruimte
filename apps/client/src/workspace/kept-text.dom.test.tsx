import { afterEach, beforeEach, expect, test } from 'bun:test';
import { deleteProject } from '@/project/open';
import { textDrafts, useTextDrafts } from '@/state/text-drafts';
import { setAuxWindowId } from '@/state/window-target';
import { TransportError } from '@/transport-api/transport';
import { until } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const ENDPOINT_ID = 'fake-machine';
const PATH = '/work/atlas/greet.ts';

let machine: FakeMachine;
let workspace: FakeWorkspace | null = null;

async function openProject(): Promise<void> {
    workspace = await openFakeWorkspace(machine, { views: [] } as never, { activeViewId: null, views: {} });
}

/* The page goes, and what it kept is there for the next one. */
function leavePage(): void {
    window.dispatchEvent(new Event('pagehide'));
    const kept = { ...localStorage };
    workspace?.close();
    useTextDrafts.setState({ rows: {} });
    Object.entries(kept).forEach(([key, value]) => localStorage.setItem(key, value as string));
}

beforeEach(() => {
    machine = new FakeMachine();
    machine.answer('fs.write', ({ text }) => ({ size: text.length, mtime: 2 }));
});

afterEach(() => {
    workspace?.close();
    workspace = null;
    setAuxWindowId(undefined);
    textDrafts.forget(ENDPOINT_ID);
});

test('text typed while the machine was gone goes to its file once the project is open there again', async () => {
    await openProject();
    machine.answer('fs.write', () => {
        throw new TransportError('not-connected', 'not connected');
    });
    textDrafts.open(ENDPOINT_ID, PATH, { text: 'one', mtime: 1 });
    machine.drop();
    textDrafts.edit(ENDPOINT_ID, PATH, 'typed');
    expect(await textDrafts.save(ENDPOINT_ID, PATH)).toBe(false);

    machine.answer('fs.write', ({ text }) => ({ size: text.length, mtime: 2 }));
    machine.reopen();

    await until(() => !textDrafts.isUnsaved(ENDPOINT_ID, PATH));
    expect(machine.requests('fs.write').at(-1)).toEqual({ path: PATH, text: 'typed', expectedMtime: 1 });
});

test('text typed a moment before the page went is written when the project opens again', async () => {
    await openProject();
    textDrafts.open(ENDPOINT_ID, PATH, { text: 'one', mtime: 1 });
    textDrafts.edit(ENDPOINT_ID, PATH, 'typed');
    leavePage();
    expect(machine.requests('fs.write')).toEqual([]);

    await openProject();

    await until(() => machine.requests('fs.write').length > 0);
    expect(machine.requests('fs.write')).toEqual([{ path: PATH, text: 'typed', expectedMtime: 1 }]);
});

test('an auxiliary window leaves kept text to the window that has the project', async () => {
    await openProject();
    textDrafts.open(ENDPOINT_ID, PATH, { text: 'one', mtime: 1 });
    textDrafts.edit(ENDPOINT_ID, PATH, 'typed');
    leavePage();

    setAuxWindowId('aux-1');
    await openProject();
    expect(textDrafts.draft(ENDPOINT_ID, PATH)).toBeUndefined();
    leavePage();

    setAuxWindowId(null);
    await openProject();
    expect(textDrafts.draft(ENDPOINT_ID, PATH)?.text).toBe('typed');
});

test('deleting a project takes the text kept for it along', async () => {
    await openProject();
    machine.answer('project.delete', () => ({}));
    textDrafts.open(ENDPOINT_ID, PATH, { text: 'one', mtime: 1 });
    textDrafts.edit(ENDPOINT_ID, PATH, 'typed');
    window.dispatchEvent(new Event('pagehide'));
    expect(Object.keys(localStorage).some((key) => key.includes(PATH))).toBe(true);

    await deleteProject(ENDPOINT_ID, 'project-atlas', false);
    window.dispatchEvent(new Event('pagehide'));
    expect(Object.keys(localStorage).some((key) => key.includes(PATH))).toBe(false);
});
