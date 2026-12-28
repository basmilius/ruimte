import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { ProjectView } from '@ruimte/contracts';
import { act } from 'react';
import { useReachedReferables } from '@/chat/reached-referables';
import { openReference } from '@/chat/referables';
import { currentEndpointId } from '@/state/current-endpoint';
import { useDocument } from '@/state/document';
import { endpointKey } from '@/state/keys';
import { useProject } from '@/state/project';
import { setAuxWindowId } from '@/state/window-target';
import { chatInfoOf } from '../../testing/chat-info';
import { composerMachine, openComposerPage, type ComposerPage } from '../../testing/chat-page';
import { layOutChat, until } from '../../testing/dom';
import { installDesktop, menuItem, removeDesktop } from '../../testing/dom-helpers';
import type { FakeMachine } from '../../testing/fake-machine';
import { chatView, emptyCanvas, projectSummary } from '../../testing/project-fixtures';

// Named apart from the other chat tests, so no draft of theirs is in this composer.
const LEAD = chatView('chat-reached-lead', 'Lead');
const BOARD = emptyCanvas('main', 'Board');

const BEACON = projectSummary('project-beacon', 'Beacon', '/work/beacon');

// Two turns, so more than one row of the thread reads the other projects.
const THREAD = [
    { id: 'asked', kind: 'user', turnId: 'turn-0', createdAt: 1, text: 'What is left?' },
    { id: 'answered', kind: 'assistant', turnId: 'turn-0', createdAt: 2, text: 'Two things.', streaming: false },
    { id: 'asked-again', kind: 'user', turnId: 'turn-1', createdAt: 3, text: 'Which first?' },
    { id: 'answered-again', kind: 'assistant', turnId: 'turn-1', createdAt: 4, text: 'The smaller one.', streaming: false }
];

let machine: FakeMachine;
let chat: ComposerPage;
let restoreLayout: () => void;
let offered: string[];

beforeEach(() => {
    restoreLayout = layOutChat();
    offered = ['Roadmap'];
});

afterEach(async () => {
    await chat.close();
    restoreLayout();
});

/* The lead chat with its thread drawn, on a machine that does or does not let agents reach its other open projects. */
async function open(reachOpenProjects: boolean, beside: readonly ProjectView[] = []): Promise<void> {
    machine = composerMachine({ viewReferences: true, reachOpenProjects });
    machine.answer('chat.attach', ({ chatId }) => ({ info: chatInfoOf(chatId), items: THREAD, seq: THREAD.length }) as never);
    machine.answer('project.referables', () => ({
        projects: [{ project: BEACON, items: offered.map((name) => ({ id: `chat-beacon-${name.toLowerCase()}`, name, kind: 'chat' })) }]
    }));
    chat = await openComposerPage(machine, [LEAD, ...beside]);
    await until(() => chat.page.host.querySelectorAll(`[data-split-cell][data-view-id="${LEAD.id}"] [data-find-item]`).length === THREAD.length);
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

describe('a chip for another project that this window does not take', () => {
    let handed: unknown[][];

    beforeEach(async () => {
        handed = [];
        installDesktop({ claimWindow: async () => false, openWindow: (...args) => void handed.push(args) });
        await open(true, [BOARD]);
        machine.answer('project.referables', () => ({
            projects: [
                {
                    project: BEACON,
                    items: [
                        { id: 'chat-plans', name: 'Plans', kind: 'chat' },
                        { id: 'note-plans', name: 'Todo', kind: 'note', canvas: { id: 'canvas-plans', name: 'Plans' } }
                    ]
                }
            ]
        }));
        await act(async () => machine.emit('project.summary', { summary: BEACON }));
        await until(() => useReachedReferables.getState().byEndpoint[currentEndpointId()]?.[0]?.items.length === 2);
    });

    afterEach(() => {
        setAuxWindowId(undefined);
        removeDesktop();
    });

    test('goes from an auxiliary window to the window of that project, a node as the canvas it is on', async () => {
        const own = useProject.getState().current!.projectId;
        const before = useDocument.getState().activeViewId;
        setAuxWindowId('w1');

        await act(async () => {
            openReference(currentEndpointId(), 'chat-plans');
            openReference(currentEndpointId(), 'note-plans');
        });

        const key = endpointKey(currentEndpointId(), BEACON.projectId);
        expect(handed).toEqual([
            [key, 'chat-plans'],
            [key, 'canvas-plans']
        ]);
        expect(useProject.getState().current?.projectId).toBe(own);
        expect(useDocument.getState().activeViewId).toBe(before);
        expect(machine.requests('project.open').filter(({ projectId }) => projectId === BEACON.projectId)).toEqual([]);
    });

    test('goes to the window that has that project already', async () => {
        await act(async () => openReference(currentEndpointId(), 'chat-plans'));
        await until(() => handed.length === 1);

        expect(handed).toEqual([[endpointKey(currentEndpointId(), BEACON.projectId), 'chat-plans']]);
    });
});

describe('the other open projects of a machine, after # in the composer', () => {
    test('are asked for once, however many messages the chat draws, and offer their views', async () => {
        await open(true);
        await chat.type('See #Road');
        await until(() => menuItem('Roadmap', 'option') !== null);

        expect(machine.requests('project.referables')).toHaveLength(1);
    });

    test('are asked for again once the machine says one of them changed', async () => {
        await open(true);
        await until(() => machine.requests('project.referables').length === 1);
        offered = ['Roadmap', 'Backlog'];
        await act(async () => machine.emit('project.summary', { summary: BEACON }));
        await chat.type('See #Back');
        await until(() => menuItem('Backlog', 'option') !== null);

        expect(machine.requests('project.referables')).toHaveLength(2);
    });

    test('are not asked for while the machine keeps them from agents', async () => {
        await open(false);
        await chat.type('See #Road');
        await act(async () => {
            await Promise.resolve();
        });

        expect(menuItem('Roadmap', 'option')).toBeNull();
        expect(machine.requests('project.referables')).toEqual([]);
    });
});
