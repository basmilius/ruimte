import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { EditorView } from '@codemirror/view';
import type { EndpointInfo, ProjectSummary, ProjectView } from '@ruimte/contracts';
import { act } from 'react';
import { useReachedReferables } from '@/chat/reached-referables';
import { openReference } from '@/chat/referables';
import { currentEndpointId } from '@/state/current-endpoint';
import { useDocument } from '@/state/document';
import { useProject } from '@/state/project';
import { useServers } from '@/state/server';
import { startServerInfo } from '@/workspace/server-info';
import { chatInfoOf } from '../../testing/chat-info';
import { layOutChat, mount, until, type Mounted } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { claudeProvider } from '../../testing/fake-provider';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const MACHINE = 'fake-machine';

// Named apart from the other chat tests, so no draft of theirs is in this composer.
const LEAD: ProjectView = { kind: 'chat', id: 'chat-reached-lead', name: 'Lead', node: { provider: 'claude' } };
const BOARD: ProjectView = { kind: 'canvas', id: 'main', name: 'Board', nodes: [], texts: [], edges: [], layouts: [] };
const CLAUDE = claudeProvider({ chat: true, terminal: true, hooks: true, attachments: true, mentions: true, slashCommands: true });

const BEACON: ProjectSummary = {
    projectId: 'project-beacon',
    name: 'Beacon',
    color: '#000',
    folder: '/work/beacon',
    lastOpenedAt: 0,
    closedAt: null,
    available: true,
    icon: { kind: 'initial', value: 'B' },
    nameSource: 'chosen'
};

// Two turns, so more than one row of the thread reads the other projects.
const THREAD = [
    { id: 'asked', kind: 'user', turnId: 'turn-0', createdAt: 1, text: 'What is left?' },
    { id: 'answered', kind: 'assistant', turnId: 'turn-0', createdAt: 2, text: 'Two things.', streaming: false },
    { id: 'asked-again', kind: 'user', turnId: 'turn-1', createdAt: 3, text: 'Which first?' },
    { id: 'answered-again', kind: 'assistant', turnId: 'turn-1', createdAt: 4, text: 'The smaller one.', streaming: false }
];

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let stopInfo: () => void;
let restoreLayout: () => void;
let offered: string[];

beforeEach(() => {
    restoreLayout = layOutChat();
    offered = ['Roadmap'];
});

afterEach(async () => {
    stopInfo();
    await page.unmount();
    workspace.close();
    restoreLayout();
});

/* The lead chat with its thread drawn, on a machine that does or does not let agents reach its other open projects. */
async function open(reachOpenProjects: boolean, beside: readonly ProjectView[] = []): Promise<void> {
    machine = new FakeMachine();
    const info: EndpointInfo = {
        id: MACHINE,
        label: 'Fake machine',
        platform: 'darwin',
        version: '1',
        reachability: 'lan',
        authenticated: true,
        viewReferences: true,
        reachOpenProjects
    };
    machine.answer('endpoint.info', () => info);
    machine.answer('provider.list', () => ({ providers: [CLAUDE] }));
    machine.answer('chat.attach', ({ chatId }) => ({ info: chatInfoOf(chatId), items: THREAD, seq: THREAD.length }) as never);
    machine.answer('project.referables', () => ({
        projects: [{ project: BEACON, items: offered.map((name) => ({ id: `chat-beacon-${name.toLowerCase()}`, name, kind: 'chat' })) }]
    }));
    workspace = await openFakeWorkspace(machine, { views: [LEAD, ...beside] } as never, { activeViewId: LEAD.id, views: {} });
    stopInfo = startServerInfo();
    page = mount();
    await page.renderApp();
    await until(() => composer() !== null && useServers.getState().byEndpoint[MACHINE] !== undefined);
    await until(() => page.host.querySelectorAll(`[data-split-cell][data-view-id="${LEAD.id}"] [data-find-item]`).length === THREAD.length);
}

function composer(): EditorView | null {
    const content = page.host.querySelector(`[data-split-cell][data-view-id="${LEAD.id}"] .cm-content`);

    return content === null ? null : EditorView.findFromDOM(content as HTMLElement);
}

async function type(words: string): Promise<void> {
    await act(async () => {
        const view = composer()!;
        view.dispatch(view.state.replaceSelection(words), { userEvent: 'input.type' });
    });
}

function option(name: string): Element | null {
    return [...page.host.querySelectorAll('[role="option"]')].find((candidate) => candidate.textContent?.includes(name)) ?? null;
}

test('a chip for an id that also stands in another open project opens it in the project on screen', async () => {
    await open(true, [BOARD]);
    const canvas = { id: BOARD.id, name: BOARD.name, kind: 'canvas' as const };
    machine.answer('project.referables', () => ({
        projects: [
            { project: BEACON, items: [canvas] },
            { project: { ...BEACON, projectId: useProject.getState().current!.projectId }, items: [canvas] }
        ]
    }));
    await act(async () => machine.emit('project.summary', { summary: BEACON }));
    await until(() => useReachedReferables.getState().byEndpoint[currentEndpointId()]?.length === 2);

    await act(async () => openReference(currentEndpointId(), BOARD.id));

    expect(useDocument.getState().activeViewId).toBe(BOARD.id);
    expect(machine.requests('project.open').filter(({ projectId }) => projectId === BEACON.projectId)).toEqual([]);
});

describe('the other open projects of a machine, after # in the composer', () => {
    test('are asked for once, however many messages the chat draws, and offer their views', async () => {
        await open(true);
        await type('See #Road');
        await until(() => option('Roadmap') !== null);

        expect(machine.requests('project.referables')).toHaveLength(1);
    });

    test('are asked for again once the machine says one of them changed', async () => {
        await open(true);
        await until(() => machine.requests('project.referables').length === 1);
        offered = ['Roadmap', 'Backlog'];
        await act(async () => machine.emit('project.summary', { summary: BEACON }));
        await type('See #Back');
        await until(() => option('Backlog') !== null);

        expect(machine.requests('project.referables')).toHaveLength(2);
    });

    test('are not asked for while the machine keeps them from agents', async () => {
        await open(false);
        await type('See #Road');
        await act(async () => {
            await Promise.resolve();
        });

        expect(option('Roadmap')).toBeNull();
        expect(machine.requests('project.referables')).toEqual([]);
    });
});
