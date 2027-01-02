import { useProviderAccountsStore, useUsageStore } from '@adecore/agents-react/state';
import type { ProjectDocument, ProjectLocal, ProjectSummary, ProjectView } from '@ruimte/contracts';
import { dropClientLocal } from '@/clients/project/client-local';
import { forgetCachedList } from '@/clients/project/list';
import { LOCAL_ENDPOINT_ID, useEndpoints, type Endpoint } from '@/state/endpoints';
import { useProjectList } from '@/state/project-list';
import { textDrafts } from '@/state/text-drafts';
import { dropMachine, enterWorkspace, showStart } from '@/workspace/connections';
import { connectFakeMachine, type FakeMachine } from './fake-machine';
import { projectSummary } from './project-fixtures';
import { closedAfterTest } from './test-scope';

export const FAKE_PROJECT = projectSummary('project-atlas', 'Atlas', '/work/atlas');

// The web client has no machine of its own to open a project on, so the project is on a machine of the list.
const ENDPOINT: Endpoint = {
    id: 'fake-machine',
    label: 'Fake machine',
    httpBaseUrl: 'http://127.0.0.1:1',
    wsBaseUrl: 'ws://127.0.0.1:1',
    reachability: 'lan',
    daemonId: 'fake-machine',
    daemonPublicKey: null
};

export interface FakeWorkspace {
    close(): void;
}

/*
 * A project open in the window, on a fake machine that answered `project.open` with these views. With
 * `thisMachine` the fake stands in for the machine the app runs, which needs a desktop bridge set first.
 */
export async function openFakeWorkspace(
    machine: FakeMachine,
    document: Omit<ProjectDocument, 'version' | 'rev' | 'name' | 'color'>,
    local: ProjectLocal,
    summary: Partial<ProjectSummary> = {},
    options: { thisMachine?: boolean } = {}
): Promise<FakeWorkspace> {
    const project = { ...FAKE_PROJECT, ...summary };
    machine.answer('project.open', () => ({
        summary: project,
        document: { version: 3, rev: 1, name: FAKE_PROJECT.name, color: FAKE_PROJECT.color, ...document } as ProjectDocument,
        local
    }));
    machine.answer('project.list', () => ({ projects: [project] }));
    const endpointId = options.thisMachine === true ? LOCAL_ENDPOINT_ID : ENDPOINT.id;
    if (endpointId === ENDPOINT.id) {
        useEndpoints.getState().add(ENDPOINT);
    }
    const disconnect = connectFakeMachine(machine, endpointId);
    // Files share a page, and closing an earlier fixture stores its view there, which would win over `local`.
    dropClientLocal(localStorage, endpointId, project.projectId);
    // Closed after the test if the test did not, so a test that failed before it got the fixture leaves no window open.
    const close = closedAfterTest(() => {
        showStart();
        dropMachine(endpointId);
        disconnect();
        useEndpoints.getState().setActive(LOCAL_ENDPOINT_ID);
        useProjectList.getState().forgetProjects(endpointId);
        forgetCachedList(endpointId);
        textDrafts.forget(endpointId);
        useProviderAccountsStore.getState().forget(endpointId);
        useUsageStore.getState().forget(endpointId);
        if (endpointId === ENDPOINT.id) {
            useEndpoints.getState().remove(ENDPOINT.id);
        }
    });
    await enterWorkspace(endpointId, { projectId: FAKE_PROJECT.projectId });
    return { close };
}

/* The Chats project in the window with one chat in it, on a machine that also opens `project` with that chat moved into it. */
export async function openChatsWorkspace(machine: FakeMachine, chat: ProjectView, project: ProjectSummary): Promise<FakeWorkspace> {
    const chats: ProjectSummary = { ...FAKE_PROJECT, projectId: 'project-chats', name: 'Chats', scratch: true };
    const workspace = await openFakeWorkspace(machine, { views: [chat] }, { activeViewId: chat.id, views: {} }, chats);

    machine.answer('project.open', ({ projectId }) => {
        const summary = projectId === project.projectId ? project : chats;
        const document: ProjectDocument = { version: 3, rev: 1, name: summary.name, color: summary.color, views: [chat], shared: [] };

        return { summary, document, local: { activeViewId: summary === chats ? chat.id : null, views: {} } };
    });

    return workspace;
}
