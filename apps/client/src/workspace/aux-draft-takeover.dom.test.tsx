import { afterEach, beforeEach, expect, test } from 'bun:test';
import type { DrawingDocument, ProjectView } from '@ruimte/contracts';
import { projectDraftKey } from '@/clients/project/project-draft';
import { liveDrawing } from '@/state/drawing';
import { useFiles } from '@/state/files';
import { useProject } from '@/state/project';
import { windowWorkspace } from '@/workspace/window';
import { until } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { FAKE_PROJECT, openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const CHAT: ProjectView = { kind: 'chat', id: 'talk', name: 'In the file', node: { id: 'talk', kind: 'chat', title: 'Talk' } };
const SKETCH: ProjectView = { kind: 'drawing', id: 'sketch', name: 'Sketch' };
const ORDERS: ProjectView = { kind: 'database', id: 'orders', name: 'Orders', connectionId: 'shop', schema: 'shop', table: 'orders', mode: 'data' };
const DRAWN: DrawingDocument = { version: 1, rev: 3, elements: [] };
const DRAFT_KEY = projectDraftKey('fake-machine', FAKE_PROJECT.projectId, 'w1');

let machine: FakeMachine;
let workspace: FakeWorkspace;

const takeDraft = async (): Promise<number | undefined> => {
    await windowWorkspace()!.connection.projects.takeAuxDrafts([]);

    return useProject.getState().conflict?.rev;
};

beforeEach(async () => {
    machine = new FakeMachine();
    machine.answer('drawing.open', () => ({ document: DRAWN }));
    machine.answer('drawing.save', ({ baseRev }) => ({ rev: baseRev + 1 }));
    workspace = await openFakeWorkspace(machine, { views: [CHAT, SKETCH, ORDERS] }, { activeViewId: SKETCH.id, views: {} });
    await until(() => liveDrawing(SKETCH.id)?.rev === DRAWN.rev);

    // Made before the drawing and the table were there, with another name for the chat than the file has.
    const base = { version: 3, rev: 0, name: FAKE_PROJECT.name, color: FAKE_PROJECT.color, views: [{ ...CHAT, name: 'Talk' }], shared: [] };
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ base, document: { ...base, views: [{ ...CHAT, name: 'In the draft' }] } }));
});

afterEach(() => {
    workspace.close();
    localStorage.clear();
});

test('a draft that does not fit leaves a stroke that is not saved on screen, and is asked about once it is', async () => {
    liveDrawing(SKETCH.id)!.addElement({ kind: 'rect', id: 'box', x: 0, y: 0, w: 100, h: 60, stroke: 'ink', strokeWidth: 2, seed: 1 });

    expect(await takeDraft()).toBeUndefined();
    expect(liveDrawing(SKETCH.id)?.elements).toHaveLength(1);
    expect(localStorage.getItem(DRAFT_KEY)).not.toBeNull();

    await windowWorkspace()!.connection.drawings.flush();
    expect(machine.requests('drawing.save')).toHaveLength(1);
    expect(await takeDraft()).toBe(1);
});

test('a draft that does not fit waits for the rows of a table that were not submitted', async () => {
    useFiles.getState().setUnsubmitted(ORDERS.id, true);
    expect(await takeDraft()).toBeUndefined();

    useFiles.getState().setUnsubmitted(ORDERS.id, false);
    expect(await takeDraft()).toBe(1);
});
