import { afterEach, beforeEach, expect, test } from 'bun:test';
import { useLeaveConflict } from '@/project/leave-conflict';
import { closeProject, deleteProject } from '@/project/open';
import { liveDrawing } from '@/state/drawing';
import { useProject } from '@/state/project';
import { textDrafts, useTextDrafts } from '@/state/text-drafts';
import { closeWithoutSaving, dismissClose, useUnsavedClose } from '@/state/unsaved-close';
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
    useUnsavedClose.setState({ pending: null });
    useLeaveConflict.setState({ answer: null });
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

test('a stroke drawn while the machine was gone is written when its closed project opens again', async () => {
    const sketch = { kind: 'drawing', id: 'drawing-sketch', name: 'Sketch' } as const;
    const box = { kind: 'rect', id: 'box', x: 0, y: 0, w: 100, h: 60, stroke: 'ink', strokeWidth: 2, seed: 1 } as const;
    const openSketch = async (): Promise<void> => {
        workspace = await openFakeWorkspace(machine, { views: [sketch] }, { activeViewId: sketch.id, views: {} });
        await until(() => liveDrawing(sketch.id)?.rev === 3);
    };
    machine.answer('drawing.open', () => ({ document: { version: 1 as const, rev: 3, elements: [] } }));
    machine.answer('drawing.save', ({ baseRev }) => ({ rev: baseRev + 1 }));
    await openSketch();
    machine.drop();
    liveDrawing(sketch.id)!.addElement(box);
    await closeProject();
    workspace?.close();

    machine.reopen();
    await openSketch();

    // Leaving the window writes what is pending at once, instead of after the save delay.
    window.dispatchEvent(new Event('beforeunload'));
    await until(() => machine.requests('drawing.save').length > 0);
    expect(machine.requests('drawing.save')).toMatchObject([{ viewId: sketch.id, baseRev: 3, content: { elements: [{ id: 'box' }] } }]);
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

test('deleting a project asks about text that cannot be saved, and keeps the project with it', async () => {
    await openProject();
    machine.answer('project.delete', () => ({}));
    machine.answer('fs.write', () => {
        throw new TransportError('denied', 'Read only');
    });
    textDrafts.open(ENDPOINT_ID, PATH, { text: 'one', mtime: 1 });
    textDrafts.edit(ENDPOINT_ID, PATH, 'typed');

    const staying = deleteProject(ENDPOINT_ID, 'project-atlas', false);
    await until(() => useUnsavedClose.getState().pending !== null);
    dismissClose();
    expect(await staying).toBe(false);
    expect(machine.requests('project.delete')).toEqual([]);
    expect(textDrafts.draft(ENDPOINT_ID, PATH)?.text).toBe('typed');

    const deleting = deleteProject(ENDPOINT_ID, 'project-atlas', false);
    await until(() => useUnsavedClose.getState().pending !== null);
    closeWithoutSaving(useUnsavedClose.getState().pending!);
    expect(await deleting).toBe(true);
    expect(machine.requests('project.delete')).toHaveLength(1);
});

test('deleting asks once, after one try, about text an auxiliary window keeps again on its way out', async () => {
    await openProject();
    machine.answer('project.delete', () => ({}));
    machine.answer('fs.write', () => {
        throw new TransportError('denied', 'Read only');
    });
    textDrafts.open(ENDPOINT_ID, PATH, { text: 'one', mtime: 1 });
    textDrafts.edit(ENDPOINT_ID, PATH, 'typed');
    window.dispatchEvent(new Event('pagehide'));
    const kept = Object.entries({ ...localStorage }).filter(([key]) => key.includes(PATH));
    const questions: number[] = [];
    const stop = useUnsavedClose.subscribe(({ pending }) => void (pending !== null && questions.push(machine.requests('fs.write').length)));

    const deleting = deleteProject(ENDPOINT_ID, 'project-atlas', false, {
        save: async () => true,
        leave: async () => {
            kept.forEach(([key, value]) => localStorage.setItem(key, value));

            return true;
        }
    });
    await until(() => useUnsavedClose.getState().pending !== null);
    closeWithoutSaving(useUnsavedClose.getState().pending!);
    expect(await deleting).toBe(true);
    stop();
    expect(questions).toEqual([1]);
    expect(Object.keys(localStorage).some((key) => key.includes(PATH))).toBe(false);
});

test('deleting a project that is not open asks about the text an earlier page kept for it', async () => {
    await openProject();
    machine.answer('project.delete', () => ({}));
    textDrafts.open(ENDPOINT_ID, PATH, { text: 'one', mtime: 1 });
    textDrafts.edit(ENDPOINT_ID, PATH, 'typed');
    window.dispatchEvent(new Event('pagehide'));
    machine.answer('fs.write', () => {
        throw new TransportError('denied', 'Read only');
    });
    await closeProject();
    useTextDrafts.setState({ rows: {} });

    const deleting = deleteProject(ENDPOINT_ID, 'project-atlas', false);
    await until(() => useUnsavedClose.getState().pending !== null);
    expect(useUnsavedClose.getState().pending?.paths).toEqual([PATH]);
    expect(machine.requests('fs.write')).toHaveLength(1);
    dismissClose();
    expect(await deleting).toBe(false);
    expect(machine.requests('project.delete')).toEqual([]);
});

test('deleting a project asks about the edits of an open conflict, and stays with them', async () => {
    await openProject();
    machine.answer('project.delete', () => ({}));
    useProject.getState().setConflict({ version: 3, rev: 9, name: 'Atlas', color: '#000', views: [] });

    const staying = deleteProject(ENDPOINT_ID, 'project-atlas', false);
    await until(() => useLeaveConflict.getState().answer !== null);
    useLeaveConflict.getState().answer!(false);
    expect(await staying).toBe(false);
    expect(machine.requests('project.delete')).toEqual([]);
    expect(useProject.getState().current?.projectId).toBe('project-atlas');

    const deleting = deleteProject(ENDPOINT_ID, 'project-atlas', false);
    await until(() => useLeaveConflict.getState().answer !== null);
    useLeaveConflict.getState().answer!(true);
    expect(await deleting).toBe(true);
    expect(machine.requests('project.delete')).toHaveLength(1);
});

test('a window that goes while the storage is full is held, with the text still in it', async () => {
    await openProject();
    machine.answer('fs.write', () => {
        throw new TransportError('denied', 'Read only');
    });
    textDrafts.open(ENDPOINT_ID, PATH, { text: 'one', mtime: 1 });
    textDrafts.edit(ENDPOINT_ID, PATH, 'typed');
    const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')!;
    const full: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> = {
        getItem: () => null,
        setItem: () => {
            throw new DOMException('Full', 'QuotaExceededError');
        },
        removeItem: () => undefined
    };
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: full });

    try {
        const going = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(going);
        expect(going.defaultPrevented).toBe(true);
        await until(() => useUnsavedClose.getState().pending !== null);
        dismissClose();
        expect(textDrafts.draft(ENDPOINT_ID, PATH)?.text).toBe('typed');
    } finally {
        Object.defineProperty(globalThis, 'localStorage', before);
    }
});
