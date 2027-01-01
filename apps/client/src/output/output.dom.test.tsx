import { afterEach, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';
import { useProvidersStore } from '@adecore/agents-react/state';
import {
    injectVisualBootstrap,
    REQUEST_SCHEMAS,
    visualProxyReadyMessage,
    type ArtifactFile,
    type ArtifactGetResult,
    type ArtifactSummary,
    type ArtifactVersion,
    type RequestType
} from '@ruimte/contracts';
import { act } from 'react';
import { visibleRect } from '@/canvas-model/math';
import { useChatChooser } from '@/chat-offer/chat-chooser';
import { liveCanvas } from '@/state/canvas';
import { currentEndpointId } from '@/state/current-endpoint';
import { artifactTabKey, useFiles } from '@/state/files';
import { useProject } from '@/state/project';
import { useServers, type ServerInfo } from '@/state/server';
import { useUi } from '@/state/ui';
import { TransportError } from '@/transport-api/transport';
import { enterWorkspace } from '@/workspace/connections';
import { openContextMenu } from '../../testing/canvas-page';
import { clickOn, closeMenus, filterBy, mount, openFilters, openSubmenu, until, type Mounted } from '../../testing/dom';
import { button, buttonWithText, dialog, menuItemNamed, menuLabels, treeRow } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { emptyCanvas } from '../../testing/project-fixtures';

const MAIN = emptyCanvas();
// The panel groups by the day it is now, so the clock stands still on a known one.
const NOW = new Date(2026, 9, 25, 12, 0).getTime();
const DAY = 24 * 60 * 60 * 1000;
const REPORTS: Record<string, string> = {
    'v-new': '# Dependency report\n\n9 behind\n',
    'v-old': '# Dependency report\n\n8 behind\n'
};

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;

function version(versionId: string, number: number, createdAt: number, patch: Partial<ArtifactVersion> = {}): ArtifactVersion {
    return {
        versionId,
        number,
        createdAt,
        files: [{ name: 'dependency-report.md', mime: 'text/markdown', size: REPORTS[versionId]?.length ?? 10, sha256: versionId }],
        bytes: REPORTS[versionId]?.length ?? 10,
        provenance: { maker: 'agent', machineId: 'mac', chatId: 'chat-gone' },
        copiedTo: [],
        ...patch
    };
}

function summary(artifactId: string, title: string, patch: Partial<ArtifactSummary> = {}): ArtifactSummary {
    const latest = patch.latest ?? version(`${artifactId}-v1`, 1, NOW);
    return {
        artifactId,
        projectId: 'project-atlas',
        projectName: 'Atlas',
        title,
        kind: 'report',
        createdAt: latest.createdAt,
        latest,
        versionCount: 1,
        totalBytes: latest.bytes,
        ...patch
    };
}

const DEPENDENCIES: ArtifactGetResult = {
    artifact: { artifactId: 'deps', projectId: 'project-atlas', projectName: 'Atlas', title: 'Dependency report', kind: 'report', createdAt: NOW - 7 * DAY },
    versions: [version('v-new', 2, NOW), version('v-old', 1, NOW - 7 * DAY)],
    chatPresent: false
};

const LIST: ArtifactSummary[] = [
    summary('deps', 'Dependency report', { latest: DEPENDENCIES.versions[0]!, versionCount: 2 }),
    summary('shots', 'Nightly screenshots', { kind: 'image', latest: version('shots-v1', 1, NOW - 3 * DAY) }),
    summary('beacon', 'Beacon build', { projectId: 'project-beacon', projectName: 'Beacon', kind: 'build', latest: version('beacon-v1', 1, NOW - 20 * DAY) })
];

function text(): string {
    return page.host.textContent ?? '';
}

function infoRow(label: string): string | undefined {
    const term = ([...document.querySelectorAll('dt')] as HTMLElement[]).find((entry) => entry.textContent === label);
    return term?.nextElementSibling?.textContent ?? undefined;
}

function compareRange(): string | null {
    return page.host.querySelector('[role="group"][aria-label^="From v"]')?.getAttribute('aria-label') ?? null;
}

async function openOrigin(): Promise<void> {
    await clickOn(button('Origin'));
    await until(() => infoRow('Made by') !== undefined);
}

async function openVersions(): Promise<void> {
    await clickOn(button('Versions'));
    await until(() => document.querySelectorAll('[role="menu"] [role="menuitemradio"]').length > 0);
}

function radioRows(): string[] {
    return [...document.querySelectorAll('[role="menu"] [role="menuitemradio"]')].map((row) => row.textContent ?? '');
}

async function pickVersion(start: string): Promise<void> {
    await openVersions();
    await clickOn(([...document.querySelectorAll('[role="menuitemradio"]')] as HTMLElement[]).find((row) => row.textContent?.startsWith(start)) ?? null);
}

async function openMore(): Promise<void> {
    await clickOn(button('More'));
    await until(() => document.querySelector('[role="menu"]') !== null);
}

async function rightClick(target: Element | null | undefined): Promise<void> {
    expect(target ?? null).not.toBeNull();
    await openContextMenu(target!, { x: 10, y: 10 });
}

function panelRow(title: string): HTMLElement | undefined {
    return ([...page.host.querySelectorAll('section button')] as HTMLElement[]).find((button) => button.textContent?.startsWith(title));
}

async function confirmDialog(label: string): Promise<void> {
    await until(() => dialog() !== null);
    await clickOn(buttonWithText(label, dialog()!));
}

async function clickWith(element: Element | undefined, modifiers: Pick<MouseEventInit, 'metaKey' | 'shiftKey'>): Promise<void> {
    expect(element).toBeDefined();
    await act(async () => {
        element!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...modifiers }));
    });
}

