import { afterEach, beforeEach, expect, test } from 'bun:test';
import { ContextMenu } from '@adecore/ui';
import { MachineDetail } from '@/machine-ui/MachineDetail';
import { deleteProject, openProject } from '@/project/open';
import { ProjectPlaceActions } from '@/project/ProjectActions';
import { endpointById } from '@/state/endpoints';
import { useProject } from '@/state/project';
import { useProjectList } from '@/state/project-list';
import { textDrafts } from '@/state/text-drafts';
import { openContextMenu } from '../../testing/canvas-page';
import { clickOn, mount, until } from '../../testing/dom';
import { buttonWithText, dialogButton, dialogTitled, menuItemNamed, tabNamed } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { FAKE_PROJECT, openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const MACHINE = 'fake-machine';
const PATH = '/work/borealis/greet.ts';
const CLOSED = { ...FAKE_PROJECT, projectId: 'project-borealis', name: 'Borealis', folder: '/work/borealis', closedAt: 5 };
const TEXT_KEY = `ruimte.textDraft.${MACHINE}:${PATH}`;
const EDITS_KEY = `ruimte.projectDraft.${MACHINE}:${CLOSED.projectId}`;

let machine: FakeMachine;
let workspace: FakeWorkspace;

beforeEach(async () => {
    machine = new FakeMachine();
    machine.answer('project.delete', () => ({}));
    workspace = await openFakeWorkspace(machine, { views: [] }, { activeViewId: null, views: {} });
    useProjectList.getState().setProjects(MACHINE, [FAKE_PROJECT, CLOSED]);
    // What an earlier page of this project could not save.
    localStorage.setItem(TEXT_KEY, JSON.stringify({ projectId: CLOSED.projectId, disk: 'one', mtime: 1, text: 'typed', staged: false }));
    localStorage.setItem(EDITS_KEY, '{}');
});

afterEach(() => {
    workspace.close();
    localStorage.clear();
});

test('Remove from Recent names what is not saved, and deletes only after a yes', async () => {
    const page = mount();
    const row = { endpointId: MACHINE, machineLabel: 'Fake machine', connected: true, summary: CLOSED };
    await page.renderApp(
        <ContextMenu.Root>
            <ContextMenu.Trigger render={<div id="row" />} />
            <ContextMenu.Popup>
                <ProjectPlaceActions row={row} platform={null} current={false} />
            </ContextMenu.Popup>
        </ContextMenu.Root>
    );
    const remove = async (): Promise<void> => {
        await openContextMenu(document.querySelector('#row')!);
        await clickOn(menuItemNamed('Remove from Recent'));
        await until(() => dialogTitled('Remove Borealis with unsaved changes?') !== null);
        // The menu would lie over the question.
        await until(() => menuItemNamed('Remove from Recent') === null);
    };

    await remove();
    expect(dialogTitled('Borealis')!.textContent).toContain('greet.ts, changes in Borealis');
    await clickOn(buttonWithText('Cancel', dialogTitled('Borealis')!));
    await until(() => dialogTitled('Borealis') === null);
    expect(machine.requests('project.delete')).toEqual([]);

    await remove();
    await clickOn(buttonWithText('Remove anyway', dialogTitled('Borealis')!));
    await until(() => localStorage.getItem(TEXT_KEY) === null);
    expect(machine.requests('project.delete')).toEqual([{ projectId: CLOSED.projectId, removeFiles: false }]);
    expect(localStorage.getItem(EDITS_KEY)).toBeNull();
});

test('a project with an open conflict is deleted, without a save', async () => {
    useProject.getState().setConflict({ version: 3, rev: 9, name: 'Atlas', color: '#000', views: [] });
    useProject.getState().setDirty(true);

    await deleteProject(MACHINE, FAKE_PROJECT.projectId, false);
    expect(machine.requests('project.delete')).toHaveLength(1);
    expect(machine.requests('project.save')).toEqual([]);
});

test('a project does not open while it is being deleted', async () => {
    const answer = Promise.withResolvers<object>();
    machine.answer('project.delete', () => answer.promise as never);
    const opened = machine.requests('project.open').length;
    const deletion = deleteProject(MACHINE, CLOSED.projectId, false);

    expect(await openProject(MACHINE, CLOSED.projectId)).toBe('cancelled');
    expect(machine.requests('project.open')).toHaveLength(opened);
    answer.resolve({});
    await deletion;
});

test('forgetting a machine names what is not saved in its projects', async () => {
    const page = mount();
    textDrafts.open(MACHINE, '/work/atlas/notes.md', { text: 'one', mtime: 1 });
    textDrafts.stage(MACHINE, '/work/atlas/notes.md', { text: 'one', mtime: 1 }, 'typed');
    await page.render(<MachineDetail entry={{ id: MACHINE, endpoint: endpointById(MACHINE)!, machine: null, local: false, onAccount: false }} />);
    await clickOn(tabNamed('Access'));
    await clickOn(buttonWithText('Forget'));

    expect(dialogTitled('Forget')!.textContent).toContain('notes.md, greet.ts, changes in Borealis');
    await clickOn(dialogButton('Forget'));
    await until(() => localStorage.getItem(EDITS_KEY) === null);
    expect(localStorage.getItem(TEXT_KEY)).toBeNull();
});
