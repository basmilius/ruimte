import { afterEach, beforeEach, expect, test } from 'bun:test';
import type { ProjectDocument, ProjectView } from '@ruimte/contracts';
import { projectDraftKey } from '@/clients/project/project-draft';
import { useDocument } from '@/state/document';
import { useProject } from '@/state/project';
import { windowWorkspace } from '@/workspace/window';
import { FakeMachine } from '../../testing/fake-machine';
import { FAKE_PROJECT, openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const CHAT: ProjectView = { kind: 'chat', id: 'talk', name: 'In the file', node: { id: 'talk', kind: 'chat', title: 'Talk' } };
const PAGE: ProjectView = { kind: 'browser', id: 'page', name: 'Docs', url: 'https://example.com/' };
const DRAFT_KEY = projectDraftKey('fake-machine', FAKE_PROJECT.projectId, 'w1');

let machine: FakeMachine;
let workspace: FakeWorkspace;

beforeEach(async () => {
    machine = new FakeMachine();
    workspace = await openFakeWorkspace(machine, { views: [CHAT, PAGE] }, { activeViewId: PAGE.id, views: {} });

    // Made before the page was there, with another name for the chat than the file has.
    const base: ProjectDocument = { version: 3, rev: 0, name: FAKE_PROJECT.name, color: FAKE_PROJECT.color, views: [{ ...CHAT, name: 'Talk' }], shared: [] };
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ base, document: { ...base, views: [{ ...CHAT, name: 'In the draft' }] } }));
});

afterEach(() => {
    workspace.close();
    localStorage.clear();
});

test('a draft that does not fit leaves a browser view made since alone, and is asked about at the next open of the project', async () => {
    const { projects } = windowWorkspace()!.connection;
    const shown = useDocument.getState().views;

    await projects.takeAuxDrafts([]);
    expect(useProject.getState().conflict).toBeNull();
    expect(useDocument.getState().views).toBe(shown);
    expect(localStorage.getItem(DRAFT_KEY)).not.toBeNull();

    await projects.openProject(FAKE_PROJECT.projectId);
    expect(useProject.getState().conflict?.rev).toBe(1);
    expect(useDocument.getState().views.map((view) => view.name)).toEqual(['In the draft']);

    await projects.resolveConflict('theirs');
    expect(useDocument.getState().views.map((view) => view.id)).toEqual([CHAT.id, PAGE.id]);
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
});