async function openPanel(): Promise<void> {
    await act(async () => useUi.getState().setPanel({ open: true, kind: 'output' }));
}

beforeEach(async () => {
    setSystemTime(NOW);
    localStorage.clear();
    machine = new FakeMachine();
    machine.answer('artifact.list', () => ({ artifacts: LIST }));
    machine.answer('artifact.get', ({ artifactId }) => {
        if (artifactId !== 'deps') {
            throw new TransportError('not-found', 'No such artifact');
        }
        return DEPENDENCIES;
    });
    machine.answer('bytes.read', ({ resource, offset }) => {
        const body = resource.kind === 'artifact' ? (REPORTS[resource.versionId] ?? '') : '';
        return { mime: 'text/markdown', size: body.length, version: 'v', offset, data: btoa(body.slice(offset)) };
    });
    workspace = await openFakeWorkspace(machine, { views: [MAIN] }, { activeViewId: MAIN.id, views: {} });
    page = mount();
    await page.renderApp();
});

afterEach(async () => {
    await act(async () => useUi.getState().setPanel({ open: false, kind: 'files' }));
    await page.unmount();
    workspace.close();
    useFiles.setState({ tabs: [] });
    setSystemTime();
});

describe('adding an artifact to a chat', () => {
    const answering = (outputReferences: boolean) =>
        act(async () => useServers.setState({ byEndpoint: { [currentEndpointId()]: { outputReferences } as ServerInfo } }));

    afterEach(() => {
        useChatChooser.getState().close();
        useServers.setState({ byEndpoint: {} });
    });

    test('offers its latest version by id, and not on a machine that would drop it', async () => {
        await openPanel();
        await until(() => panelRow('Dependency report') !== undefined);
        await rightClick(panelRow('Dependency report'));
        expect(menuItemNamed('Add to chat') ?? null).toBeNull();
        await closeMenus();

        await answering(true);
        await rightClick(panelRow('Dependency report'));
        await clickOn(menuItemNamed('Add to chat')!);
        expect(useChatChooser.getState().request?.offer).toMatchObject({
            block: '#Dependency report',
            reference: { id: 'artifact:deps:v-new', name: 'Dependency report' }
        });
    });
});

