import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { projectSidebarViews, type ProjectView } from '@ruimte/contracts';
import { act } from 'react';
import { sidebarMachineSnapshot, useSidebarProjects } from '@/project/sidebar-projects';
import { useProject } from '@/state/project';
import { useSettings } from '@/state/settings';
import { useUi } from '@/state/ui';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { canvasOf, emptyCanvas, projectSummary, terminalNode } from '../../testing/project-fixtures';

const BOREALIS = projectSummary('project-borealis', 'Borealis', '/work/borealis');
const MAIN = emptyCanvas();
const LAUNCH: ProjectView = canvasOf('launch', [terminalNode('build')], { icon: { kind: 'lucide', value: 'rocket' } });
const PLAIN: ProjectView = canvasOf('plain', [terminalNode('logs')]);

const previousScope = useSettings.getState().sidebarScope;

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;

function row(viewId: string): HTMLElement | null {
    return page.host.querySelector<HTMLElement>(`[data-sidebar-row$="view:${viewId}"]`);
}

/* The marks a row draws while neither the pointer nor the keyboard is on it. */
function marksAtRest(viewId: string): SVGElement[] {
    return [...row(viewId)!.querySelectorAll<SVGElement>('svg')].filter((mark) => !mark.classList.contains('hidden'));
}

beforeEach(async () => {
    useSidebarProjects.setState({ order: [], collapsed: [], separators: [], renamingSeparatorId: null, newViewFor: null });
    useSettings.setState({ sidebarScope: 'all-open' });
    machine = new FakeMachine();
    workspace = await openFakeWorkspace(machine, { views: [MAIN] }, { activeViewId: MAIN.id, views: {} });
    machine.answer('project.sidebar', () => ({ projects: [{ summary: BOREALIS, views: projectSidebarViews([LAUNCH, PLAIN], []) }] }));
    machine.emit('project.summary', { summary: BOREALIS } as never);
    page = mount();
    await page.renderApp();
    await until(() => row('launch') !== null && row('plain') !== null);
});

afterEach(async () => {
    await page.unmount();
    useSettings.setState({ sidebarScope: previousScope });
    workspace.close();
});

describe('a sidebar that closes and opens again', () => {
    test('stays linked to every machine meanwhile, and has its rows at once', async () => {
        const asked = () => machine.sent.filter((request) => request.type === 'project.sidebar').length;
        const before = asked();

        await act(async () => useUi.setState({ sidebarOpen: false }));
        await until(() => row('launch') === null);
        expect(sidebarMachineSnapshot(useProject.getState().currentEndpointId!)?.state).toBe('ready');
        await act(async () => useUi.setState({ sidebarOpen: true }));
        expect(row('launch')).not.toBeNull();
        expect(asked()).toBe(before);
    });
});

describe('a canvas with nodes in a project that is not on screen', () => {
    test('keeps its own icon at rest, picked or of its kind, as in the open project', () => {
        expect(marksAtRest('launch').map((mark) => mark.classList.contains('lucide-rocket'))).toEqual([true]);
        expect(marksAtRest('plain').map((mark) => mark.classList.contains('lucide-frame'))).toEqual([true]);
    });

    test('unfolds from its icon and still wears it', async () => {
        expect(row('launch')!.getAttribute('aria-expanded')).toBe('false');
        await clickOn(row('launch')!.querySelector<HTMLElement>('span')!);
        await until(() => row('launch')!.getAttribute('aria-expanded') === 'true');
        expect(marksAtRest('launch').map((mark) => mark.classList.contains('lucide-rocket'))).toEqual([true]);
    });
});
