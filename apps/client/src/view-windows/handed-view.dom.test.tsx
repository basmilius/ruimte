import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { useSubagentView } from '@adecore/agents-react/chat';
import type { ProjectView } from '@ruimte/contracts';
import { auxWindowKey } from '@ruimte/desktop-bridge';
import { act } from 'react';
import { openHomeLink } from '@/home/card-port';
import { selectArtifactVersion, useArtifactSelection } from '@/output/open';
import { bootWindow, openProject, projectSwitch } from '@/project/open';
import { openSidebarTarget } from '@/project/sidebar-navigation';
import { revealNode, showView } from '@/project/views';
import { useDocument } from '@/state/document';
import { useFiles } from '@/state/files';
import { waitKey } from '@/state/handed-view';
import { endpointKey } from '@/state/keys';
import { useProject } from '@/state/project';
import { useProjectList } from '@/state/project-list';
import { showRoutine, useRoutinesPanel } from '@/state/routines-panel';
import { isElsewhere } from '@/state/view-homes';
import { setAuxWindowId } from '@/state/window-target';
import { usePromptFront } from '@/surface/canvas/prompt-stack';
import { startHandedView } from '@/view-windows/handed-view';
import type { WindowMessage } from '@/view-windows/messages';
import { writeAuxViews } from '@/view-windows/registry';
import { mount, until, type Mounted } from '../../testing/dom';
import { installDesktop, removeDesktop } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { FAKE_PROJECT, openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { chatView, emptyCanvas, projectSummary } from '../../testing/project-fixtures';

const ENDPOINT = 'fake-machine';
const BEACON = projectSummary('project-beacon', 'Beacon', '/work/beacon');
const ATLAS_KEY = endpointKey(ENDPOINT, FAKE_PROJECT.projectId);
const BEACON_KEY = endpointKey(ENDPOINT, BEACON.projectId);
const VIEWS = [emptyCanvas(), emptyCanvas('board', 'Board'), chatView('review', 'Review')];
const VERSION = {
    versionId: 'version-2',
    number: 2,
    createdAt: 1,
    title: 'Weekly report',
    files: [{ name: 'report.md', mime: 'text/markdown', size: 12 }],
    totalBytes: 0,
    provenance: { maker: 'agent' },
    copiedTo: []
};
const REPORT = { artifact: { artifactId: 'art-report', title: 'Weekly report', kind: 'document', latest: VERSION }, versions: [VERSION] };

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let stopWatch: () => void;
let hand: (viewId: string, project: string) => void;
let handed: unknown[][];
let posted: { to: string; message: WindowMessage }[];
let isFree: boolean;
let auxWindows: () => Promise<string[]>;

beforeEach(async () => {
    localStorage.clear();
    handed = [];
    posted = [];
    isFree = true;
    auxWindows = async () => [];
    installDesktop({
        claimWindow: async () => isFree,
        openWindow: (...args) => void handed.push(args.slice(0, 2)),
        postToWindow: async (to, text) => {
            posted.push({ to, message: JSON.parse(text) as WindowMessage });

            return false;
        },
        auxWindows: () => auxWindows(),
        onShowView: (listener) => {
            hand = listener;

            return () => undefined;
        }
    });
    machine = new FakeMachine();
    workspace = await openFakeWorkspace(machine, { views: VIEWS }, { activeViewId: 'main', views: {} });
    machine.answer('project.list', () => ({ projects: [FAKE_PROJECT, BEACON] }));
    machine.answer('project.open', ({ projectId }) => {
        const summary = projectId === BEACON.projectId ? BEACON : FAKE_PROJECT;

        return {
            summary,
            document: { version: 3 as const, rev: 1, name: summary.name, color: summary.color, views: VIEWS },
            local: { activeViewId: 'main', views: {} }
        };
    });
    useProjectList.getState().setProjects(ENDPOINT, [FAKE_PROJECT, BEACON]);
    machine.answer('artifact.get', () => REPORT as never);
    stopWatch = startHandedView();
    page = mount();
    await page.renderApp();
});

afterEach(async () => {
    await page.unmount();
    stopWatch();
    workspace.close();
    setAuxWindowId(undefined);
    removeDesktop();
    useArtifactSelection.setState({ versions: {} });
    usePromptFront.setState({ request: null });
    localStorage.clear();
});

function inFront(): string | null {
    return useDocument.getState().activeViewId;
}

describe('a view another window hands to this one', () => {
    test('comes up from under the card of a routine', async () => {
        await act(async () => showRoutine({ projectId: FAKE_PROJECT.projectId, routineId: 'morning' }));
        await act(async () => hand('board', ATLAS_KEY));
        await until(() => inFront() === 'board');

        expect(useRoutinesPanel.getState().card).toBeNull();
    });

    test('shows the chat itself, not the sub-agent that was open in it', async () => {
        useSubagentView.getState().show(endpointKey(ENDPOINT, 'review'), [{ toolUseId: 'tool-1', title: 'Tests' } as never]);
        await act(async () => hand('review', ATLAS_KEY));
        await until(() => inFront() === 'review');

        expect(JSON.stringify(useSubagentView.getState())).not.toContain('tool-1');
    });

    test('comes with its project, when that is a tab in the back', async () => {
        await act(async () => hand('board', BEACON_KEY));
        await until(() => useProject.getState().current?.projectId === BEACON.projectId && inFront() === 'board');
    });

    test('never shows in the project before it, when another window has the project or the switch is canceled', async () => {
        isFree = false;
        await act(async () => hand('board', BEACON_KEY));
        expect(inFront()).toBe('main');

        isFree = true;
        const { promise, resolve } = Promise.withResolvers<boolean>();
        installDesktop({ claimWindow: () => promise });
        await act(async () => {
            hand('board', BEACON_KEY);
            await Promise.resolve();
            projectSwitch.cancel();
            resolve(true);
        });
        await until(() => !projectSwitch.busy);

        expect(useProject.getState().current?.projectId).toBe(FAKE_PROJECT.projectId);
        expect(inFront()).toBe('main');
    });

    test('brings the auxiliary window it stands in to the front, and never comes up here first', async () => {
        const { promise, resolve } = Promise.withResolvers<string[]>();
        auxWindows = () => promise;
        writeAuxViews(auxWindowKey(BEACON_KEY, 'w1'), ['board']);
        const seen: (string | null)[] = [];
        const stop = useDocument.subscribe(({ activeViewId }) => void seen.push(activeViewId));
        await act(async () => hand('board', BEACON_KEY));
        await until(() => useProject.getState().current?.projectId === BEACON.projectId);
        await act(async () => resolve(['w1']));
        await until(() => handed.length > 0);
        stop();

        expect(handed[0]![0]).toBe(auxWindowKey(BEACON_KEY, 'w1'));
        expect(seen).not.toContain('board');
    });

    test('is the view with that very id, also one that reads like a link', async () => {
        await act(async () => useDocument.setState(({ views }) => ({ views: [...views, emptyCanvas('link:board', 'By hand')] })));
        await act(async () => hand('link:board', ATLAS_KEY));

        expect(inFront()).toBe('link:board');
    });

    test.each([
        ['another window handed it', () => hand(waitKey({ viewId: 'landing', nodeId: 'draft', since: 1 }), BEACON_KEY)],
        ['a person goes to it here', () => revealNode('draft')]
    ])('sends the chat of a design along to the auxiliary window it stands in, when %s', async (_name, go) => {
        const later = { id: 'newest', name: 'Newest', node: {} };
        const design: ProjectView = { kind: 'design', id: 'landing', name: 'Landing', path: 'landing', node: {}, chats: [{ ...later, id: 'draft' }, later] };
        auxWindows = async () => ['w1'];
        writeAuxViews(auxWindowKey(BEACON_KEY, 'w1'), ['landing']);
        machine.answer('project.open', () => ({
            summary: BEACON,
            document: { version: 3 as const, rev: 1, name: BEACON.name, color: BEACON.color, views: [...VIEWS, design] },
            local: { activeViewId: 'main', views: {} }
        }));
        await act(async () => void (await openProject(ENDPOINT, BEACON.projectId)));
        await until(() => isElsewhere('landing'));
        await act(async () => go());
        await until(() => posted.some(({ message }) => message.type === 'show'));

        expect(posted.find(({ message }) => message.type === 'show')).toEqual({
            to: auxWindowKey(BEACON_KEY, 'w1'),
            message: { type: 'show', viewId: 'landing', nodeId: 'draft' }
        });
    });

    test('is a canvas with the card of the waiting agent in front', async () => {
        await act(async () => hand(waitKey({ viewId: 'board', nodeId: 'reviewer', since: 1 }), ATLAS_KEY));
        await until(() => inFront() === 'board');

        expect(usePromptFront.getState().request?.nodeId).toBe('reviewer');
    });

    test('waits for a view that lands a moment later', async () => {
        await act(async () => hand('soon', ATLAS_KEY));
        expect(inFront()).toBe('main');
        await act(async () => useDocument.setState(({ views }) => ({ views: [...views, emptyCanvas('soon', 'Soon')] })));
        await until(() => inFront() === 'soon');
    });

    test('gives way to what a person picks while it is on its way', async () => {
        const { promise, resolve } = Promise.withResolvers<never>();
        machine.answer('artifact.get', () => promise);
        await act(async () => hand('artifact:art-report', ATLAS_KEY));
        await act(async () => showView('board'));
        await act(async () => resolve(REPORT as never));
        expect(useFiles.getState().tabs).toEqual([]);

        await act(async () => hand('late', ATLAS_KEY));
        await act(async () => showView('board'));
        await act(async () => useDocument.setState(({ views }) => ({ views: [...views, emptyCanvas('late', 'Late')] })));
        expect(inFront()).toBe('board');
    });

    test('gives way to a routine a person opens while it is on its way', async () => {
        const { promise, resolve } = Promise.withResolvers<never>();
        machine.answer('artifact.get', () => promise);
        await act(async () => hand('artifact:art-report', ATLAS_KEY));
        await act(async () => showRoutine({ projectId: FAKE_PROJECT.projectId, routineId: 'morning' }));
        await act(async () => resolve(REPORT as never));

        expect(useRoutinesPanel.getState().card?.routineId).toBe('morning');
        expect(useFiles.getState().tabs).toEqual([]);
    });

    test('is an artifact of Output at its newest version, under the title its machine has', async () => {
        selectArtifactVersion('art-report', 'version-1');
        await act(async () => hand('artifact:art-report', ATLAS_KEY));
        await until(() => useFiles.getState().tabs.length > 0);

        expect(useFiles.getState().tabs).toMatchObject([{ kind: 'artifact', artifactId: 'art-report', title: 'Weekly report' }]);
        expect(useArtifactSelection.getState().versions).toEqual({});
    });

    test('opens as well in a window the shell made for it, since the one that had the project had closed', async () => {
        await act(async () => {
            await bootWindow(null, openProject, true, { kind: 'project', endpointId: ENDPOINT, projectId: BEACON.projectId, viewId: 'artifact:art-report' });
        });
        await until(() => useFiles.getState().tabs.length > 0);

        expect(useFiles.getState().tabs).toMatchObject([{ artifactId: 'art-report', title: 'Weekly report' }]);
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

    test.each([
        ['a file at its line', { target: { type: 'File', path: '/work/beacon/src/app.ts', line: 12 } }, { path: '/work/beacon/src/app.ts' }],
        [
            'a diff',
            { target: { type: 'Diff', path: '/work/beacon/src/app.ts' }, cwd: '/work/beacon', staged: true },
            { path: '/work/beacon/src/app.ts', view: { scope: 'worktree', staged: true } }
        ],
        ['a commit', { target: { type: 'Commit', sha: 'abc1234' }, cwd: '/work/beacon' }, { path: '/work/beacon', view: { commit: 'abc1234' } }]
    ] as const)('a link on Home to %s opens there, and nothing opens here', async (_name, link, tab) => {
        isFree = false;
        await act(async () => openHomeLink(ENDPOINT, { state: 'chip', label: 'x'.repeat(20_000), ...link }, BEACON.projectId));
        expect(handed).toEqual([[BEACON_KEY, expect.any(String)]]);
        expect(useFiles.getState().tabs).toEqual([]);

        // The other window, which has the project as a tab in the back.
        isFree = true;
        const key = handed[0]![1] as string;
        expect(key.length).toBeLessThan(1_000);
        await act(async () => hand(key, BEACON_KEY));
        await until(() => useFiles.getState().tabs.length > 0);

        expect(useProject.getState().current?.projectId).toBe(BEACON.projectId);
        expect(useFiles.getState().tabs).toMatchObject([tab]);
        expect(useFiles.getState().revealLine?.line).toBe('line' in link.target ? link.target.line : undefined);
    });

    test('a link that cannot be read opens nothing', async () => {
        await act(async () => hand('link:{"state":"chip"', ATLAS_KEY));
        await act(async () => hand('link:{"state":"chip","target":{"type":"Folder"}}', ATLAS_KEY));

        expect(useFiles.getState().tabs).toEqual([]);
        expect(inFront()).toBe('main');
    });

    test('never takes an auxiliary window out of its project', async () => {
        setAuxWindowId('w1');
        await act(async () => openSidebarTarget(target));

        expect(handed).toEqual([[key, 'board']]);
        expect(useProject.getState().current?.projectId).toBe(FAKE_PROJECT.projectId);
    });
});