describe('the Output panel', () => {
    test('lists this project by date, and All projects adds the others', async () => {
        await openPanel();
        await until(() => text().includes('Dependency report'));
        expect(machine.requests('artifact.watch')).toHaveLength(1);
        expect(text()).toContain('Today');
        expect(text()).toContain('This week');
        expect(text()).toContain('Nightly screenshots');
        expect(text()).not.toContain('Beacon build');
        expect(text()).toContain('2 shown');

        expect(buttonWithText('Reset')).toBeNull();
        await openFilters();
        await openSubmenu('Project');
        expect([...document.querySelectorAll('[role="menuitemradio"]')].map((item) => item.textContent?.trim())).toEqual(['This project', 'All projects']);
        await closeMenus();
        await filterBy('Project', 'All projects');
        await until(() => text().includes('Beacon build'));
        expect(text()).toContain('All projects');
        expect(text()).toContain('Earlier');
        expect(text()).toContain('3 shown');
        await clickOn(buttonWithText('Reset'));
        await until(() => !text().includes('Beacon build'));
        expect(buttonWithText('Reset')).toBeNull();
    });

    test('a switch to another project shows the output of that project, with nothing selected', async () => {
        await openPanel();
        await until(() => text().includes('Dependency report'));
        await clickWith(panelRow('Dependency report'), { metaKey: true });
        await until(() => text().includes('1 selected'));

        const { current } = useProject.getState();
        machine.answer('project.open', () => ({
            summary: { ...current!, projectId: 'project-beacon', name: 'Beacon' },
            document: { version: 3 as const, rev: 1, name: 'Beacon', color: '#000', views: [MAIN] },
            local: { activeViewId: MAIN.id, views: {}, panels: { panel: { open: true, kind: 'files' as const }, outputPanel: true } }
        }));
        await act(async () => enterWorkspace('fake-machine', { projectId: 'project-beacon' }));
        await until(() => useProject.getState().current?.projectId === 'project-beacon' && text().includes('Beacon build'));

        expect(text()).not.toContain('Dependency report');
        expect(text()).toContain('1 shown');
        expect(buttonWithText('Reset')).toBeNull();
    });

    test('a row is one artifact and asks nothing more of the machine', async () => {
        await openPanel();
        await until(() => text().includes('Dependency report'));
        expect(text()).toContain('2 versions');
        // A chat can be removed, so a row names neither it nor who saved.
        expect(text()).not.toContain('2 versions,');
        expect(machine.requests('artifact.get')).toHaveLength(0);
    });

    test('a right click on a row offers what the view does with its latest version', async () => {
        await openPanel();
        await until(() => text().includes('Dependency report'));
        await rightClick(panelRow('Dependency report'));
        expect(menuLabels()).toEqual(['Open', 'Copy to project…', 'Pin to canvas', 'Add to sidebar', 'Download', 'Remove…']);

        await clickOn(menuItemNamed('Remove…'));
        await until(() => (document.querySelector('[role="dialog"]')?.textContent ?? '').includes('Remove Dependency report?'));
        expect(document.querySelector('[role="dialog"]')!.textContent).toContain('2 versions');
        machine.answer('artifact.remove', () => ({ removed: 2, freedBytes: 50 }));
        await confirmDialog('Remove');
        await until(() => machine.requests('artifact.remove').length === 1);
        expect(machine.requests('artifact.remove')[0]).toEqual({ artifactId: 'deps' });
        await until(() => text().includes('50 B freed'));
    });

    test('Cmd-click and Shift-click select rows, and Remove takes them all in one request', async () => {
        machine.answer('artifact.removeMany', () => ({ artifacts: 2, removed: 3, freedBytes: 70 }));
        await openPanel();
        await until(() => text().includes('Dependency report'));

        await clickWith(panelRow('Dependency report'), { metaKey: true });
        await until(() => text().includes('1 selected'));
        expect(useFiles.getState().tabs.some((tab) => tab.key === artifactTabKey('deps'))).toBe(false);

        await clickWith(panelRow('Nightly screenshots'), { shiftKey: true });
        await until(() => text().includes('2 selected'));

        await clickOn(buttonWithText('Remove…'));
        await until(() => (document.querySelector('[role="dialog"]')?.textContent ?? '').includes('Remove 2 items?'));
        expect(document.querySelector('[role="dialog"]')!.textContent).toContain('3 versions');
        await confirmDialog('Remove');
        await until(() => machine.requests('artifact.removeMany').length === 1);
        expect(machine.requests('artifact.removeMany')[0]).toEqual({ artifactIds: ['deps', 'shots'] });
        expect(machine.requests('artifact.remove')).toHaveLength(0);
        await until(() => text().includes('70 B freed'));
        expect(text()).toContain('shown');
    });

    test('Select turns a click into a pick, and Select all takes only what the filters show', async () => {
        await openPanel();
        await until(() => text().includes('Dependency report'));
        await clickOn(button('Select'));
        await clickOn(panelRow('Nightly screenshots') ?? null);
        await until(() => text().includes('1 selected'));
        expect(useFiles.getState().tabs.some((tab) => tab.key === artifactTabKey('shots'))).toBe(false);

        await clickOn(buttonWithText('Select all'));
        await until(() => text().includes('2 selected'));
        expect(text()).not.toContain('Beacon build');

        await clickOn(button('Select'));
        await until(() => text().includes('shown'));
        expect(text()).not.toContain('selected');
    });

    test('a machine that cannot remove several at once offers no selecting', async () => {
        const all = Object.keys(REQUEST_SCHEMAS) as RequestType[];
        await act(async () => machine.answersOnly(all.filter((type) => type !== 'artifact.removeMany')));
        await openPanel();
        await until(() => text().includes('Dependency report'));
        expect(button('Select')).toBeNull();
        await clickWith(panelRow('Dependency report'), { metaKey: true });
        await until(() => useFiles.getState().tabs.some((tab) => tab.key === artifactTabKey('deps')));
    });

    test('a project with nothing saved says so, also while another project has output', async () => {
        machine.answer('artifact.list', () => ({ artifacts: [summary('elsewhere', 'Elsewhere', { projectId: 'project-other', projectName: 'Other' })] }));
        await openPanel();
        await until(() => text().includes('Nothing saved yet'));
        expect(text()).not.toContain('Nothing matches these filters.');
    });

    test('a machine that does not keep Output asks for an update and is never asked', async () => {
        const all = Object.keys(REQUEST_SCHEMAS) as RequestType[];
        await act(async () => machine.answersOnly(all.filter((type) => !type.startsWith('artifact.'))));
        await openPanel();
        await until(() => text().includes('Update this machine to use Output.'));
        expect(machine.requests('artifact.list')).toHaveLength(0);
        expect(machine.requests('artifact.watch')).toHaveLength(0);
    });
});

