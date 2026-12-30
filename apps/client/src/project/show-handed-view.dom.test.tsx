import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { act } from 'react';
import { openProject } from '@/project/open';
import { startShowViewWatch } from '@/project/show-view-watch';
import { openSidebarTarget } from '@/project/sidebar-navigation';
import { useDocument } from '@/state/document';
import { useFiles } from '@/state/files';
import { endpointKey } from '@/state/keys';
import { useProject } from '@/state/project';
import { useProjectList } from '@/state/project-list';
import { showRoutine, useRoutinesStage } from '@/state/routines-stage';
import { setAuxWindowId } from '@/state/window-target';
import { mount, until, type Mounted } from '../../testing/dom';
import { installDesktop, removeDesktop } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { FAKE_PROJECT, openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { emptyCanvas, projectSummary } from '../../testing/project-fixtures';

const ENDPOINT = 'fake-machine';
const BEACON = projectSummary('project-beacon', 'Beacon', '/work/beacon');

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let stopWatch: () => void;
let hand: (viewId: string) => void;
let handed: unknown[][];
let isFree: boolean;

beforeEach(async () => {
    localStorage.clear();
    handed = [];
    isFree = true;
    installDesktop({
        claimWindow: async () => isFree,
        openWindow: (...args) => void handed.push(args.slice(0, 2)),
        onShowView: (listener) => {
            hand = listener;

            return () => undefined;
        }
    });
    machine = new FakeMachine();
    const views = [emptyCanvas(), emptyCanvas('board', 'Board')];
    workspace = await openFakeWorkspace(machine, { views }, { activeViewId: 'main', views: {} });
    machine.answer('project.list', () => ({ projects: [FAKE_PROJECT, BEACON] }));
    machine.answer('project.open', ({ projectId }) => {
        const summary = projectId === BEACON.projectId ? BEACON : FAKE_PROJECT;

        return {
            summary,
            document: { version: 3 as const, rev: 1, name: summary.name, color: summary.color, views },
            local: { activeViewId: 'main', views: {} }
        };
    });
    useProjectList.getState().setProjects(ENDPOINT, [FAKE_PROJECT, BEACON]);
    stopWatch = startShowViewWatch();
    page = mount();
    await page.renderApp();
});

afterEach(async () => {
    await page.unmount();
    stopWatch();
    workspace.close();
    setAuxWindowId(undefined);
    removeDesktop();
});

describe('a view another window hands to this one', () => {
    test('comes up in front of Routines', async () => {
        await act(async () => showRoutine(null));
        await act(async () => hand('board'));
        await until(() => useDocument.getState().activeViewId === 'board');

        expect(useRoutinesStage.getState().open).toBe(false);
    });

    test('waits for the project the window is on its way to', async () => {
        await act(async () => {
            const opening = openProject(ENDPOINT, BEACON.projectId);
            await Promise.resolve();
            await Promise.resolve();
            hand('board');
            expect(useDocument.getState().activeViewId).toBe('main');
            await opening;
        });
        await until(() => useDocument.getState().activeViewId === 'board');

        expect(useProject.getState().current?.projectId).toBe(BEACON.projectId);
    });

    test('is an artifact of Output by the key of its tab, under the title its machine has', async () => {
        machine.answer('artifact.get', () => ({ artifact: { artifactId: 'art-report', title: 'Weekly report' }, versions: [] }) as never);
        await act(async () => hand('artifact:art-report'));
        await until(() => useFiles.getState().tabs.length > 0);

        expect(useFiles.getState().tabs).toMatchObject([{ kind: 'artifact', artifactId: 'art-report', title: 'Weekly report' }]);
    });
});

describe('an agent whose project another window has', () => {
    const target = { endpointId: ENDPOINT, projectId: BEACON.projectId, viewId: 'board', nodeId: 'chat-1' };
    const key = endpointKey(ENDPOINT, BEACON.projectId);

    test('opens there on the view that holds it, and a run of a routine on the project alone', async () => {
        isFree = false;
        await act(async () => openSidebarTarget(target));
        await act(async () => openSidebarTarget({ ...target, viewId: '', run: { projectId: BEACON.projectId, routineId: 'nightly', runId: 'run-1' } }));

        expect(handed).toEqual([
            [key, 'board'],
            [key, undefined]
        ]);
        expect(useProject.getState().current?.projectId).toBe(FAKE_PROJECT.projectId);
        expect(useDocument.getState().activeViewId).toBe('main');
    });

    test('never takes an auxiliary window out of its project', async () => {
        setAuxWindowId('w1');
        await act(async () => openSidebarTarget(target));

        expect(handed).toEqual([[key, 'board']]);
        expect(useProject.getState().current?.projectId).toBe(FAKE_PROJECT.projectId);
    });
});