describe('the artifact view', () => {
    async function openDependencies(): Promise<void> {
        await openPanel();
        await until(() => text().includes('Dependency report'));
        await clickOn(panelRow('Dependency report') ?? null);
        await until(() => button('Versions') !== null && text().includes('9 behind'));
    }

    test('shows the latest version across the bar, and its record behind Origin with a chat that is gone', async () => {
        await openDependencies();
        expect(button('Versions')!.textContent).toStartWith('v2, ');
        expect(button('Versions')!.textContent).toContain('Latest');
        expect(infoRow('Made by')).toBeUndefined();
        await openOrigin();
        // A version saved before the machine noted the CLI and the model says only that an agent made it.
        expect(infoRow('Made by')).toBe('Agent');
        expect(document.body.textContent).toContain('Chat removed');
        expect(document.body.textContent).toContain('Agents cannot change it.');
        expect(machine.requests('bytes.read')[0]!.resource).toEqual({ kind: 'artifact', artifactId: 'deps', versionId: 'v-new', file: 0 });
    });

    test('a read the machine could not answer says why, and leaves what is on screen standing', async () => {
        const changed = () => act(async () => machine.emit('artifact.changed', { artifactId: 'deps', projectId: 'project-atlas' }));
        const fail = (): never => {
            throw new TransportError('internal', 'The register could not be read');
        };

        machine.answer('artifact.get', fail);
        await openPanel();
        await until(() => text().includes('Dependency report'));
        await clickOn(panelRow('Dependency report') ?? null);
        await until(() => text().includes('The register could not be read'));
        expect(text()).not.toContain('No longer in Output.');

        machine.answer('artifact.get', () => DEPENDENCIES);
        await changed();
        await until(() => text().includes('9 behind'));

        const asked = machine.requests('artifact.get').length;
        machine.answer('artifact.get', fail);
        await changed();
        await until(() => machine.requests('artifact.get').length > asked);
        expect(text()).toContain('9 behind');
        expect(text()).not.toContain('The register could not be read');
    });

    test('names the model an agent ran as the machine names it, beside the mark of its CLI', async () => {
        const latest = version('v-new', 2, NOW, {
            provenance: { maker: 'agent', machineId: 'mac', chatId: 'chat-gone', agent: 'claude', model: 'claude-opus-5-5' }
        });
        machine.answer('artifact.get', () => ({ ...DEPENDENCIES, versions: [latest, DEPENDENCIES.versions[1]!] }));
        act(() =>
            useProvidersStore
                .getState()
                .setProviders(useProject.getState().currentEndpointId ?? '', [
                    { kind: 'claude', name: 'Claude Code', models: [{ slug: 'claude-opus-5-5', name: 'Claude Opus 5.5' }] } as never
                ])
        );
        await openDependencies();
        await openOrigin();
        expect(infoRow('Made by')).toBe('Claude Opus 5.5');
        expect(document.querySelector('dd svg')).not.toBeNull();
    });

    test('Compare sets the version before it beside the latest, and Compare with picks another', async () => {
        REPORTS['v-first'] = '# Dependency report\n\n7 behind\n';
        const three = [version('v-new', 3, NOW), version('v-old', 2, NOW - 7 * DAY), version('v-first', 1, NOW - 14 * DAY)];
        machine.answer('artifact.get', () => ({ ...DEPENDENCIES, versions: three }));
        await openDependencies();
        await clickOn(button('Compare'));
        await until(() => button('Compare with')?.textContent === 'Compare with v2');
        await until(() => compareRange() === 'From v2 to v3');
        expect(text()).toContain('+1');
        expect(text()).toContain('-1');

        await clickOn(button('Compare with'));
        await until(() => radioRows().length === 2);
        expect(radioRows().map((row) => row.slice(0, 3))).toEqual(['v2,', 'v1,']);
        await clickOn(([...document.querySelectorAll('[role="menuitemradio"]')] as HTMLElement[]).find((row) => row.textContent?.startsWith('v1, ')) ?? null);
        await until(() => button('Compare with')?.textContent === 'Compare with v1');
        await until(() => compareRange() === 'From v1 to v3');
        delete REPORTS['v-first'];
    });

    test('Compare reads from the older version to the newer, also when the one on screen is the older', async () => {
        REPORTS['v-more'] = '# Dependency report\n\n9 behind\n2 major\n';
        machine.answer('artifact.get', () => ({ ...DEPENDENCIES, versions: [version('v-more', 3, NOW), version('v-new', 2, NOW - DAY)] }));
        await openDependencies();
        await pickVersion('v2, ');
        await clickOn(button('Compare'));
        await until(() => button('Compare with')?.textContent === 'Compare with v3');
        await until(() => compareRange() === 'From v2 to v3');
        const range = document.querySelector('[role="group"][aria-label="From v2 to v3"]')!;
        expect(range.textContent).toBe('v2v3');
        expect(range.querySelector('svg')).not.toBeNull();
        expect(text()).toContain('+1');
        expect(text()).toContain('-0');
        delete REPORTS['v-more'];
    });

    test('Pin to canvas stays on the version picked, in view of that canvas', async () => {
        // The canvas was left looking away from where it opens, which it comes back to once the pin opens it.
        await until(() => liveCanvas('main') !== null);
        await act(async () => liveCanvas('main')!.setCamera({ x: -2000, y: -1000, zoom: 1 }));
        await openDependencies();
        await pickVersion('v1, ');
        await until(() => text().includes('8 behind'));
        await openMore();
        await openSubmenu('Pin to canvas');
        await clickOn(menuItemNamed('Main'));
        await until(() => liveCanvas('main') !== null);
        await until(() => Object.values(liveCanvas('main')!.nodes).some((node) => node.kind === 'artifact'));
        const node = Object.values(liveCanvas('main')!.nodes).find((candidate) => candidate.kind === 'artifact')!;
        expect(node.artifact).toEqual({ id: 'deps', version: 'v-old' });
        const seen = visibleRect({ x: -2000, y: -1000, zoom: 1 }, { w: 1280, h: 800 });
        expect(node.x).toBeGreaterThanOrEqual(seen.x);
        expect(node.y).toBeGreaterThanOrEqual(seen.y);
        expect(node.x + node.w).toBeLessThanOrEqual(seen.x + seen.w);
        expect(node.y + node.h).toBeLessThanOrEqual(seen.y + seen.h);
    });

    test('Remove takes the artifact whole and closes its view', async () => {
        machine.answer('artifact.remove', () => ({ removed: 2, freedBytes: 50 }));
        await openDependencies();
        expect(useFiles.getState().tabs.some((tab) => tab.key === artifactTabKey('deps'))).toBe(true);
        await openMore();
        await clickOn(menuItemNamed('Remove…'));
        await confirmDialog('Remove');
        await until(() => machine.requests('artifact.remove').length === 1);
        expect(machine.requests('artifact.remove')[0]).toEqual({ artifactId: 'deps' });
        await until(() => !useFiles.getState().tabs.some((tab) => tab.key === artifactTabKey('deps')));
    });

    test('a version in the versions menu removes only that version', async () => {
        machine.answer('artifact.remove', () => ({ removed: 1, freedBytes: 10 }));
        await openDependencies();
        await openVersions();
        const row = ([...document.querySelectorAll('[role="menu"] [role="group"]')] as HTMLElement[]).find((group) =>
            group.getAttribute('aria-label')?.startsWith('v1, ')
        )!;
        await clickOn(row.querySelectorAll('[role="menuitem"]')[0] ?? null);
        await until(() => (document.querySelector('[role="dialog"]')?.textContent ?? '').includes('Remove version 1?'));
        await confirmDialog('Remove');
        await until(() => machine.requests('artifact.remove').length === 1);
        expect(machine.requests('artifact.remove')[0]).toEqual({ artifactId: 'deps', versionIds: ['v-old'] });
        expect(useFiles.getState().tabs.some((tab) => tab.key === artifactTabKey('deps'))).toBe(true);
    });

    test('a machine that cannot remove offers no Remove', async () => {
        const all = Object.keys(REQUEST_SCHEMAS) as RequestType[];
        await act(async () => machine.answersOnly(all.filter((type) => type !== 'artifact.remove')));
        await openDependencies();
        await openMore();
        expect(menuLabels()).toEqual(['Copy to project…', 'Pin to canvas', 'Add to sidebar', 'Download']);
    });

    test('a right click in the text offers Copy and Select all over what the artifact can be asked', async () => {
        await openDependencies();
        const words = [...page.host.querySelectorAll<HTMLElement>('*')].findLast((element) => element.textContent?.includes('9 behind'));
        await rightClick(words);
        // The first two end in the platform's shortcut.
        expect(menuLabels()[0]).toStartWith('Copy');
        expect(menuLabels()[1]).toStartWith('Select all');
        expect(menuLabels().slice(2)).toEqual(['Copy to project…', 'Pin to canvas', 'Add to sidebar', 'Download', 'Remove…']);
    });

    test('Copy to project shows the folders of the project in a tree of its own height', async () => {
        machine.answer('fs.list', ({ path }) => ({
            path,
            entries:
                path === '/work/atlas'
                    ? [{ name: 'docs', path: '/work/atlas/docs', kind: 'directory' as const, size: null, mtime: 0, hidden: false, ignored: false }]
                    : [],
            truncated: false
        }));
        await openDependencies();
        await openMore();
        await clickOn(menuItemNamed('Copy to project…'));
        await until(() => document.querySelector('[role="dialog"] .adecore-file-tree') !== null);
        const tree = document.querySelector<HTMLElement>('[role="dialog"] .adecore-file-tree')!;
        // A tree only draws the rows its own height holds; under a parent that only caps it, it had none.
        expect(tree.className).toContain('h-56');
        await until(() => treeRow('atlas/', tree) !== null);
        expect(machine.requests('fs.list')[0]).toEqual({ path: '/work/atlas', depth: 1, hidden: true });
    });

    test('Copy to project refuses a name that is taken, beside the name', async () => {
        machine.answer('artifact.copyToProject', () => {
            throw new TransportError('exists', 'The project already has a file with that name. Choose another name.');
        });
        await openDependencies();
        await openMore();
        await clickOn(menuItemNamed('Copy to project…'));
        await until(() => document.querySelector('[role="dialog"]') !== null);
        const dialog = document.querySelector('[role="dialog"]')!;
        await act(async () => {
            dialog.querySelector('form')!.requestSubmit();
        });
        await until(() => (dialog.textContent ?? '').includes('dependency-report.md already exists.'));
        expect(machine.requests('artifact.copyToProject')[0]).toEqual({
            artifactId: 'deps',
            versionId: 'v-new',
            projectId: 'project-atlas',
            path: 'dependency-report.md'
        });
    });
});

describe('a version drawn by what its files are', () => {
    async function openWith(kind: string, files: ArtifactFile[], bodies: Record<number, string>): Promise<void> {
        machine.answer('artifact.get', () => ({
            ...DEPENDENCIES,
            artifact: { ...DEPENDENCIES.artifact, kind },
            versions: [version('v-new', 2, NOW, { files })]
        }));
        machine.answer('bytes.read', ({ resource, offset }) => {
            const body = resource.kind === 'artifact' ? (bodies[resource.file] ?? '') : '';
            return { mime: 'text/plain', size: body.length, version: 'v', offset, data: btoa(body.slice(offset)) };
        });
        await openPanel();
        await until(() => text().includes('Dependency report'));
        await clickOn(panelRow('Dependency report') ?? null);
        await until(() => button('Versions') !== null);
    }

    describe('an HTML file in its frame', () => {
        let width: PropertyDescriptor;

        // happy-dom lays nothing out and loads no sandbox host page, so the frame gets a width and a stand-in window.
        beforeEach(() => {
            width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth')!;
            Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 800 });
            frameSettings().disableIframePageLoading = true;
        });

        afterEach(() => {
            frameSettings().disableIframePageLoading = false;
            Object.defineProperty(HTMLElement.prototype, 'clientWidth', width);
        });

        function frameSettings(): { disableIframePageLoading: boolean } {
            return (window as unknown as { happyDOM: { settings: { disableIframePageLoading: boolean } } }).happyDOM.settings;
        }

        test('of a report draws in the sandboxed frame of an agent page, not as a file without a preview', async () => {
            const html = '<h1>Rapport</h1>';
            await openWith('report', [{ name: 'rapport.html', mime: 'text/html', size: html.length, sha256: 'h' }], { 0: html });
            await until(() => page.host.querySelector('iframe[title="Dependency report"]') !== null);
            expect(page.host.querySelector('iframe[title="Dependency report"]')!.getAttribute('sandbox')).toBe('allow-scripts allow-forms');
            expect(text()).not.toContain('No preview');
        });

        test('whose read failed says why, and reading it again shows the page', async () => {
            const html = '<h1>Rapport</h1>';
            let reads = 0;
            machine.answer('artifact.get', () => ({
                ...DEPENDENCIES,
                artifact: { ...DEPENDENCIES.artifact, kind: 'report' },
                versions: [version('v-new', 2, NOW, { files: [{ name: 'rapport.html', mime: 'text/html', size: html.length, sha256: 'h' }] })]
            }));
            machine.answer('bytes.read', ({ offset }) => {
                reads += 1;
                if (reads === 1) {
                    throw new TransportError('not-readable', 'The machine could not read it');
                }
                return { mime: 'text/html', size: html.length, version: 'v', offset, data: btoa(html.slice(offset)) };
            });
            await openPanel();
            await until(() => text().includes('Dependency report'));
            await clickOn(panelRow('Dependency report') ?? null);
            await until(() => text().includes('The machine could not read it'));
            expect(text()).toContain('Could not show rapport.html');
            expect(page.host.querySelector('iframe[title="Dependency report"]')).toBeNull();

            await clickOn(buttonWithText('Read again'));
            await until(() => page.host.querySelector('iframe[title="Dependency report"]') !== null);
            expect(text()).not.toContain('Could not show');
        });

        async function openVersion(files: Array<{ name: string; mime: string; body: string }>): Promise<void> {
            machine.answer('artifact.get', () => ({
                ...DEPENDENCIES,
                artifact: { ...DEPENDENCIES.artifact, kind: 'page' },
                versions: [version('v-new', 2, NOW, { files: files.map(({ name, mime, body }) => ({ name, mime, size: body.length, sha256: name })) })]
            }));
            machine.answer('bytes.read', ({ resource, offset }) => {
                const file = resource.kind === 'artifact' && resource.versionId === 'v-new' ? files[resource.file] : undefined;

                if (file === undefined) {
                    throw new TransportError('not-found', 'No such file');
                }

                return { mime: file.mime, size: file.body.length, version: 'v', offset, data: btoa(file.body.slice(offset)) };
            });
            await openPanel();
            await until(() => text().includes('Dependency report'));
            await clickOn(panelRow('Dependency report') ?? null);
        }

        // What the frame is handed once the sandbox host page says it listens.
        async function framedPage(): Promise<string> {
            await until(() => page.host.querySelector('iframe[title="Dependency report"]') !== null);

            const posted: Array<{ method: string; params?: { html?: string } }> = [];
            const stand = { postMessage: (message: { method: string }) => posted.push(message) };

            Object.defineProperty(page.host.querySelector('iframe[title="Dependency report"]')!, 'contentWindow', { configurable: true, value: stand });
            await act(async () => {
                window.dispatchEvent(new MessageEvent('message', { source: stand as never, data: visualProxyReadyMessage() }));
            });
            await until(() => posted.some((message) => message.params?.html !== undefined));

            return posted.find((message) => message.params?.html !== undefined)!.params!.html!;
        }

        function readFiles(): number[] {
            return machine.requests('bytes.read').map(({ resource }) => (resource.kind === 'artifact' ? resource.file : -1));
        }

        test('beside the files of its version, draws with the stylesheet and image it names inlined from that version', async () => {
            await openVersion([
                { name: 'index.html', mime: 'text/html', body: '<link rel="stylesheet" href="style.css"><img src="assets/me.png">' },
                { name: 'style.css', mime: 'text/plain', body: 'h1 { color: red; }' },
                { name: 'assets/me.png', mime: 'image/png', body: 'png-bytes' }
            ]);

            const html = await framedPage();

            expect(html).toContain(`href="data:text/css;base64,${btoa('h1 { color: red; }')}"`);
            expect(html).toContain(`src="data:image/png;base64,${btoa('png-bytes')}"`);
            expect(html).not.toContain('href="style.css"');
            expect(readFiles().toSorted()).toEqual([0, 1, 2]);
        });

        test('alone in its version, draws as it was written', async () => {
            const body = '<link rel="stylesheet" href="style.css"><h1>Rapport</h1>';

            await openVersion([{ name: 'index.html', mime: 'text/html', body }]);

            const html = await framedPage();

            expect(html).toBe(injectVisualBootstrap(body));
            expect(readFiles()).toEqual([0]);
        });
    });

    test('going to a version with other files and back shows the first file of each', async () => {
        machine.answer('artifact.get', () => ({
            ...DEPENDENCIES,
            versions: [
                version('v-new', 2, NOW, {
                    files: [
                        { name: 'c.md', mime: 'text/markdown', size: 5, sha256: 'x' },
                        { name: 'd.md', mime: 'text/markdown', size: 5, sha256: 'x' }
                    ]
                }),
                version('v-old', 1, NOW - DAY, {
                    files: [
                        { name: 'a.md', mime: 'text/markdown', size: 5, sha256: 'x' },
                        { name: 'b.md', mime: 'text/markdown', size: 5, sha256: 'x' }
                    ]
                })
            ]
        }));
        machine.answer('bytes.read', ({ offset }) => ({ mime: 'text/markdown', size: 5, version: 'v', offset, data: btoa('hello'.slice(offset)) }));
        await openPanel();
        await until(() => text().includes('Dependency report'));
        await clickOn(panelRow('Dependency report') ?? null);
        await until(() => treeRow('c.md') !== null);

        await pickVersion('v1');
        await until(() => treeRow('a.md')?.getAttribute('aria-selected') === 'true');
        await pickVersion('v2');
        await until(() => treeRow('c.md')?.getAttribute('aria-selected') === 'true');

        expect(text()).not.toContain('Could not show this');
        expect(text()).toContain('hello');
    });

    test('a file with the name of a folder beside it keeps both in the tree', async () => {
        await openWith(
            'export',
            [
                { name: 'data', mime: 'text/markdown', size: 5, sha256: 'x' },
                { name: 'data/a.md', mime: 'text/markdown', size: 5, sha256: 'x' }
            ],
            { 0: 'hello' }
        );
        await until(() => treeRow('data (2)') !== null);
        expect(treeRow('data/a.md')).not.toBeNull();
    });

    test('an item of one file names it under Origin', async () => {
        await openWith('report', [{ ...{ name: 'weekly.md', mime: 'text/markdown', size: 5, sha256: 'x' }, size: 2048 }], { 0: 'hello' });
        await openOrigin();
        expect(infoRow('File')).toBe('weekly.md, 2 KB');
    });

    test('a text file of a build reads as code, and a file without a preview is a pick away', async () => {
        const log = 'compiled 42 modules\n';
        await openWith(
            'build',
            [
                { name: 'app.zip', mime: 'application/zip', size: 2048, sha256: 'z' },
                { name: 'build.log', mime: 'text/plain', size: log.length, sha256: 'l' }
            ],
            { 1: log }
        );
        await until(() => page.host.querySelector('.file-code')?.textContent?.includes('compiled 42 modules') === true);
        expect(treeRow('build.log')!.getAttribute('aria-selected')).toBe('true');
        // The arrow keys go on from the file on screen, and the tree takes the focus from nothing.
        expect(treeRow('build.log')!.getAttribute('tabindex')).toBe('0');
        expect(document.activeElement?.closest('.adecore-file-tree-host') ?? null).toBeNull();
        expect(machine.requests('bytes.read')[0]!.resource).toEqual({ kind: 'artifact', artifactId: 'deps', versionId: 'v-new', file: 1 });

        await clickOn(treeRow('app.zip'));
        await until(() => text().includes('No preview, 2 KB'));
        expect(page.host.querySelector('.file-code')).toBeNull();
    });
});
