import { afterEach, beforeEach, describe, expect, jest, setSystemTime, spyOn, test } from 'bun:test';
import { useChats, useProviderAccountsStore } from '@adecore/agents-react/state';
import { PROMPT_SAMPLES } from '@adecore/agents-react/testing';
import { compileUiBlock } from '@adecore/intelligent-ui';
import { isApplePlatform } from '@adecore/ui';
import { EditorView } from '@codemirror/view';
import {
    projectSidebarViews,
    type ChatApprovalItem,
    type ChatInfo,
    type ChatItem,
    type ChatSubagentSummary,
    type ComputerApproval,
    type HomeCard,
    type HomeDeviceEntry,
    type HomeState,
    type ProjectSidebarView,
    type ProjectView,
    type ProviderAccounts,
    type RequestType,
    type Task
} from '@ruimte/contracts';
import type { Account, Machine } from '@ruimte/pulsar';
import { act } from 'react';
import { z } from 'zod';
import { browserRunDialog } from '@/browser-runs/picture-dialog';
import { useComputer } from '@/computer/computer';
import { computerPictureDialog } from '@/computer/picture-dialog';
import { appCommands } from '@/palette/app-commands';
import { useProposals } from '@/proposals/proposals';
import { usePulsarAccount } from '@/pulsar/account';
import { anyDialogOpen } from '@/registry/dialog-state';
import { useRoutineForm } from '@/routines/form-state';
import { useSecrets } from '@/secrets/secrets';
import { searchSettings } from '@/settings/search';
import { menuContext } from '@/shell/menu/context';
import { menuModel } from '@/shell/menu/model';
import { useBrowserRunApprovals } from '@/state/browser-runs';
import { endpointById, LOCAL_ENDPOINT_ID, useEndpoints } from '@/state/endpoints';
import { useContributions } from '@/state/extension-registry';
import { useFiles } from '@/state/files';
import { unmarkForgotten, useForgottenMachines } from '@/state/forgotten-machines';
import { HOME_CHATS_STORAGE_KEY, homeDeviceId, isHomeChat, useHome } from '@/state/home';
import { endpointKey } from '@/state/keys';
import { useLaunchApprovals } from '@/state/launch-approvals';
import { useMergeProposals } from '@/state/merge-proposals';
import { useProject } from '@/state/project';
import { useProjectList } from '@/state/project-list';
import { endpointForAccountMachine, usePulsarMachines } from '@/state/pulsar-machines';
import { showRoutineRun } from '@/state/routines-panel';
import { useSettings } from '@/state/settings';
import { useSnoozes } from '@/state/snooze';
import { useTasks } from '@/state/tasks';
import { useTunnelProposals } from '@/state/tunnel-proposals';
import { useUi } from '@/state/ui';
import { TransportError } from '@/transport-api/transport';
import { setMachineProviders } from '@/transport/machine-providers';
import { openAccountMachine } from '@/workspace/account-machines';
import { dropMachine, showStart } from '@/workspace/connections';
import { forgetAskedMachine, forgetEndpoint } from '@/workspace/forget-endpoint';
import { useWindow } from '@/workspace/window';
import { openContextMenu } from '../../testing/canvas-page';
import { chatInfoOf, subagentItem } from '../../testing/chat-info';
import { clickOn, layOutChat, mount, pressKey, until, untilUnderFakeClock, type Mounted } from '../../testing/dom';
import { installDesktop, menuItem, removeDesktop, typeInto } from '../../testing/dom-helpers';
import { remoteEndpoint } from '../../testing/fake-link';
import { connectFakeMachine, FakeMachine } from '../../testing/fake-machine';
import { fakeProvider } from '../../testing/fake-provider';
import { machineBridge } from '../../testing/machine-bridge';
import { canvasOf, chatView, projectSummary } from '../../testing/project-fixtures';
import { routineEntry, routineRun } from '../../testing/routine-fixtures';
import { openRoutines, routineCard, routinesPanel } from '../../testing/routines-panel';
import { taskOf } from '../../testing/task';
import { HOME_CLOSED_STORAGE_KEY, reloadAnswerStandings } from './answer-standing';
import { forgetQuestions, questionOf } from './asking';
import { conversationDialog } from './conversation';
import { askHome, switchHomeChat, whenMet } from './pages';
import { takeOverDialog } from './take-over';

const STUDIO = 'home-studio';
const ATTIC = 'home-attic';
const ATLAS = projectSummary('project-atlas', 'Atlas', '/work/atlas');
const BOREALIS = projectSummary('project-borealis', 'Borealis', '/work/borealis');
/* Never old, whatever the clock of the test run says. */
const JUST_NOW = 9_000_000_000_000;
const LAPTOP: HomeDeviceEntry = { id: 'laptop', name: 'Travel laptop', kind: 'desktop', updatedAt: 5 };
const APPROVAL: ChatApprovalItem = {
    ...(PROMPT_SAMPLES.find((sample) => sample.label === 'Permission · Command')!.items[0] as ChatApprovalItem),
    id: 'write',
    requestId: 'write',
    createdAt: 1
};

const CARD_TIMES = { createdAt: 1, expiresAt: JUST_NOW };
/* Each card of Ruimte's own that a person answers anywhere: what a no sends, its button, and what raises it until the returned undo. */
const CARDS = [
    [
        'secret.decline',
        'Decline',
        { requestId: 'secret' },
        (endpointId: string, chatId: string): (() => void) => {
            useSecrets
                .getState()
                .setProposals(endpointId, [
                    { ...CARD_TIMES, nodeId: chatId, requestId: 'secret', projectId: BOREALIS.projectId, label: 'Token', reason: 'To deploy', replaces: false }
                ]);

            return () => useSecrets.getState().forget(endpointId);
        }
    ],
    [
        'tunnel.proposalDecline',
        'Decline',
        { proposalId: 'tunnel' },
        (endpointId: string, chatId: string): (() => void) => {
            useTunnelProposals
                .getState()
                .setProposals(endpointId, [
                    { ...CARD_TIMES, chatId, proposalId: 'tunnel', action: 'add', kind: 'dev', hostname: 'dev.example.com', port: 5173, stale: false }
                ]);

            return () => useTunnelProposals.getState().forget(endpointId);
        }
    ],
    [
        'git.mergeProposalDecline',
        'Decline',
        { proposalId: 'merge' },
        (endpointId: string, chatId: string): (() => void) => {
            useMergeProposals.getState().setProposals(endpointId, [
                {
                    ...CARD_TIMES,
                    chatId,
                    proposalId: 'merge',
                    branch: 'lexer',
                    into: 'main',
                    target: '/work/borealis',
                    strategy: 'merge',
                    hooks: [],
                    stale: false
                }
            ]);

            return () => useMergeProposals.getState().forget(endpointId);
        }
    ],
    [
        'launch.decline',
        'Not now',
        { requestId: 'launch' },
        (endpointId: string, chatId: string): (() => void) => {
            useLaunchApprovals.getState().setProposals(endpointId, [
                {
                    ...CARD_TIMES,
                    chatId,
                    requestId: 'launch',
                    projectId: BOREALIS.projectId,
                    launchId: 'dev',
                    name: 'Dev',
                    held: [],
                    restart: false,
                    changed: false
                }
            ]);

            return () => useLaunchApprovals.getState().forget(endpointId);
        }
    ],
    [
        'browserRun.answer',
        "Don't allow",
        { requestId: 'browser', allow: false },
        (endpointId: string, chatId: string): (() => void) => {
            useBrowserRunApprovals.getState().setProposals(endpointId, [
                {
                    ...CARD_TIMES,
                    nodeId: chatId,
                    requestId: 'browser',
                    sessionId: 's1',
                    nodeTitle: null,
                    projectId: null,
                    projectName: null,
                    host: 'example.com'
                }
            ]);

            return () => useBrowserRunApprovals.getState().forget(endpointId);
        }
    ]
] as const;

/* Nothing has a layout here, so what is observed counts as in view. */
class InView {
    private readonly tell: IntersectionObserverCallback;

    constructor(tell: IntersectionObserverCallback) {
        this.tell = tell;
    }

    observe(): void {
        this.tell([{ isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
    }

    unobserve(): void {}

    disconnect(): void {}
}

const layoutObserver = globalThis.IntersectionObserver;

let page: Mounted;
let studio: FakeMachine;
let attic: FakeMachine;
let home: HomeState;
let chats: ChatInfo[];
let release: Array<() => void>;

function text(): string {
    return page.host.textContent ?? '';
}

function button(label: string, within: ParentNode = document.body): HTMLElement | null {
    const named = (element: Element): boolean => element.getAttribute('aria-label') === label || element.textContent?.trim() === label;

    return [...within.querySelectorAll<HTMLElement>('button')].find(named) ?? null;
}

/* The tile of an empty page, which says what it does under its name. */
function openFolderTile(): HTMLButtonElement | null {
    return [...page.host.querySelectorAll('button')].find((element) => element.textContent?.startsWith('Open folder')) ?? null;
}

function sectionTitled(title: string): HTMLElement | null {
    return [...page.host.querySelectorAll<HTMLElement>('section')].find((section) => section.querySelector('h2')?.textContent?.includes(title)) ?? null;
}

function cardOf(id: string, title: string, ui: string, patch: Partial<HomeCard> = {}): HomeCard {
    const revision = patch.revision ?? '1';

    return {
        id,
        title,
        column: 'first',
        revision,
        block: { ...compileUiBlock(ui, { id, final: true, querySchemas: { 'git.status': z.object({}) } }), revision },
        ...patch
    };
}

function pageOf(cards: HomeCard[], rev = 1): HomeState['document'] {
    return { rev, updatedAt: 1, heading: { title: 'Two builds finished', from: 'Morning report', routine: true }, cards };
}

/* A machine tells whoever watches of a change before it answers the request that made it. */
function changeHome(patch: Partial<HomeState>): HomeState {
    home = { ...home, ...patch };
    studio.emit('home.changed', home);

    return home;
}

function waiting(chatId: string): ChatInfo {
    return chatInfoOf(chatId, {
        status: 'needs-you',
        requests: [
            {
                itemId: APPROVAL.id,
                requestId: APPROVAL.requestId,
                kind: 'approval',
                createdAt: APPROVAL.createdAt,
                approval: { toolName: 'Bash', subject: 'bun test', description: null, command: 'bun test', canAllowAlways: false }
            }
        ]
    });
}

function appRequest(nodeId: string): ComputerApproval {
    return {
        requestId: 'app',
        nodeId,
        surface: 'chat',
        nodeTitle: null,
        projectId: null,
        projectName: null,
        app: { name: 'Notes', bundleId: 'com.example.notes' },
        command: 'state',
        ...CARD_TIMES
    };
}

/* A line of the info of a chat about an agent it started, which has a hidden chat of its own. */
function subagent(childId: string, title: string): ChatSubagentSummary {
    return { id: `task-${childId}`, toolUseId: `task-${childId}`, title, status: 'running', origin: 'ruimte', childId };
}

function machineWith(project: typeof ATLAS, views: ProjectView[], infos: () => ChatInfo[]): FakeMachine {
    const machine = new FakeMachine();
    machine.answer('project.list', () => ({ projects: [project] }));
    machine.answer('project.sidebar', () => ({ projects: [{ summary: project, views: projectSidebarViews(views, []) as ProjectSidebarView[] }] }));
    machine.answer('chat.list', () => ({ chats: infos() }));
    machine.answer('chat.attach', ({ chatId }) => ({
        info: infos().find((info) => info.chatId === chatId) ?? chatInfoOf(chatId),
        items: infos().some((info) => info.chatId === chatId && info.status === 'needs-you') ? [APPROVAL] : []
    }));
    machine.answer('project.open', () => ({
        summary: project,
        document: { version: 3 as const, rev: 1, name: project.name, color: project.color, views },
        local: { activeViewId: views[0]!.id, views: {} }
    }));

    return machine;
}

function accountRow(id: string, name: string): Machine {
    return { id, name, icon: null, publicKey: (id === 'studio' ? 'A' : 'B').repeat(43), brokerUrl: 'wss://broker.ruimte.app', lastSeenAt: null };
}

function addMachine(machine: FakeMachine, id: string, label: string, project: typeof ATLAS): void {
    useEndpoints.getState().add(remoteEndpoint(id, label));
    useProjectList.getState().setProjects(id, [project]);
    const disconnect = connectFakeMachine(machine, id);
    release.push(() => {
        dropMachine(id);
        disconnect();
        useProjectList.getState().forgetProjects(id);
    });
}

async function open(): Promise<void> {
    page = mount();
    await page.renderApp();
    await until(() => sectionTitled('Start') !== null);
}

beforeEach(() => {
    release = [];
    globalThis.IntersectionObserver = InView as unknown as typeof IntersectionObserver;
    installDesktop({ machine: machineBridge('none') });
    useWindow.getState().setBooting(false);
    useHome.setState({ machine: null, folded: {} });
    chats = [];
    home = {
        deviceId: homeDeviceId(),
        chat: null,
        document: { rev: 0, updatedAt: null, heading: null, cards: [] },
        devices: [{ id: homeDeviceId(), name: 'This one', kind: 'desktop', updatedAt: null }]
    };
    studio = machineWith(ATLAS, [chatView('build', 'Fix the build'), chatView('docs', 'Write docs')], () => chats);
    studio.answer('home.watch', () => home);
    attic = machineWith(BOREALIS, [chatView('port', 'Port the parser')], () => []);
});

afterEach(async () => {
    await page.unmount();
    showStart();

    for (const undo of release) {
        undo();
    }

    globalThis.IntersectionObserver = layoutObserver;
    useTasks.setState({ byEndpoint: {} });
    useHome.setState({ machine: null, folded: {} });
    forgetQuestions();
    localStorage.removeItem(HOME_CLOSED_STORAGE_KEY);
    localStorage.removeItem(HOME_CHATS_STORAGE_KEY);
    useHome.setState({ chats: {}, shown: null });
    reloadAnswerStandings();
    removeDesktop();
});

describe('the first column', () => {
    test('what waits is answered in place, and the project stays closed', async () => {
        chats = [waiting('build'), chatInfoOf('docs', { status: 'running', activeTurnId: 'turn' })];
        studio.answer('chat.approve', ({ chatId }) => {
            chats = chats.map((info) => (info.chatId === chatId ? chatInfoOf(chatId) : info));
            studio.emit('chat.status', { chatId, info: chatInfoOf(chatId) });

            return {};
        });
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => button('Allow') !== null);

        expect(sectionTitled('Needs you')?.textContent).toContain('Fix the build');
        expect(sectionTitled('Working')?.textContent).toContain('Write docs');

        await clickOn(button('Allow'));
        await until(() => sectionTitled('Needs you') === null);
        expect(studio.requests('chat.approve')).toMatchObject([{ chatId: 'build', requestId: 'write', decision: 'allow' }]);
        expect(studio.requests('project.open')).toEqual([]);
    });

    test('several that wait stand in one stack, with the place of the one on screen', async () => {
        chats = [waiting('build'), waiting('docs')];
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => sectionTitled('Needs you')?.textContent?.includes('1 of 2') === true);
        const names = (): string[] => ['Fix the build', 'Write docs'].filter((name) => sectionTitled('Needs you')?.textContent?.includes(name));
        const first = names();
        expect(first).toHaveLength(1);

        await clickOn(button('Next prompt'));
        await until(() => sectionTitled('Needs you')?.textContent?.includes('2 of 2') === true);
        expect(names()).toHaveLength(1);
        expect(names()).not.toEqual(first);
    });

    test('a right-click on a card snoozes what waits there or opens it in a new window', async () => {
        const opened: unknown[][] = [];
        installDesktop({ machine: machineBridge('none'), openWindow: (...asked) => void opened.push(asked) });
        studio.answer('snooze.set', () => ({}));
        chats = [waiting('build')];
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => button('Allow') !== null);

        await openContextMenu(button('Allow')!);
        await clickOn(menuItem('Open in new window'));
        expect(opened).toEqual([[`${STUDIO}:${ATLAS.projectId}`, 'build', undefined]]);

        await until(() => document.querySelector('[role="menu"]') === null);
        await openContextMenu(button('Allow')!);
        await clickOn(menuItem('Snooze'));
        await until(() => menuItem('1 hour') !== null);
        await clickOn(menuItem('1 hour'));
        await until(() => sectionTitled('Needs you') === null);
        expect(studio.requests('snooze.set')).toMatchObject([{ nodeId: 'build' }]);
        expect(studio.requests('chat.approve')).toEqual([]);
    });

    test('one that comes in keeps the card being answered on screen', async () => {
        // Asked earlier than the one on screen, so it goes in front of that one.
        const early = waiting('build');
        const docs = waiting('docs');
        chats = [{ ...docs, requests: docs.requests!.map((request) => ({ ...request, createdAt: 2 })) }];
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => button('Allow') !== null);
        chats = [early, ...chats];
        await act(async () => studio.emit('chat.status', { chatId: 'build', info: early }));
        await until(() => sectionTitled('Needs you')?.textContent?.includes('of 2') === true);

        expect(sectionTitled('Needs you')?.textContent).toContain('Write docs');
        expect(sectionTitled('Needs you')?.textContent).toContain('2 of 2');
    });

    test('a hidden sub-agent that asks has its question at the chat it works for, by the name of its task', async () => {
        const task: Task = taskOf('Check the tests', { projectId: ATLAS.projectId, parentId: 'docs', childId: 'helper' });
        studio.answer('task.list', () => ({ tasks: [task] }));
        chats = [waiting('helper'), chatInfoOf('docs', { status: 'running', activeTurnId: 'turn' })];
        useTasks.setState({ byEndpoint: { [STUDIO]: { [task.id]: task } } });
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => button('Allow') !== null);

        expect(sectionTitled('Needs you')?.textContent).toContain('Write docs');
        expect(sectionTitled('Needs you')?.textContent).toContain('Asked by its sub-agent Check the tests');

        await clickOn(button('Allow'));
        await until(() => studio.requests('chat.approve').length === 1);
        expect(studio.requests('chat.approve')[0]).toMatchObject({ chatId: 'helper' });
    });

    test('a row opens its view in its project, and Home is one command away again', async () => {
        chats = [chatInfoOf('docs', { status: 'running', activeTurnId: 'turn' })];
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => sectionTitled('Working') !== null);
        await act(async () => conversationDialog.set(true));

        await clickOn([...sectionTitled('Working')!.querySelectorAll('button')].find((row) => row.textContent?.includes('Write docs'))!);
        await until(() => useProject.getState().current?.projectId === ATLAS.projectId);
        await until(() => page.host.querySelector('[data-split-cell][data-view-id="docs"]') !== null);
        // A dialog of Home left open would hold the keys of the project.
        expect(anyDialogOpen()).toBe(false);

        await clickOn(button('Atlas'));
        await clickOn(menuItem('Home'));
        await until(() => sectionTitled('Working') !== null);
        expect(useProject.getState().current).toBeNull();
        expect(studio.requests('project.close')).toEqual([]);
    });

    test('a row opens its project in a new window at its view, from its menu or with the modifier', async () => {
        const opened: unknown[][] = [];
        installDesktop({ machine: machineBridge('none'), openWindow: (...asked) => void opened.push(asked) });
        chats = [chatInfoOf('docs', { status: 'running', activeTurnId: 'turn' })];
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => sectionTitled('Working') !== null);
        const docs = (): HTMLElement => [...sectionTitled('Working')!.querySelectorAll('button')].find((row) => row.textContent?.includes('Write docs'))!;

        await act(async () => {
            docs().dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 40, button: 2 }));
        });
        await until(() => menuItem('Open in new window') !== null);
        await clickOn(menuItem('Open in new window'));
        await act(async () => {
            docs().dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, metaKey: isApplePlatform(), ctrlKey: !isApplePlatform() }));
        });

        const asked = [`${STUDIO}:${ATLAS.projectId}`, 'docs', undefined];
        expect(opened).toEqual([asked, asked]);
        expect(useProject.getState().current).toBeNull();
    });

    test('an agent stands under Finished after it was read', async () => {
        const read = Date.UTC(2026, 0, 1);
        setSystemTime(read);
        release.push(() => setSystemTime());
        chats = [chatInfoOf('docs')];
        studio.answer('push.attention', () => ({
            entries: [{ nodeId: 'docs', issuedAt: 100, readThrough: 100, finishedAt: 100, readAt: read }],
            marksFrom: 0,
            turns: true
        }));
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => sectionTitled('Finished') !== null);

        expect(sectionTitled('Finished')?.textContent).toContain('Write docs');
    });

    test('a design wears its own icon, on a canvas and for a later chat as well', async () => {
        const later = [{ id: 'review', name: 'Review', node: {} }];
        const site: ProjectView = { kind: 'design', id: 'site', name: 'Landing page', path: 'designs/site', node: { provider: 'claude' }, chats: later };
        const board = canvasOf('board', [
            { kind: 'design', id: 'poster', title: 'Poster', path: 'designs/poster', x: 0, y: 0, w: 480, h: 520 },
            { kind: 'chat', id: 'notes', title: 'Notes', x: 500, y: 0, w: 480, h: 520 }
        ]);
        chats = ['review', 'poster', 'notes'].map((id) => chatInfoOf(id, { status: 'running', activeTurnId: 'turn' }));
        addMachine(
            machineWith(ATLAS, [site, board], () => chats),
            STUDIO,
            'Studio',
            ATLAS
        );
        await open();
        await until(() => sectionTitled('Working') !== null);

        const wearsDesign = (title: string): boolean =>
            [...sectionTitled('Working')!.querySelectorAll('button')].find((row) => row.textContent?.includes(title))!.querySelector('.lucide-swatch-book') !==
            null;
        expect(['Landing page', 'Poster', 'Notes'].map(wearsDesign)).toEqual([true, true, false]);
    });

    test('a folded list stays folded the next time, and what needs a person cannot fold', async () => {
        chats = [waiting('build'), chatInfoOf('docs', { status: 'running', activeTurnId: 'turn' })];
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => sectionTitled('Working') !== null && sectionTitled('Needs you') !== null);
        expect(sectionTitled('Needs you')!.querySelector('[aria-expanded]')).toBeNull();

        await clickOn(sectionTitled('Working')!.querySelector('[aria-expanded]'));
        expect(sectionTitled('Working')?.textContent).not.toContain('Write docs');

        await page.unmount();
        await open();
        await until(() => sectionTitled('Working') !== null);
        expect(sectionTitled('Working')?.textContent).not.toContain('Write docs');
    });

    test('a machine a person forgot stays away until they open it again', async () => {
        const cellar = accountRow('attic', 'Cellar');
        usePulsarAccount.setState({ status: 'signed-in' });
        usePulsarMachines.setState({ machines: [cellar] });

        release.push(() => {
            usePulsarAccount.setState({ status: 'loading' });
            usePulsarMachines.setState({ machines: null });
            unmarkForgotten(cellar.id);
        });

        addMachine(studio, STUDIO, 'Studio', ATLAS);
        useEndpoints.getState().add(endpointForAccountMachine(cellar)!);
        await open();
        await act(async () => forgetAskedMachine(cellar.id, null));
        await page.unmount();
        await open();
        await until(() => sectionTitled('Projects')?.textContent?.includes('Atlas') === true);
        expect(endpointById(cellar.id)).toBeNull();
        expect(text()).not.toContain('Cellar');

        await act(async () => void openAccountMachine(cellar));
        expect(useForgottenMachines.getState().ids).toEqual([]);
        await act(async () => forgetEndpoint(cellar.id));
    });

    test('a machine that is away is named', async () => {
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        addMachine(attic, ATTIC, 'Attic', BOREALIS);
        await open();
        await until(() => sectionTitled('Projects')?.textContent?.includes('Borealis') === true);

        await act(async () => attic.lose());
        await until(() => text().includes('Attic: Not connected'));
    });

    test('a project on another machine carries that machine, and one on this machine carries nothing', async () => {
        installDesktop({ machine: machineBridge('local') });
        release.push(connectFakeMachine(new FakeMachine()));
        useProjectList.getState().setProjects(LOCAL_ENDPOINT_ID, [BOREALIS]);
        release.push(() => useProjectList.getState().forgetProjects(LOCAL_ENDPOINT_ID));
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        const row = (name: string): string | undefined =>
            [...(sectionTitled('Projects')?.querySelectorAll('button') ?? [])].map((entry) => entry.textContent ?? '').find((words) => words.includes(name));
        await until(() => row('Atlas') !== undefined);

        expect(row('Atlas')).toEndWith('AtlasStudio');
        expect(row('Borealis')).toEndWith('Borealis');
    });

    test('the list of projects grows to all of them and back', async () => {
        const projects = Array.from({ length: 10 }, (_, i) => projectSummary(`project-${i}`, `Project ${i}`, `/work/${i}`));
        studio.answer('project.list', () => ({ projects }));
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        useProjectList.getState().setProjects(STUDIO, projects);
        await open();
        await until(() => button('Show all projects') !== null);
        const count = (): number => (sectionTitled('Projects')?.textContent?.match(/Project \d/g) ?? []).length;
        expect(count()).toBe(8);

        await clickOn(button('Show all projects'));
        expect(count()).toBe(10);

        await clickOn(button('Show fewer projects'));
        expect(count()).toBe(8);
    });
});

describe('the glow of Home', () => {
    test('is in the accent, and goes with the setting', async () => {
        const before = useSettings.getState().projectGlow;
        const glow = (): HTMLElement => page.host.querySelector<HTMLElement>('.ade-workspace > .ade-workspace-glow')!;

        try {
            useSettings.setState({ projectGlow: 'normal' });
            await open();
            expect(glow().style.getPropertyValue('--workspace-glow')).toBe('var(--accent)');

            await act(async () => useSettings.setState({ projectGlow: 'off' }));
            expect(glow().dataset.off).toBe('true');
        } finally {
            useSettings.setState({ projectGlow: before });
        }
    });
});

describe('what the rail opens on Home', () => {
    function savedReport() {
        const version = {
            versionId: 'v1',
            number: 1,
            createdAt: 1,
            title: 'Weekly report',
            files: [{ name: 'report.md', mime: 'text/markdown', size: 12 }],
            totalBytes: 12,
            provenance: { maker: 'agent' as const }
        };

        return {
            artifactId: 'report',
            projectId: ATLAS.projectId,
            projectName: 'Atlas',
            title: 'Weekly report',
            kind: 'document',
            createdAt: 1,
            updatedAt: 1,
            latest: version,
            versionCount: 1,
            totalBytes: 12
        };
    }

    const reportRow = (): HTMLElement | undefined => [...page.host.querySelectorAll('button')].find((entry) => entry.textContent?.includes('Weekly report'));

    test('Output lists every project of the machine, and a row opens its own project first', async () => {
        studio.answer('artifact.list', () => ({ artifacts: [savedReport()] }) as never);
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => button('Output') !== null);
        const besidePanel = (): boolean => page.host.querySelector('.ade-workspace')!.hasAttribute('data-side-panel');
        expect(besidePanel()).toBe(false);
        await clickOn(button('Output'));
        await until(() => reportRow() !== undefined);
        expect(reportRow()!.textContent).toContain('Atlas');

        await clickOn(reportRow()!);
        await until(() => useProject.getState().current?.projectId === ATLAS.projectId);
        await until(() => useFiles.getState().tabs.some((tab) => JSON.stringify(tab).includes('report')));
    });

    test('a row whose project another window shows opens there and reports no failure', async () => {
        const handed: unknown[][] = [];
        installDesktop({
            machine: machineBridge('none'),
            claimWindow: async (project) => project === null,
            openWindow: (...args) => void handed.push(args.slice(0, 2))
        });
        studio.answer('artifact.list', () => ({ artifacts: [savedReport()] }) as never);
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => button('Output') !== null);
        await clickOn(button('Output'));
        await until(() => reportRow() !== undefined);
        await clickOn(reportRow()!);
        await until(() => handed.length > 0);

        expect(handed).toEqual([[endpointKey(STUDIO, ATLAS.projectId), 'artifact:report']]);
        expect(useProject.getState().current).toBeNull();
        expect(document.body.textContent).not.toContain('could not be opened');
    });

    test('Routines opens over every project, and a new one starts from the project opened last', async () => {
        studio.answer('routine.list', () => ({ routines: [], revs: {}, timeZone: 'UTC' }) as never);
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await openRoutines();
        await until(() => button('New routine', routinesPanel()!) !== null);
        expect(routinesPanel()!.textContent).not.toContain('This project');

        await clickOn(button('New routine', routinesPanel()!));
        await until(() => useRoutineForm.getState().request?.projectId === ATLAS.projectId);
        expect(useRoutineForm.getState().request?.pickProject).toBe(true);
    });
});

describe('the run of a routine on a machine from before Home', () => {
    test('hears from the machine why a block in it cannot be read', async () => {
        const source = '$git = @Query("git.status", {})\n<Summary>{$git.branch}</Summary>';
        const words = `\`\`\`ruimte-ui\n${source}\n\`\`\``;
        const block = compileUiBlock(source, { id: 'state', final: true, querySchemas: { 'git.status': z.object({}) } });
        const said = { kind: 'assistant', id: 'said', turnId: 'turn', createdAt: 1, text: words, streaming: false };
        const run = routineRun('fri', 23, { state: 'done', chatId: 'chat-run' });
        studio.answer('routine.list', () => ({ routines: [routineEntry('morning', 'Morning summary', { runs: [run] })], revs: {}, timeZone: 'UTC' }));
        studio.answer('chat.attach', ({ chatId }) => ({
            info: chatInfoOf(chatId),
            items: [{ ...said, ui: [{ ...block, revision: '1', start: 0, end: words.length }] } as unknown as ChatItem]
        }));
        studio.answer('ui.query', () => ({ state: 'refused' as const, readAt: 1, code: 'refused-query', reason: 'Open this project first.' }));
        const restore = layOutChat();
        try {
            addMachine(studio, STUDIO, 'Studio', ATLAS);
            studio.answersOnly(['routine.list', 'ui.query']);
            await open();
            await act(async () => showRoutineRun({ projectId: ATLAS.projectId, routineId: 'morning', runId: 'fri' }));

            await until(() => document.body.textContent!.includes('Open this project first.'));
            expect(studio.requests('ui.query')[0]).toMatchObject({ chatId: 'chat-run' });
        } finally {
            restore();
        }
    });
});

describe('the projects of the first column', () => {
    test('leave the closed ones out until a person asks for all of them', async () => {
        const closed = { ...projectSummary('project-cedar', 'Cedar', '/work/cedar'), closedAt: JUST_NOW };
        studio.answer('project.list', () => ({ projects: [closed, ATLAS] }));
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        useProjectList.getState().setProjects(STUDIO, [closed, ATLAS]);
        await open();
        await until(() => button('Show all projects') !== null);
        const words = (): string => sectionTitled('Projects')?.textContent ?? '';
        expect(words()).toContain('Atlas');
        expect(words()).not.toContain('Cedar');

        await clickOn(button('Show all projects'));
        expect(words().indexOf('Cedar')).toBeGreaterThan(words().indexOf('Atlas'));
        expect(words()).toContain('closed');
    });
});

describe('an agent on another machine than the one that keeps Home', () => {
    let asked: ChatItem[];

    /* The chat of Attic waits, on what `asked` holds or on a card its machine raised. */
    function atticWaits(items: ChatItem[]): void {
        asked = items;
        const info = chatInfoOf('port', { status: 'needs-you' });
        attic = machineWith(BOREALIS, [chatView('port', 'Port the parser')], () => [info]);
        attic.answer('chat.attach', () => ({ info, items: asked }));
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        addMachine(attic, ATTIC, 'Attic', BOREALIS);
        useHome.setState({ machine: STUDIO });
    }

    async function answerWith(label: string, type: RequestType): Promise<unknown> {
        await until(() => button(label) !== null);
        await clickOn(button(label));
        await until(() => attic.requests(type).length === 1);
        expect(studio.requests(type)).toEqual([]);

        return attic.requests(type)[0];
    }

    async function atticAsks(raise: () => void): Promise<void> {
        atticWaits([]);
        await open();
        await act(async () => raise());
    }

    test('has its permission answered there', async () => {
        atticWaits([APPROVAL]);
        await open();

        expect(await answerWith('Allow', 'chat.approve')).toMatchObject({ chatId: 'port', requestId: 'write', decision: 'allow' });
        expect(useEndpoints.getState().activeId).toBe(STUDIO);
    });

    test('has its question answered there, and an optional one dismissed there', async () => {
        const sample = (label: string): ChatItem => PROMPT_SAMPLES.find((entry) => entry.label === label)!.items[0] as ChatItem;
        atticWaits([sample('Question · Optional')]);
        await open();

        expect(await answerWith('Dismiss', 'chat.dismiss')).toMatchObject({ chatId: 'port', itemId: asked[0]!.id });

        asked = [sample('Question · Single choice')];
        await act(async () => attic.emit('chat.status', { chatId: 'port', info: chatInfoOf('port', { status: 'needs-you' }) }));
        await until(() => sectionTitled('Needs you')?.querySelector('[role="radio"]') != null);
        await clickOn(sectionTitled('Needs you')!.querySelector('[role="radio"]'));
        expect(await answerWith('Answer', 'chat.answer')).toMatchObject({ chatId: 'port' });
    });

    test('has the card about an app answered there', async () => {
        await atticAsks(() => useComputer.getState().setApprovals(ATTIC, [appRequest('port')]));

        expect(await answerWith('Allow this time', 'computer.answer')).toEqual({ requestId: 'app', choice: 'once' });
        useComputer.getState().forget(ATTIC);
    });

    test.each(CARDS)('has its card answered there with %s', async (type, label, payload, raise) => {
        await atticAsks(() => release.push(raise(ATTIC, 'port')));

        expect(await answerWith(label, type)).toEqual(payload);
    });

    test('is opened for a card only its project can review', async () => {
        await atticAsks(() => {
            useProposals.getState().setProposals(ATTIC, [{ ...CARD_TIMES, chatId: 'port', proposalId: 'project', name: 'Parser', reason: 'It grew' }]);
            release.push(() => useProposals.getState().forget(ATTIC));
        });

        await until(() => sectionTitled('Needs you')?.textContent?.includes('Open the session to answer.') === true);
        expect(button('Review…')).toBeNull();
    });
});

describe('an app that runs no machine', () => {
    beforeEach(() => {
        usePulsarAccount.setState({ status: 'signed-out', account: null });
        usePulsarMachines.setState({ machines: null });
    });

    afterEach(() => {
        usePulsarAccount.setState({ status: 'loading', account: null });
        usePulsarMachines.setState({ machines: null });
        useUi.setState({ paletteOpen: false, paletteBrowseFor: 'folder' });
    });

    test('signed out it leads with signing in, and opens nothing yet', async () => {
        await open();

        expect(text()).toContain('Sign in to open your machines from this app.');
        expect(text()).not.toContain('This machine');
        expect(openFolderTile()?.disabled).toBe(true);
    });

    test('a window with a machine of its own does not wait for the account', async () => {
        installDesktop({ machine: machineBridge('local') });
        // A machine behind the pool, so the local row never opens a socket of its own.
        release.push(connectFakeMachine(new FakeMachine()));
        await open();
        await until(() => openFolderTile() !== null);

        expect(openFolderTile()?.disabled).toBe(false);
        expect(text()).not.toContain('from this app');
    });

    test('signed in it lists the machines of the account, and a new chat asks which machine', async () => {
        await open();
        await act(async () => {
            usePulsarAccount.setState({ status: 'signed-in', account: { id: 'account', provider: 'github', login: 'sam' } as unknown as Account });
            usePulsarMachines.setState({ machines: [accountRow('studio', 'Studio'), accountRow('attic', 'Attic')] });
        });
        await until(() => sectionTitled('Machines') !== null);
        expect(sectionTitled('Machines')?.textContent).not.toContain('Studio');

        await clickOn(sectionTitled('Machines')!.querySelector('[aria-expanded]'));
        expect(sectionTitled('Machines')?.textContent).toContain('Studio');
        expect(sectionTitled('Machines')?.textContent).toContain('Attic');
        expect(text()).not.toContain('This machine');

        await clickOn([...sectionTitled('Start')!.querySelectorAll('button')].find((row) => row.textContent?.includes('New chat'))!);
        expect(useUi.getState()).toMatchObject({ paletteBrowseFor: 'chat', paletteOpen: true });
    });

    test('a machine on its first try reads as connecting, and as away only once that failed', async () => {
        studio.connection = { status: 'connecting', attempts: 0, retryAt: null };
        // An id of its own, since a machine that was met before keeps its last page.
        addMachine(studio, 'home-first-try', 'Studio', ATLAS);
        usePulsarAccount.setState({ status: 'signed-in' });
        usePulsarMachines.setState({ machines: [] });
        await open();
        await until(() => sectionTitled('Projects')?.textContent?.includes('Atlas') === true);
        expect(text()).toContain('Connecting to your machines');
        expect(text()).not.toMatch(/not connected/i);

        await act(async () => studio.lose());
        await until(() => text().includes('Studio: Not connected'));
        expect(text()).not.toContain('Connecting to your machines');
        expect(sectionTitled('Projects')?.textContent).toContain('not connected');
    });

    test('keep awake is found nowhere, and neither is the setup in the Help menu', async () => {
        await open();

        expect(searchSettings('keep awake')).toEqual([]);
        expect(searchSettings('keep running')).toEqual([]);
        expect(appCommands(useContributions.getState()).some((command) => command.id.startsWith('keep-awake'))).toBe(false);
        const help = menuModel(menuContext('desktop')).menus.find((menu) => menu.label === 'Help');
        expect(JSON.stringify(help)).not.toContain('onboarding');
    });
});

describe('the page of this device', () => {
    test('names the device it is for', async () => {
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => studio.requests('home.watch').length > 0);

        expect(studio.requests('home.watch')[0]!.device).toEqual({ id: homeDeviceId(), name: expect.stringMatching(/\S/), kind: 'desktop' });
    });

    test('the prompt box has the model and the rest before the first question', async () => {
        studio.answer('home.prepare', () => {
            chats = [chatInfoOf('ready-chat')];

            return changeHome({ next: { projectId: 'chats', chatId: 'ready-chat' } }).next!;
        });
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => button('Add to the message', page.host) !== null);

        expect(studio.requests('home.prepare')).toHaveLength(1);
        expect(studio.requests('chat.send')).toEqual([]);
    });

    test('an example only fills the prompt box, and sending it makes the chat where that failed before', async () => {
        let refuses = true;
        studio.answer('home.prepare', async () => {
            if (refuses) {
                throw new TransportError('provider-not-installed', 'No agent is set up on this machine.');
            }

            return { projectId: 'chats', chatId: 'home-chat' };
        });
        studio.answer('chat.send', () => ({ queued: false }));
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        const question = 'Show what changed in my projects this week';
        await until(() => button(question) !== null);
        await clickOn(button(question));
        const box = (): HTMLElement | null => page.host.querySelector<HTMLElement>('.cm-content');
        await until(() => box()?.textContent === question && box()!.contains(document.activeElement));
        expect(studio.requests('home.prepare')).toHaveLength(1);
        expect(text()).not.toContain('No agent is set up on this machine.');

        await clickOn(button('Send'));
        await until(() => text().includes('That machine has no agent yet. Install one under Settings › Providers.'));
        expect(box()?.textContent).toBe(question);
        expect(studio.requests('chat.send')).toEqual([]);

        refuses = false;
        await clickOn(button('Send'));
        await until(() => studio.requests('chat.send').length === 1);
        expect(studio.requests('chat.send')[0]).toMatchObject({ chatId: 'home-chat', text: question });
    });

    test('a machine without an agent offers to install one instead of taking a question, and takes one once it is there', async () => {
        let installed = false;
        const providers = () => ({ providers: [fakeProvider('claude', 'Claude Code', { installed })] });
        studio.answer('provider.list', providers);
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => text().includes('Install an agent on Studio to ask something here.'));

        expect(page.host.querySelector('.cm-content')).toBeNull();
        expect(sectionTitled('Ask')).toBeNull();
        expect(studio.requests('home.prepare')).toEqual([]);

        await clickOn(button('Install', page.host));
        expect(useUi.getState().settings).toMatchObject({ open: true, section: 'providers' });
        await act(async () => useUi.getState().setSettings({ open: false }));

        installed = true;
        await act(async () => setMachineProviders(STUDIO, providers().providers));
        await until(() => page.host.querySelector('.cm-content') !== null);
        await until(() => studio.requests('home.prepare').length === 1);
        expect(text()).not.toContain('Install an agent');
    });

    test('the only machine without an agent still lets a person manage the Homes of other devices', async () => {
        home = { ...home, devices: [...home.devices, LAPTOP] };
        studio.answer('provider.list', () => ({ providers: [fakeProvider('claude', 'Claude Code', { installed: false })] }));
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => text().includes('Install an agent on Studio to ask something here.'));

        await until(() => button('Studio, options for Home') !== null);
        await clickOn(button('Studio, options for Home'));
        expect(document.body.querySelector('[aria-label="Remove Travel laptop"]')).not.toBeNull();
    });

    test('a machine nobody is logged in on says so over the prompt box', async () => {
        studio.answer('provider.list', () => ({ providers: [fakeProvider('claude', 'Claude Code')] }));
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await act(async () =>
            useProviderAccountsStore.getState().set(STUDIO, {
                accounts: { claude: { kind: 'claude' } },
                statuses: [
                    { id: 'claude', kind: 'claude', state: 'signed-out', email: null, plan: null, organization: null, home: '', message: null, checkedAt: 1 }
                ]
            } as ProviderAccounts)
        );
        await until(() => text().includes('Log in to an agent on Studio to ask something here.'));
        expect(page.host.querySelector('.cm-content')).not.toBeNull();
    });

    test('a person without a project gets questions that need none, and the ways to start stand on screen once', async () => {
        const width = spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1400);

        try {
            studio.answer('project.list', () => ({ projects: [] }));
            studio.answer('project.sidebar', () => ({ projects: [] }));
            addMachine(studio, STUDIO, 'Studio', ATLAS);
            useProjectList.getState().setProjects(STUDIO, []);
            await open();
            await until(() => button('How do I start my first project?') !== null);

            expect(button('Show what changed in my projects this week')).toBeNull();
            expect([...page.host.querySelectorAll('button')].filter((row) => row.textContent?.includes('Open folder'))).toHaveLength(1);

            // Once an agent wrote the page, the first column is the only place left for them.
            await act(async () => void changeHome({ document: pageOf([]) }));
            await until(() => text().includes('Two builds finished'));
            expect(button('Open folder')).not.toBeNull();
        } finally {
            width.mockRestore();
        }
    });

    test('a project on another machine does not count for the examples of this one', async () => {
        studio.answer('project.list', () => ({ projects: [] }));
        studio.answer('project.sidebar', () => ({ projects: [] }));
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        addMachine(attic, ATTIC, 'Attic', BOREALIS);
        useProjectList.getState().setProjects(STUDIO, []);
        useHome.setState({ machine: STUDIO });
        await open();

        await until(() => button('How do I start my first project?') !== null);
        expect(button('Show what changed in my projects this week')).toBeNull();
    });

    /* Sends the first question, on a machine that makes the chat and then fails the question itself with `code`. */
    async function firstQuestionFails(code: string): Promise<() => string> {
        // A chat of its own, since a draft is kept past the test.
        const chatId = `asked-${code}`;
        studio.answer('home.prepare', () => {
            chats = [chatInfoOf(chatId)];

            return changeHome({ next: { projectId: 'chats', chatId } }).next!;
        });
        const fail = async (): Promise<{ queued: boolean }> => {
            throw new TransportError(code, 'The question did not get through');
        };
        studio.answer('chat.send', fail);
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        const question = 'Show what changed in my projects this week';
        await until(() => button(question) !== null);
        await clickOn(button(question));
        await until(() => (button('Send') as HTMLButtonElement | null)?.disabled === false);
        await clickOn(button('Send'));
        await until(() => text().includes('The question did not get through'));
        await until(() => useChats.getState().byKey[endpointKey(STUDIO, chatId)]?.info !== undefined);

        return () => EditorView.findFromDOM(page.host.querySelector<HTMLElement>('.cm-content')!)!.state.doc.toString();
    }

    test('a first question the machine refused stands in the box of the new chat, with the reason', async () => {
        const box = await firstQuestionFails('chat-busy');
        await until(() => box() === 'Show what changed in my projects this week');

        expect(questionOf(STUDIO).draft).toBe('');
        expect(text()).toContain('The question did not get through');
    });

    test('a first question that went unanswered may have arrived, so it is not offered again', async () => {
        const box = await firstQuestionFails('timeout');

        expect(box()).toBe('');
        expect(questionOf(STUDIO).draft).toBe('');
        expect(text()).toContain('The question did not get through');
    });

    test('a change of the page brings its new cards and leaves the others as they stood', async () => {
        home = { ...home, document: pageOf([cardOf('merged', 'Merged today', 'Three changes landed.'), cardOf('builds', 'Builds', 'All green.')]) };
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => text().includes('Three changes landed.') && text().includes('All green.'));
        expect(text()).toContain('Two builds finished');

        await clickOn(button('Collapse', sectionTitled('Merged today')!) ?? sectionTitled('Merged today')!.querySelector('button[aria-expanded]'));
        await until(() => !text().includes('Three changes landed.'));
        const builds = sectionTitled('Builds');

        const next = pageOf(
            [cardOf('merged', 'Merged today', 'Four changes landed.', { revision: '2' }), home.document.cards[1]!, cardOf('later', 'Later', 'Ship it.')],
            2
        );
        await act(async () => studio.emit('home.changed', { ...home, document: next }));
        await until(() => text().includes('Ship it.'));

        expect(text()).not.toContain('Four changes landed.');
        expect(sectionTitled('Builds')).toBe(builds);
    });

    test('a card shows its title while its agent still writes it, and then what it says', async () => {
        home = { ...home, document: pageOf([cardOf('news', 'The news', '', { pending: true })]) };
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => sectionTitled('The news')?.querySelector('[aria-busy]') !== null);

        await act(async () => studio.emit('home.changed', { ...home, document: pageOf([cardOf('news', 'It snows', 'All day.', { revision: '2' })], 2) }));
        await until(() => text().includes('All day.'));

        expect(sectionTitled('It snows')?.querySelector('[aria-busy]')).toBeNull();
    });

    test('a row of a table opens the page it is about', async () => {
        const rows = [{ project: 'Atlas', number: 41, title: 'Draw the start page', url: 'https://code.example/atlas/41' }];
        home = {
            ...home,
            document: pageOf([
                cardOf('pulls', 'Pulls', `<Table rows={${JSON.stringify(rows)}}><Column key="project"/><Column key="number"/><Column key="title"/></Table>`)
            ])
        };
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        const opened: string[] = [];
        installDesktop({ machine: machineBridge('none'), openExternal: async (url: string) => void opened.push(url) });

        await open();
        await until(() => sectionTitled('Pulls')?.textContent?.includes('#41') === true);
        expect([...sectionTitled('Pulls')!.querySelectorAll('th')].map((head) => head.textContent)).toEqual(['Project', 'Number', 'Title']);

        await clickOn(button('Draw the start page', sectionTitled('Pulls')!));
        expect(opened).toEqual(['https://code.example/atlas/41']);
    });

    test('a choice goes to the machine with the card, its revision and this device', async () => {
        home = { ...home, document: pageOf([cardOf('decide', 'Decide', '<Choices><Choice>Release now</Choice><Choice>Wait</Choice></Choices>')]) };
        studio.answer('home.choose', () => ({ queued: false }));
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => button('Release now') !== null);
        await clickOn(button('Release now'));
        await until(() => studio.requests('home.choose').length === 1);

        expect(studio.requests('home.choose')[0]).toMatchObject({ deviceId: homeDeviceId(), cardId: 'decide', revision: '1', choiceId: expect.any(String) });
    });

    test('a choice that was sent stays sent when its card folds, and Home opens again', async () => {
        home = { ...home, document: pageOf([cardOf('once', 'Decide once', '<Choices><Choice>Ship it</Choice><Choice>Hold it</Choice></Choices>')]) };
        studio.answer('home.choose', () => ({ queued: false }));
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => button('Ship it') !== null);
        await clickOn(button('Ship it'));
        await until(() => studio.requests('home.choose').length === 1);

        const fold = (): HTMLElement => sectionTitled('Decide once')!.querySelector<HTMLElement>('button[aria-expanded]')!;
        const hold = (): HTMLButtonElement | undefined =>
            [...sectionTitled('Decide once')!.querySelectorAll('button')].find((row) => row.textContent?.includes('Hold it'));
        await clickOn(fold());
        await until(() => hold() === undefined);
        await clickOn(fold());
        await until(() => text().includes('Hold it'));
        await clickOn(hold() ?? null);

        await page.unmount();
        await open();
        await until(() => text().includes('Hold it'));
        await clickOn(hold() ?? null);
        expect(studio.requests('home.choose')).toHaveLength(1);
    });

    test('a choice over live data names the reading a person saw', async () => {
        const live = '$git = @Query("git.status", {})\n<Choices><Choice context={$git.branch}>Merge it</Choice></Choices>';
        home = { ...home, document: pageOf([cardOf('merge', 'Merge', live, { projectId: ATLAS.projectId })]) };
        studio.answer('home.query', () => ({ state: 'fresh' as const, value: { branch: 'main' }, readAt: 1, readId: 'read-1' }));
        studio.answer('home.choose', () => ({ queued: false }));
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => studio.requests('home.query').length > 0);
        const choice = (): HTMLButtonElement | undefined =>
            [...sectionTitled('Merge')!.querySelectorAll('button')].find((row) => row.textContent === 'Merge itmain');
        await until(() => choice()?.disabled === false);
        expect(sectionTitled('Merge')?.textContent).toContain('Atlas');
        await clickOn(choice()!);
        await until(() => studio.requests('home.choose').length === 1);

        const asked = studio.requests('home.query')[0]!;
        expect(asked).toMatchObject({ deviceId: homeDeviceId(), cardId: 'merge', revision: '1' });
        expect(studio.requests('home.choose')[0]).toMatchObject({ reads: { [asked.query]: 'read-1' } });
    });

    /* Types in the prompt box of the page. */
    async function type(words: string): Promise<void> {
        await act(async () => {
            const editor = EditorView.findFromDOM(page.host.querySelector<HTMLElement>('.cm-content')!)!;
            editor.dispatch(editor.state.replaceSelection(words), { userEvent: 'input.type' });
        });
    }

    function boxText(): string {
        return EditorView.findFromDOM(page.host.querySelector<HTMLElement>('.cm-content')!)!.state.doc.toString();
    }

    /* A Home with an answer in the chat `said-<name>` and the empty chat `next-<name>` for the next question. */
    function answered(name: string): { last: string; next: string } {
        const [last, next] = [`said-${name}`, `next-${name}`];
        home = { ...home, chat: { projectId: 'chats', chatId: last }, next: { projectId: 'chats', chatId: next } };
        chats = [chatInfoOf(last), chatInfoOf(next)];
        studio.answer('chat.attach', ({ chatId }) => ({
            info: chats.find((info) => info.chatId === chatId) ?? chatInfoOf(chatId),
            items:
                chatId === last
                    ? [
                          { kind: 'user', id: `asked-${name}`, createdAt: JUST_NOW - 1, text: 'What is out?' } as unknown as ChatItem,
                          {
                              kind: 'assistant',
                              id: 'said',
                              createdAt: JUST_NOW,
                              text: 'The page now lists your releases.',
                              streaming: false
                          } as unknown as ChatItem
                      ]
                    : []
        }));
        studio.answer('chat.send', () => ({ queued: false }));

        return { last, next };
    }

    const panel = (): HTMLElement | null => page.host.querySelector('[aria-label="Latest answer"]');

    test('a next question goes to a chat of its own while the last one is folded', async () => {
        const { next } = answered('own');
        studio.answer('home.prepare', () => home.next!);
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => text().includes('What is out?'));
        expect(text()).not.toContain('The page now lists your releases.');
        await until(() => button('Add to the message', page.host) !== null);
        await type('Add my reviews');
        await clickOn(button('Send'));
        await until(() => studio.requests('chat.send').length === 1);

        expect(studio.sent.map(({ type: sent }) => sent).filter((sent) => sent.startsWith('home.p') || sent === 'chat.send')).toEqual([
            'home.prepare',
            'chat.send'
        ]);
        expect(studio.requests('chat.send')[0]).toMatchObject({ chatId: next, text: 'Add my reviews' });
    });

    test('an open answer is followed up in its own chat, and folds when the person goes on with the page', async () => {
        const { last } = answered('follow');
        studio.answer('home.start', () => home.chat!);
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => text().includes('What is out?') && button('Add to the message', page.host) !== null);
        await clickOn([...page.host.querySelectorAll('button')].find((found) => found.textContent?.includes('What is out?'))!);
        await until(() => panel()?.textContent?.includes('The page now lists your releases.') === true);
        await until(() => studio.requests('chat.attach').some(({ chatId }) => chatId === last) && button('Add to the message', page.host) !== null);
        await type('Since when?');
        await clickOn(button('Send'));
        await until(() => studio.requests('chat.send').length === 1);
        expect(studio.requests('chat.send')[0]).toMatchObject({ chatId: last, text: 'Since when?' });

        await clickOn(button('Keep on Home', panel()!));
        await until(() => studio.requests('chat.send').length === 2);
        expect(studio.requests('chat.send')[1]).toMatchObject({ chatId: last, text: 'Keep this answer on Home as a card.' });

        await clickOn(page.host.querySelector('[data-home-page] [data-columns]')!);
        await until(() => panel() === null);
        expect(text()).toContain('What is out?');
    });

    test('a follow-up stays in the box when another window asked something since', async () => {
        answered('other');
        studio.answer('home.start', () => ({ projectId: 'chats', chatId: 'asked-elsewhere' }));
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => text().includes('What is out?') && button('Add to the message', page.host) !== null);
        await clickOn([...page.host.querySelectorAll('button')].find((found) => found.textContent?.includes('What is out?'))!);
        await until(() => panel() !== null && button('Add to the message', page.host) !== null);
        await type('Make that change');
        await clickOn(button('Send'));

        await until(() => text().includes('This just changed.'));
        expect(studio.requests('chat.send')).toEqual([]);
        await until(() => boxText() === 'Make that change');
    });

    test('the prompt box opens at the focus and hands it to the box of the next question', async () => {
        answered('focus');
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => button('Add to the message', page.host) !== null);
        const editor = (): HTMLElement => page.host.querySelector<HTMLElement>('.cm-content')!;
        const folded = (): boolean => editor().closest('[data-collapsed]') !== null;
        expect(folded()).toBe(true);
        expect(editor().contains(document.activeElement)).toBe(false);

        const first = editor();
        await act(async () => first.focus());
        expect(folded()).toBe(false);

        await act(async () => {
            chats = [...chats, chatInfoOf('after-focus')];
            changeHome({ next: { projectId: 'chats', chatId: 'after-focus' } });
        });
        await until(() => editor() !== null && editor() !== first);
        expect(editor().contains(document.activeElement)).toBe(true);
        expect(folded()).toBe(false);

        await act(async () => (document.activeElement as HTMLElement).blur());
        expect(folded()).toBe(true);
    });

    test('what is typed while the last question took its chat waits in the box of the next one', async () => {
        const { next } = answered('typed');
        const ready = Promise.withResolvers<void>();
        studio.answer('home.prepare', async () => {
            if (home.next != null) {
                return home.next;
            }

            await ready.promise;
            chats = [...chats, chatInfoOf('after-typed')];

            return changeHome({ next: { projectId: 'chats', chatId: 'after-typed' } }).next!;
        });
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => button('Add to the message', page.host) !== null);

        await act(async () => changeHome({ chat: { projectId: 'chats', chatId: next }, next: null }));
        await until(() => studio.requests('home.prepare').length === 1);
        // The controls stay while the next chat is made.
        expect(button('Add to the message', page.host)).not.toBeNull();
        await type('And my reviews');
        await act(async () => ready.resolve());

        await until(() => studio.requests('chat.attach').some(({ chatId }) => chatId === 'after-typed') && boxText() === 'And my reviews');
        await clickOn(button('Send'));
        await until(() => studio.requests('chat.send').length === 1);
        expect(studio.requests('chat.send')[0]).toMatchObject({ chatId: 'after-typed', text: 'And my reviews' });
    });

    test('the box of the last chat lets go of its follow-up while the next chat is not read yet', async () => {
        const { next } = answered('unread');
        const read = Promise.withResolvers<void>();
        const attach = { info: chatInfoOf(next), items: [] };
        const answer = {
            info: chats[0]!,
            items: [
                { kind: 'user', id: 'asked-unread', createdAt: JUST_NOW - 1, text: 'What is out?' } as unknown as ChatItem,
                { kind: 'assistant', id: 'said', createdAt: JUST_NOW, text: 'Two releases.', streaming: false } as unknown as ChatItem
            ]
        };
        chats = [chats[0]!];
        studio.answer('chat.attach', async ({ chatId }) => {
            if (chatId === next) {
                await read.promise;

                return attach;
            }

            return answer;
        });
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => text().includes('What is out?'));
        await clickOn([...page.host.querySelectorAll('button')].find((found) => found.textContent?.includes('What is out?'))!);
        await until(() => panel() !== null && text().includes('Ask a follow-up'));
        await clickOn(button('Close', panel()!));

        await until(() => panel() === null);
        expect(text()).not.toContain('Ask a follow-up');
        await act(async () => read.resolve());
        await until(() => useChats.getState().byKey[endpointKey(STUDIO, next)]?.info !== undefined);
        expect(text()).toContain('Ask something or change Home');
    });

    test('Continue goes on in the chat that was stopped, also while there is no next one', async () => {
        const { last } = answered('stopped');
        home = { ...home, next: null };
        studio.answer('home.prepare', () => Promise.reject(new TransportError('chat-busy', 'Not now')));
        studio.answer('home.start', () => home.chat!);
        studio.answer('chat.attach', () => ({
            info: chats[0]!,
            items: [
                { kind: 'turn', id: 'turn-1', turnId: 'turn-1', createdAt: 1, endedAt: 3, state: 'aborted' } as unknown as ChatItem,
                { kind: 'user', id: 'asked-stopped', turnId: 'turn-1', createdAt: 2, text: 'What is out?' } as unknown as ChatItem
            ]
        }));
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => button('Continue', page.host) !== null);
        await clickOn(button('Continue', page.host));
        await until(() => studio.requests('chat.send').length === 1);

        expect(studio.requests('chat.send')[0]).toMatchObject({ chatId: last, text: 'Continue.' });
    });

    test('Continue is refused when another question took the place of the stopped one, and asks nothing new', async () => {
        const { last } = answered('replaced');
        const read = Promise.withResolvers<void>();
        home = { ...home, next: null };
        studio.answer('home.prepare', () => Promise.reject(new TransportError('chat-busy', 'Not now')));
        studio.answer('home.start', () => home.chat!);
        studio.answer('chat.attach', async ({ chatId }) => {
            if (chatId !== last) {
                await read.promise;
            }

            return {
                info: chatInfoOf(chatId),
                items: [
                    { kind: 'turn', id: 'turn-1', turnId: 'turn-1', createdAt: 1, endedAt: 3, state: 'aborted' } as unknown as ChatItem,
                    { kind: 'user', id: 'asked-replaced', turnId: 'turn-1', createdAt: 2, text: 'What is out?' } as unknown as ChatItem
                ]
            };
        });
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => button('Continue', page.host) !== null);
        await act(async () => changeHome({ chat: { projectId: 'chats', chatId: 'asked-elsewhere' } }));
        await clickOn(button('Continue', page.host));

        await until(() => text().includes('This just changed.'));
        expect(studio.requests('chat.send')).toEqual([]);
        await act(async () => read.resolve());
    });

    test('a command of the CLI is a question of its own, also while the box still shows the last chat', async () => {
        const { last, next } = answered('command');
        home = { ...home, next: null };
        chats = [chatInfoOf(last, { slashCommands: ['review'] })];
        studio.answer('home.prepare', () => ({ projectId: 'chats', chatId: next }));
        studio.answer('home.start', () => home.chat!);
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => button('Add to the message', page.host) !== null);
        await type('/review');
        await clickOn(button('Send'));
        await until(() => studio.requests('chat.send').length === 1);

        expect(studio.requests('chat.send')[0]).toMatchObject({ chatId: next, text: '/review' });
    });

    test('a long answer finds its question in the pages before the one the chat opens with', async () => {
        const { last } = answered('long');
        const said = { kind: 'assistant', id: 'said', createdAt: JUST_NOW, text: 'The page now lists your releases.', streaming: false };
        studio.answer('chat.attach', ({ chatId }) => ({
            info: chats.find((info) => info.chatId === chatId) ?? chatInfoOf(chatId),
            items: chatId === last ? [said as unknown as ChatItem] : [],
            ...(chatId === last ? { history: { start: 2, cursor: 'second' } } : {})
        }));
        studio.answer('chat.history', ({ cursor }) =>
            cursor === 'second'
                ? { items: [{ ...said, id: 'step', text: 'Reading.' } as unknown as ChatItem], history: { start: 1, cursor: 'first' } }
                : {
                      items: [{ kind: 'user', id: 'asked-long', createdAt: JUST_NOW - 1, text: 'What is out?' } as unknown as ChatItem],
                      history: { start: 0, cursor: null }
                  }
        );
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => text().includes('What is out?'));

        expect(studio.requests('chat.history').map(({ cursor }) => cursor)).toEqual(['second', 'first']);
    });

    test('a choice in an answer waits until the reply is done', async () => {
        const { last } = answered('choosing');
        const source = '<Choices><Choice>Ship it</Choice><Choice>Hold it</Choice></Choices>';
        const text = `\`\`\`ruimte-ui\n${source}\n\`\`\`\n\nBoth are`;
        const written = { ...compileUiBlock(source, { id: 'pick', final: true }), start: 0, end: text.indexOf('\n\nBoth') };
        const said = { kind: 'assistant', id: 'said', createdAt: JUST_NOW, turnId: 'turn', text, streaming: true, ui: [written] };
        const question = { kind: 'user', id: 'asked-choosing', createdAt: JUST_NOW - 1, text: 'Ship or hold?' };
        studio.answer('chat.attach', ({ chatId }) => ({
            info: chats.find((info) => info.chatId === chatId) ?? chatInfoOf(chatId),
            items: chatId === last ? ([question, said] as unknown as ChatItem[]) : []
        }));
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => page.host.textContent!.includes('Ship or hold?'));
        await clickOn([...page.host.querySelectorAll('button')].find((entry) => entry.textContent?.includes('Ship or hold?'))!);
        const ship = (): HTMLButtonElement | undefined => [...page.host.querySelectorAll('button')].find((entry) => entry.textContent?.includes('Ship it'));
        await until(() => ship() !== undefined);
        const isOff = (): boolean => ship()!.disabled || ship()!.getAttribute('aria-disabled') === 'true';
        expect(isOff()).toBe(true);

        const item = { ...said, streaming: false, ui: [{ ...written, revision: 'final' }] } as unknown as ChatItem;
        await act(async () => studio.emit('chat.event', { chatId: last, event: { type: 'item', item }, seq: 1 }));
        await until(() => !isOff());
    });

    test('a question in the whole conversation goes on in it', async () => {
        const { last } = answered('whole');
        studio.answer('home.start', () => home.chat!);
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => text().includes('What is out?'));
        await act(async () => conversationDialog.set(true));
        const editor = (): HTMLElement | null => document.body.querySelector<HTMLElement>('[role="dialog"] .cm-content');
        await until(() => editor() !== null);
        await act(async () => {
            const view = EditorView.findFromDOM(editor()!)!;
            view.dispatch(view.state.replaceSelection('Why those?'), { userEvent: 'input.type' });
        });
        await clickOn(button('Send', document.body.querySelector('[role="dialog"]')!));
        await until(() => studio.requests('chat.send').length === 1);

        expect(studio.requests('chat.send')[0]).toMatchObject({ chatId: last, text: 'Why those?' });
        await act(async () => conversationDialog.set(false));
    });

    test('a browser page in the whole conversation opens large', async () => {
        const { last } = answered('browser');
        const restore = layOutChat();
        const run = {
            kind: 'tool',
            id: 'run',
            createdAt: JUST_NOW,
            turnId: null,
            toolUseId: 'run',
            name: 'mcp__ruimte__browser_run',
            input: { url: 'http://localhost:3000/login' },
            output: 'session\ts1\thttp://localhost:3000/login\npage\tchrome\tdone\t0/0\tSign in',
            state: 'done',
            parentToolUseId: null
        } as unknown as ChatItem;
        studio.answer('chat.attach', ({ chatId }) => ({ info: chatInfoOf(chatId), items: chatId === last ? [run] : [] }));

        try {
            addMachine(studio, STUDIO, 'Studio', ATLAS);
            await open();
            await until(() => studio.requests('chat.attach').some(({ chatId }) => chatId === last));
            await act(async () => conversationDialog.set(true));
            const thumbnail = (): HTMLElement | null => button('Show Chrome larger', document.body);
            await until(() => thumbnail() !== null);
            await clickOn(thumbnail());
            await until(() => document.querySelectorAll('[role="dialog"]').length === 2);
            expect([...document.querySelectorAll('[role="dialog"]')].at(-1)!.textContent).toContain('localhost:3000/login');
            await act(async () => {
                browserRunDialog.set(null);
                conversationDialog.set(false);
            });
        } finally {
            restore();
        }
    });

    test('the window of an app in the whole conversation opens large', async () => {
        const { last } = answered('app');
        const restore = layOutChat();
        const run = {
            kind: 'tool',
            id: 'run',
            createdAt: JUST_NOW,
            turnId: null,
            toolUseId: 'run',
            name: 'mcp__ruimte__computer_state',
            input: { app: 'Mail' },
            output: 'app\tMail\tcom.apple.mail\t812',
            state: 'done',
            parentToolUseId: null
        } as unknown as ChatItem;
        const app = { bundleId: 'com.apple.mail', name: 'Mail' };
        studio.answer('chat.attach', ({ chatId }) => ({ info: chatInfoOf(chatId), items: chatId === last ? [run] : [] }));
        studio.answer('computer.icon', () => ({ image: null }));
        studio.answer('computer.frame', () => ({
            locked: false,
            picture: { image: 'AAAA', stamp: 'a1', width: 1280, height: 800, scale: 2, title: 'Inbox', cursor: null, still: false }
        }));

        try {
            addMachine(studio, STUDIO, 'Studio', ATLAS);
            await open();
            await until(() => studio.requests('chat.attach').some(({ chatId }) => chatId === last));
            await act(async () => {
                useComputer.getState().setStatus(STUDIO, {
                    enabled: true,
                    present: true,
                    running: true,
                    accessibility: true,
                    screenRecording: true,
                    sessions: [{ nodeId: last, mode: 'running', app }]
                });
                conversationDialog.set(true);
            });
            const thumbnail = (): HTMLElement | null => document.body.querySelector('button[aria-label="Show larger"]:not(:disabled)');
            await until(() => thumbnail() !== null);
            await clickOn(thumbnail());
            await until(() => document.querySelectorAll('[role="dialog"]').length === 2);
            expect([...document.querySelectorAll('[role="dialog"]')].at(-1)!.textContent).toContain('Inbox');
            await act(async () => {
                computerPictureDialog.set(null);
                conversationDialog.set(false);
            });
        } finally {
            await act(async () => useComputer.getState().forget(STUDIO));
            restore();
        }
    });

    test('a question that runs is stopped over the box, which already takes the next one', async () => {
        const { last } = answered('busy');
        chats = [chatInfoOf(last, { status: 'running', activeTurnId: 'turn-1' }), chats[1]!];
        studio.answer('chat.attach', ({ chatId }) => ({
            info: chats.find((info) => info.chatId === chatId)!,
            items: chatId === last ? [{ kind: 'user', id: 'asked-busy', createdAt: JUST_NOW, text: 'What is out?' } as unknown as ChatItem] : []
        }));
        studio.answer('chat.cancel', () => ({}));
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => text().includes('Working…'));
        await clickOn(button('Stop', page.host));
        await until(() => studio.requests('chat.cancel').length === 1);

        expect(studio.requests('chat.cancel')[0]).toMatchObject({ chatId: last });
        expect(button('Send', page.host)).not.toBeNull();
    });

    test('an answer a person put away stays away when Home opens again', async () => {
        home = { ...home, chat: { projectId: 'chats', chatId: 'quiet-chat' } };
        chats = [chatInfoOf('quiet-chat')];
        studio.answer('chat.attach', () => ({
            info: chatInfoOf('quiet-chat'),
            items: [
                { kind: 'user', id: 'asked-quiet', createdAt: JUST_NOW - 1, text: 'What broke?' } as unknown as ChatItem,
                { kind: 'assistant', id: 'told', createdAt: JUST_NOW, text: 'Nothing broke tonight.', streaming: false } as unknown as ChatItem
            ]
        }));
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => text().includes('What broke?'));
        await clickOn(button('Close', page.host));
        await until(() => !text().includes('What broke?'));

        await page.unmount();
        reloadAnswerStandings();
        await open();
        await until(() => page.host.querySelector('.cm-content') !== null);
        await until(() => useChats.getState().byKey[endpointKey(STUDIO, 'quiet-chat')]?.items.told !== undefined);
        expect(text()).not.toContain('What broke?');
    });

    test('words keep the space beside a tag, and get none before a comma', async () => {
        home = { ...home, document: pageOf([cardOf('words', 'Words', 'The build is <Tag>red</Tag>, so look at it.')]) };
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => sectionTitled('Words')?.textContent?.includes('so look at it.') === true);

        expect(sectionTitled('Words')?.textContent).toContain('The build is red, so look at it.');
    });

    test('the heading of a named chat tells when it was written, not when a card changed since', async () => {
        const document = pageOf([cardOf('builds', 'Builds', 'All green.')]);
        home = {
            ...home,
            document: {
                ...document,
                updatedAt: Date.UTC(2020, 7, 20, 12),
                heading: { ...document.heading!, at: Date.UTC(2020, 2, 10, 12) }
            }
        };
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => text().includes('Two builds finished'));

        expect(page.host.querySelector('header:has(h1)')?.textContent).toContain('Morning report, Mar 10');
    });

    test('the heading of the Home chat is its title alone', async () => {
        home = { ...home, document: { ...pageOf([cardOf('builds', 'Builds', 'All green.')]), heading: { title: 'Two builds finished' } } };
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => text().includes('Two builds finished'));

        expect(page.host.querySelector('header:has(h1)')?.textContent).toBe('Two builds finished');
    });

    test('an approval of the last question is answered at the prompt box and not in Needs you as well', async () => {
        home = { ...home, chat: { projectId: 'chats', chatId: 'home-chat' }, next: { projectId: 'chats', chatId: 'home-next' } };
        chats = [waiting('home-chat'), chatInfoOf('home-next')];
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => button('Allow') !== null);
        expect(sectionTitled('Needs you')).toBeNull();

        await clickOn(button('Allow'));
        await until(() => studio.requests('chat.approve').length === 1);
        expect(studio.requests('chat.approve')[0]).toMatchObject({ chatId: 'home-chat' });
    });

    test('a machine that goes away keeps its last page on screen', async () => {
        home = { ...home, document: pageOf([cardOf('builds', 'Builds', 'All green.')]) };
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => text().includes('All green.'));
        await act(async () => studio.lose());

        await until(() => text().includes('Not connected'));
        expect(text()).toContain('All green.');
    });

    test('a machine from before Home says it needs an update, beside a first column that works', async () => {
        studio.answersOnly(['chat.list', 'project.list', 'project.sidebar', 'endpoint.info']);
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();

        await until(() => text().includes('Update Studio to use Home there.'));
        expect(studio.requests('home.watch')).toEqual([]);
        expect(sectionTitled('Projects')?.textContent).toContain('Atlas');
    });
});

describe('a chat of Home that asks the person something', () => {
    const last = { projectId: 'chats', chatId: 'home-last' };
    const next = { projectId: 'chats', chatId: 'home-next' };
    const left = { projectId: 'chats', chatId: 'home-left' };

    function dock(): HTMLElement {
        return page.host.querySelector<HTMLElement>('[data-home-dock]')!;
    }

    /* Home with an earlier question still at work behind the last one. */
    async function openWith(...infos: ChatInfo[]): Promise<void> {
        home = { ...home, chat: last, next, leaving: [left] };
        chats = [last, next, left].map(({ chatId }) => infos.find((info) => info.chatId === chatId) ?? chatInfoOf(chatId, { status: 'running' }));
        chats.push(...infos.filter((info) => !chats.includes(info)));
        studio.answer('chat.attach', ({ chatId }) => {
            const info = chats.find((known) => known.chatId === chatId) ?? chatInfoOf(chatId);

            return { info, seq: 7, items: info.requests === undefined ? [] : [APPROVAL] };
        });
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => dock().querySelector('.cm-content') !== null);
    }

    function requestsOf(type: RequestType): unknown[] {
        return studio.requests(type);
    }

    test('one a later question took the place of is answered in Needs you, and leaves it after', async () => {
        await openWith({ ...waiting(left.chatId), suggestedTitle: 'Clean up the branches' });
        await until(() => button('Allow') !== null);

        expect(sectionTitled('Needs you')?.textContent).toContain('Clean up the branches');
        expect(button('Allow', dock())).toBeNull();
        expect(button('Open session')).toBeNull();

        await clickOn(button('Allow', sectionTitled('Needs you')!));
        await until(() => requestsOf('chat.approve').length === 1);
        expect(requestsOf('chat.approve')[0]).toMatchObject({ chatId: left.chatId, decision: 'allow' });

        await act(async () => studio.emit('chat.status', { chatId: left.chatId, info: chatInfoOf(left.chatId, { status: 'running' }) }));
        expect(sectionTitled('Needs you')).toBeNull();
    });

    test.each(CARDS)('one a later question took the place of has its card answered in Needs you with %s', async (type, label, payload, raise) => {
        studio.answer(type, () => ({ accepted: true }) as never);
        await openWith(chatInfoOf(left.chatId, { status: 'needs-you' }));
        await act(async () => void release.push(raise(STUDIO, left.chatId)));
        await until(() => button(label, sectionTitled('Needs you')!) !== null);

        expect(sectionTitled('Needs you')?.textContent).toContain('Earlier question');
        await clickOn(button(label, sectionTitled('Needs you')!));
        await until(() => requestsOf(type).length === 1);
        expect(requestsOf(type)[0]).toEqual(payload);
    });

    /* A chat at rest whose tasks wait for the person. */
    function holding(chatId: string, patch: Partial<ChatInfo> = {}): ChatInfo {
        const queue = ['Update the changelog', 'Tag the release'].map((text, i) => ({ id: `task-${i}`, text, createdAt: i }));

        return chatInfoOf(chatId, { queue, queuePaused: true, ...patch });
    }

    /*
     * What the machine does with the queue of a chat, told to every client one step at a time and in the order of
     * `ChatCore`: a turn is over before anything holds the queue.
     */
    function changeChat(chatId: string, ...steps: Partial<ChatInfo>[]): void {
        for (const step of steps) {
            chats = chats.map((info) => (info.chatId === chatId ? { ...info, ...step } : info));
            studio.emit('chat.status', { chatId, info: chats.find((info) => info.chatId === chatId)! });
        }
    }

    /* The queue goes on with its first task. */
    function goOn(chatId: string): void {
        const { queue = [] } = chats.find((info) => info.chatId === chatId)!;
        const lifted = { queueAsked: undefined, queueStops: undefined };
        changeChat(chatId, lifted, { queuePaused: false }, { queue: queue.slice(1) }, { status: 'running', activeTurnId: 'next' });
    }

    function unqueue(chatId: string, messageId: string): void {
        const { queue = [] } = chats.find((info) => info.chatId === chatId)!;
        const left = queue.filter(({ id }) => id !== messageId);
        changeChat(chatId, { queue: left, ...(left.length > 0 ? {} : { queueAsked: undefined, queueStops: undefined }) });
    }

    test('one that asked something and holds tasks shows both, and goes on with them', async () => {
        await openWith(holding(left.chatId, { status: 'running', activeTurnId: 'turn', queuePaused: false }));
        expect(sectionTitled('Needs you')).toBeNull();
        studio.answer('chat.attach', ({ chatId }) => ({
            info: chats.find((info) => info.chatId === chatId)!,
            seq: 7,
            items: [
                {
                    kind: 'assistant',
                    id: 'said',
                    createdAt: 1,
                    turnId: 'turn',
                    text: 'The notes are ready.\n\nShall I publish them?',
                    streaming: false
                } as ChatItem
            ]
        }));
        await act(async () => changeChat(left.chatId, { status: 'idle', activeTurnId: null }, { queueAsked: { turnId: 'turn' } }, { queuePaused: true }));
        await until(() => sectionTitled('Needs you')?.textContent?.includes('Shall I publish them?') === true);

        const card = sectionTitled('Needs you')!;
        expect(card.textContent).toContain('2 tasks wait');
        expect(card.textContent).toContain('Update the changelog');
        expect(card.textContent).not.toContain('The notes are ready.');

        studio.answer('chat.stopQueue', ({ chatId }) => {
            goOn(chatId);

            return {};
        });
        await clickOn(button('Continue', card));
        await until(() => sectionTitled('Needs you') === null);
        expect(requestsOf('chat.stopQueue')).toEqual([{ chatId: left.chatId, stops: false, seq: 7 }]);
        // At rest for a while it left the memory of its machine, which then refuses both.
        expect(studio.chatsMade().map(({ chatId }) => chatId)).toContain(left.chatId);
    });

    test('the choices its question offers stand on the card', async () => {
        const source = '<Choices><Choice>Ship it</Choice><Choice>Hold it</Choice></Choices>';
        const before = 'Ship or hold?\n\n';
        const text = `${before}\`\`\`ruimte-ui\n${source}\n\`\`\``;
        const ui = [{ ...compileUiBlock(source, { id: 'pick', final: true }), start: before.length, end: text.length }];
        const said = { kind: 'assistant', id: 'said', createdAt: 1, turnId: 'turn', text, streaming: false, ui } as unknown as ChatItem;
        await openWith(holding(left.chatId, { queueAsked: { turnId: 'turn' } }));
        studio.answer('chat.attach', ({ chatId }) => ({ info: chats.find((info) => info.chatId === chatId)!, seq: 7, items: [said] }));
        await act(async () => changeChat(left.chatId, { queueStops: true }));

        await until(() => sectionTitled('Needs you')?.textContent?.includes('Ship it') === true);
        expect(sectionTitled('Needs you')?.textContent).toContain('Ship or hold?');
        expect(sectionTitled('Needs you')?.textContent).toContain('Hold it');
    });

    test.each([
        [['staging'], ['chat.sendNow staging']],
        [
            ['staging', 'quietly'],
            ['chat.stopQueue true', 'chat.sendNow staging']
        ]
    ])('messages the agent never got go out before the tasks behind them: %j', async (missed, expected) => {
        const [task] = holding(left.chatId).queue!;
        const queue = [...missed.map((id, i) => ({ id, text: `Use ${id}`, createdAt: i, steering: true, undelivered: 'unsent' as const })), task!];
        const sent: string[] = [];

        studio.answer('chat.stopQueue', ({ stops }) => {
            sent.push(`chat.stopQueue ${stops}`);

            return {};
        });

        studio.answer('chat.sendNow', ({ messageId }) => {
            sent.push(`chat.sendNow ${messageId}`);

            return {};
        });
        await openWith(holding(left.chatId, { queue }));
        await until(() => button('Continue')?.hasAttribute('disabled') === false);

        await clickOn(button('Continue'));
        await until(() => sent.length === expected.length);
        expect(sent).toEqual(expected);
    });

    test('the tasks of one the person paused can be removed', async () => {
        studio.answer('chat.unqueue', ({ chatId, messageId }) => {
            unqueue(chatId, messageId);

            return { message: { id: messageId, text: '', createdAt: 1 } };
        });
        await openWith(holding(left.chatId, { queueStops: true }));
        await until(() => button('Remove tasks') !== null);

        await clickOn(button('Remove tasks'));
        await until(() => sectionTitled('Needs you') === null);
        expect(requestsOf('chat.unqueue')).toEqual(['task-0', 'task-1'].map((messageId) => ({ chatId: left.chatId, messageId })));
    });

    test('the tasks are those of the question itself while an agent it gave a task to asks something snoozed', async () => {
        const task = taskOf('dig', { projectId: 'chats', parentId: left.chatId, childId: 'digger' });
        useTasks.setState({ byEndpoint: { [STUDIO]: { [task.id]: task } } });
        useSnoozes.getState().receive(STUDIO, [{ nodeId: 'digger', until: JUST_NOW + 24 * 60 * 60_000 }]);
        release.push(() => useSnoozes.getState().receive(STUDIO, []));
        studio.answer('chat.stopQueue', ({ chatId }) => {
            goOn(chatId);

            return {};
        });
        await openWith(holding(left.chatId), waiting('digger'));
        await until(() => button('Continue')?.hasAttribute('disabled') === false);

        await clickOn(button('Continue'));
        await until(() => requestsOf('chat.stopQueue').length === 1);
        expect(requestsOf('chat.stopQueue')).toEqual([{ chatId: left.chatId, stops: false, seq: 7 }]);
    });

    test('a press on what held the tasks before is refused, and the next one counts for what holds them now', async () => {
        await openWith(holding(left.chatId));
        await until(() => button('Continue')?.hasAttribute('disabled') === false);

        // Another device went on and paused again, and the machine did not tell of it yet.
        studio.answer('chat.attach', ({ chatId }) => ({ info: chats.find((info) => info.chatId === chatId)!, seq: 12, items: [] }));
        studio.answer('chat.stopQueue', ({ chatId, seq }) => {
            if (seq !== 12) {
                throw new TransportError('request-not-found', 'What holds the queue changed');
            }

            goOn(chatId);

            return {};
        });
        await clickOn(button('Continue'));
        await until(() => text().includes('These tasks now wait for something else.') && button('Continue')?.hasAttribute('disabled') === false);

        await clickOn(button('Continue'));
        await until(() => sectionTitled('Needs you') === null);
        expect(requestsOf('chat.stopQueue')).toEqual([7, 12].map((seq) => ({ chatId: left.chatId, stops: false, seq })));
    });

    test('what is queued behind a turn at work needs nobody', async () => {
        await openWith(holding(left.chatId, { status: 'running', activeTurnId: 'turn', queueStops: true, queuePaused: false }));

        expect(sectionTitled('Needs you')).toBeNull();
    });

    test('the last chat of a machine that kept Home before asks in Needs you', async () => {
        addMachine(attic, ATTIC, 'Attic', BOREALIS);
        attic.answer('home.watch', () => ({ ...home, chat: null, next: null, leaving: [] }));
        useHome.setState({ machine: STUDIO });
        await openWith(waiting(last.chatId));
        await until(() => button('Allow', dock()) !== null);

        await act(async () => useHome.setState({ machine: ATTIC }));
        await until(() => sectionTitled('Needs you') !== null && button('Allow', sectionTitled('Needs you')!) !== null);
        await clickOn(button('Allow', sectionTitled('Needs you')!));
        await until(() => requestsOf('chat.approve').length === 1);
        expect(requestsOf('chat.approve')[0]).toMatchObject({ chatId: last.chatId });
    });

    test('the chats of Home stay known to this app once Home is off screen, for what it announces', async () => {
        await openWith();
        await page.unmount();

        expect(isHomeChat(STUDIO, last.chatId) && isHomeChat(STUDIO, left.chatId)).toBe(true);
        expect(localStorage.getItem(HOME_CHATS_STORAGE_KEY)).toContain(left.chatId);
    });

    test('a project suggestion of an earlier question can be declined, since nothing opens that chat', async () => {
        await openWith(chatInfoOf(left.chatId, { status: 'needs-you' }));
        await act(async () =>
            useProposals.getState().setProposals(STUDIO, [{ ...CARD_TIMES, chatId: left.chatId, proposalId: 'project', name: 'Parser', reason: 'It grew' }])
        );
        release.push(() => useProposals.getState().forget(STUDIO));

        await until(() => sectionTitled('Needs you')?.textContent?.includes('It grew') === true);
        expect(button('Decline', sectionTitled('Needs you')!)).not.toBeNull();
    });

    test('an app an earlier question wants to use is allowed in Needs you', async () => {
        await openWith();
        await act(async () => useComputer.getState().setApprovals(STUDIO, [appRequest(left.chatId)]));
        release.push(() => useComputer.getState().forget(STUDIO));

        await until(() => button('Allow this time', sectionTitled('Needs you') ?? document.createElement('div')) !== null);
        expect(button('Allow this time', dock())).toBeNull();
    });

    test('a sub-agent of an earlier question asks in Needs you, under the name of its work', async () => {
        await openWith(chatInfoOf(left.chatId, { status: 'running', subagents: [subagent('digger', 'Dig through the logs')] }), waiting('digger'));
        await until(() => sectionTitled('Needs you') !== null && button('Allow', sectionTitled('Needs you')!) !== null);

        expect(sectionTitled('Needs you')?.textContent).toContain('Asked by its sub-agent Dig through the logs');
        await clickOn(button('Allow', sectionTitled('Needs you')!));
        await until(() => requestsOf('chat.approve').length === 1);
        expect(requestsOf('chat.approve')[0]).toMatchObject({ chatId: 'digger' });
    });

    test('a snoozed question of one sub-agent makes room for that of the next', async () => {
        const subagents = [subagent('digger', 'Dig through the logs'), subagent('sweeper', 'Sweep the branches')];
        await openWith(chatInfoOf(left.chatId, { status: 'running', subagents }), waiting('digger'), waiting('sweeper'));
        await until(() => sectionTitled('Needs you')?.textContent?.includes('Dig through the logs') === true);

        await act(async () => useSnoozes.getState().receive(STUDIO, [{ nodeId: 'digger', until: JUST_NOW + 24 * 60 * 60_000 }]));
        release.push(() => useSnoozes.getState().receive(STUDIO, []));

        await until(() => sectionTitled('Needs you')?.textContent?.includes('Sweep the branches') === true && button('Allow') !== null);
        await clickOn(button('Allow', sectionTitled('Needs you')!));
        await until(() => requestsOf('chat.approve').length === 1);
        expect(requestsOf('chat.approve')[0]).toMatchObject({ chatId: 'sweeper' });
    });

    test('what the last question asks goes on in Needs you once a later one takes its place', async () => {
        await openWith(waiting(last.chatId));
        await until(() => button('Allow', dock()) !== null);
        const reads = (): number => studio.requests('chat.attach').filter(({ chatId }) => chatId === last.chatId).length;
        const before = reads();

        await act(async () => void changeHome({ chat: next, next: null, leaving: [last] }));

        // The box let go of the chat, so its card reads the chat itself from here.
        await until(() => reads() > before && sectionTitled('Needs you') !== null && button('Allow', sectionTitled('Needs you')!) !== null);
        const asked = reads();
        await act(async () => studio.emit('chat.status', { chatId: last.chatId, info: waiting(last.chatId) }));
        await until(() => reads() > asked);
    });

    test('a sub-agent of the last question asks at the prompt box while the chat itself works', async () => {
        const row = subagentItem('sub', { childId: 'digger', description: 'Dig through the logs' });
        await openWith(chatInfoOf(last.chatId, { status: 'running', subagents: [subagent('digger', 'Dig through the logs')] }), waiting('digger'));
        studio.emit('chat.event', { chatId: last.chatId, seq: 1, event: { type: 'item', item: row } });
        await until(() => button('Allow', dock()) !== null);

        expect(sectionTitled('Needs you')).toBeNull();
    });

    test('a card of a sub-agent of the last question stands at the prompt box', async () => {
        await openWith(
            chatInfoOf(last.chatId, { status: 'running', subagents: [subagent('digger', 'Dig through the logs')] }),
            chatInfoOf('digger', { status: 'needs-you' })
        );
        await act(async () => void release.push(CARDS[0][3](STUDIO, 'digger')));

        await until(() => button('Decline', dock()) !== null);
    });

    test('an app the last question wants to use is allowed at the prompt box while the chat works', async () => {
        await openWith();
        await act(async () => useComputer.getState().setApprovals(STUDIO, [appRequest(last.chatId)]));
        release.push(() => useComputer.getState().forget(STUDIO));

        await until(() => button('Allow this time', dock()) !== null);
        expect(sectionTitled('Needs you')).toBeNull();
    });

    test.each(CARDS)('the box stays with the last question while its card for %s stands', async (_type, label, _payload, raise) => {
        await openWith(chatInfoOf(last.chatId, { status: 'needs-you' }));
        await act(async () => void release.push(raise(STUDIO, last.chatId)));
        await until(() => button(label, dock()) !== null);
        const editor = EditorView.findFromDOM(dock().querySelector<HTMLElement>('.cm-content')!)!;

        expect(editor.contentDOM.getAttribute('aria-placeholder') ?? dock().textContent).toContain('Ask a follow-up');
    });
});

describe('what a machine answers late, not or only once', () => {
    test('an answer from before the page the machine told of does not take its place', async () => {
        const first = Promise.withResolvers<HomeState>();
        studio.answer('home.watch', () => first.promise);
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => studio.requests('home.watch').length === 1);
        await act(async () => studio.emit('home.changed', { ...home, document: pageOf([cardOf('late', 'Late', 'The newer page.')], 2) }));
        await until(() => text().includes('The newer page.'));

        await act(async () => first.resolve({ ...home, document: pageOf([cardOf('late', 'Late', 'The older page.')], 1) }));
        await until(() => button('Send') !== null);
        expect(text()).toContain('The newer page.');
        expect(text()).not.toContain('The older page.');
    });

    test('a page that cannot be followed again says why over the one there was, and a retry follows it', async () => {
        home = { ...home, document: pageOf([cardOf('builds', 'Builds', 'All green.')]) };
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => text().includes('All green.'));

        const refuse = async (): Promise<HomeState> => {
            throw new TransportError('home-unreadable', 'home.json is broken');
        };
        studio.answer('home.watch', refuse);
        await act(async () => studio.drop());
        await act(async () => studio.reopen());
        await until(() => text().includes('This machine could not read your Home.'));
        expect(text()).toContain('All green.');

        studio.answer('home.watch', () => home);
        await clickOn(button('Try again'));
        await until(() => !text().includes('This machine could not read your Home.'));
    });

    test('the conversation waits with what it reads until the machine knows this connection', async () => {
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => button('Show what changed in my projects this week') !== null);
        const next = Promise.withResolvers<HomeState>();
        studio.answer('home.watch', () => next.promise);
        await act(async () => studio.drop());
        await act(async () => studio.reopen());
        await until(() => studio.requests('home.watch').length === 2);

        let known = false;
        const asked = whenMet(STUDIO).then(() => {
            known = true;
        });
        await act(async () => undefined);
        expect(known).toBe(false);

        await act(async () => next.resolve(home));
        await asked;
        expect(known).toBe(true);
    });

    test('a choice that failed is sent again as the same press, and says why it failed', async () => {
        home = { ...home, document: pageOf([cardOf('retry', 'Retry it', '<Choices><Choice>Publish</Choice><Choice>Not yet</Choice></Choices>')]) };
        const refuse = async (): Promise<{ queued: boolean }> => {
            throw new TransportError('projects-not-reachable', 'reachOpenProjects is off');
        };
        studio.answer('home.choose', refuse);
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        const publish = (): HTMLButtonElement | undefined =>
            [...(sectionTitled('Retry it')?.querySelectorAll('button') ?? [])].find((row) => row.textContent?.includes('Publish'));
        await until(() => publish() !== undefined);
        await clickOn(publish()!);
        await until(() => document.body.textContent?.includes('Agents may reach all open projects') === true);

        studio.answer('home.choose', () => ({ queued: false }));
        await until(() => publish()?.disabled === false);
        await clickOn(publish()!);
        await until(() => studio.requests('home.choose').length === 2);
        const [first, second] = studio.requests('home.choose');
        expect(first!.requestId).toMatch(/\S/);
        expect(second!.requestId).toBe(first!.requestId!);
    });

    test('a card reads nothing while its machine is away, and again as soon as it is back', async () => {
        const live = '$git = @Query("git.status", {})\n<Tag>{$git.branch}</Tag>';
        home = { ...home, document: pageOf([cardOf('away', 'Branch', live, { projectId: ATLAS.projectId })]) };
        let branch = 'main';
        studio.answer('home.query', () => ({ state: 'fresh' as const, value: { branch }, readAt: 1, readId: branch }));
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => sectionTitled('Branch')?.textContent?.includes('main') === true);

        const asked = studio.requests('home.query').length;
        await act(async () => studio.lose());
        await until(() => text().includes('Not connected'));
        expect(sectionTitled('Branch')?.textContent).toContain('main');
        expect(studio.requests('home.query')).toHaveLength(asked);

        branch = 'release';
        await act(async () => studio.reopen());
        await until(() => sectionTitled('Branch')?.textContent?.includes('release') === true);
    });

    test('a link is asked about once more when it is pressed, and one that is gone opens nothing', async () => {
        home = { ...home, document: pageOf([cardOf('link', 'Look', 'Open <Node id="docs">the docs chat</Node>.', { projectId: ATLAS.projectId })]) };
        const target = { type: 'Node' as const, id: 'docs' };
        studio.answer('home.link', () => ({ state: 'chip' as const, label: 'Write docs', target }));
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        const chip = (): HTMLElement | undefined =>
            [...(sectionTitled('Look')?.querySelectorAll<HTMLElement>('button, [role="button"]') ?? [])].find((row) => /docs/.test(row.textContent ?? ''));
        await until(() => chip() !== undefined);

        studio.answer('home.link', () => ({ state: 'plain' as const, code: 'node-gone', reason: 'That chat was closed' }));
        await clickOn(chip()!);
        await until(() => document.body.textContent?.includes('That chat was closed') === true);
        expect(useProject.getState().current).toBeNull();
        expect(studio.requests('project.open')).toEqual([]);
    });
});

describe('a card whose rows move while a person is at it', () => {
    let branch: string;

    /* A card about the branch of Atlas, which every reading takes from `branch`. */
    async function openLive(id: string, ui: string): Promise<void> {
        branch = 'lexer';
        home = { ...home, document: pageOf([cardOf(id, 'Live', `$git = @Query("git.status", {})\n${ui}`, { projectId: ATLAS.projectId })]) };
        studio.answer('home.query', () => ({ state: 'fresh' as const, value: { branch }, readAt: 1, readId: `read-${branch}` }));
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await until(() => sectionTitled('Live')?.textContent?.includes('lexer') === true);
    }

    async function readAgain(next: string): Promise<void> {
        branch = next;
        await act(async () => studio.drop());
        await act(async () => studio.reopen());
        await until(() => sectionTitled('Live')?.textContent?.includes(next) === true);
    }

    const merge = (): HTMLButtonElement | undefined =>
        [...(sectionTitled('Live')?.querySelectorAll('button') ?? [])].find((row) => row.textContent?.includes('Merge it'));
    const closed = (): boolean => merge()?.getAttribute('aria-disabled') === 'true';

    test('a choice that was sent does not mark the row that took its place', async () => {
        studio.answer('home.choose', () => ({ queued: false }));
        await openLive('moved', '<Choices><Choice context={$git.branch}>Merge it</Choice></Choices>');
        await until(() => merge() !== undefined && !closed());
        await clickOn(merge()!);
        await until(() => merge()?.textContent?.includes('Sent') === true);

        await readAgain('parser');
        await until(() => !closed());
        expect(merge()?.textContent).not.toContain('Sent');
        await clickOn(merge()!);
        await until(() => studio.requests('home.choose').length === 2);
        const [first, second] = studio.requests('home.choose');
        expect(second!.requestId).not.toBe(first!.requestId!);
        expect(Object.values(second!.reads!)).toEqual(['read-parser']);
    });

    test('a choice that went unanswered is sent again as it was pressed, and not for another row', async () => {
        const noAnswer = async (): Promise<{ queued: boolean }> => {
            throw new TransportError('timeout', 'No answer');
        };
        studio.answer('home.choose', noAnswer);
        await openLive('unanswered', '<Choices><Choice context={$git.branch}>Merge it</Choice></Choices>');
        await until(() => merge() !== undefined && !closed());
        await clickOn(merge()!);
        await until(() => sectionTitled('Live')?.querySelector('[role="alert"]') !== null);
        await until(() => !closed());
        await clickOn(merge()!);
        await until(() => studio.requests('home.choose').length === 2);
        const [first, second] = studio.requests('home.choose');
        expect(second).toEqual(first!);

        await readAgain('parser');
        expect(sectionTitled('Live')?.querySelector('[role="alert"]')).toBeNull();
        await until(() => !closed());
        await clickOn(merge()!);
        await until(() => studio.requests('home.choose').length === 3);
        expect(studio.requests('home.choose')[2]!.requestId).not.toBe(first!.requestId!);
    });

    const link = (): HTMLElement | undefined =>
        [...(sectionTitled('Live')?.querySelectorAll<HTMLElement>('button') ?? [])].find((row) => /the branch/.test(row.textContent ?? ''));

    test('a link in the rows of before an input changed waits for the ones after it', async () => {
        studio.answer('home.link', () => ({ state: 'chip' as const, label: 'the branch', target: { type: 'Node' as const, id: 'docs' } }));
        await openLive('settling', '$all = false\n<Switch value={$all}>Show all</Switch>\n<Node id={$git.branch}>the branch</Node>\n<Tag>{$git.branch}</Tag>');
        await until(() => link() !== undefined);

        jest.useFakeTimers();

        try {
            branch = 'parser';
            await clickOn(sectionTitled('Live')!.querySelector('[role="switch"]'));
            expect(link()).toBeUndefined();

            // The rows wait for the switch to rest, and the link for the rows.
            await act(async () => jest.advanceTimersByTime(300));
            await untilUnderFakeClock(() => sectionTitled('Live')?.textContent?.includes('parser') === true);
            expect(studio.requests('home.query').at(-1)).toMatchObject({ values: { $all: true } });
            await act(async () => jest.advanceTimersByTime(300));
            await untilUnderFakeClock(() => link() !== undefined);
            expect(studio.requests('home.link').at(-1)).toMatchObject({ values: { $all: true }, reads: { $git: 'read-parser' } });
        } finally {
            jest.useRealTimers();
        }
    });

    test('a link to a closed project is asked about again with the next reading', async () => {
        const refuse = async (): Promise<{ queued: boolean }> => {
            throw new TransportError('stale-read', 'Read again');
        };
        studio.answer('home.choose', refuse);
        studio.answer('home.link', () => ({ state: 'plain' as const, code: 'project-not-open', reason: 'Atlas is closed' }));
        await openLive(
            'closed-project',
            '<Node id="docs">the branch</Node>\n<Tag>{$git.branch}</Tag>\n<Choices><Choice context={$git.branch}>Merge it</Choice></Choices>'
        );
        await until(() => studio.requests('home.link').length > 0 && merge() !== undefined && !closed());
        expect(link()).toBeUndefined();

        studio.answer('home.link', () => ({ state: 'chip' as const, label: 'the branch', target: { type: 'Node' as const, id: 'docs' } }));
        branch = 'parser';
        // A refused choice reads the card again at once, which its clock does later.
        await clickOn(merge()!);
        await until(() => link() !== undefined);
    });
});

describe('asking something over a connection its machine does not know yet', () => {
    beforeEach(() => {
        home = { ...home, chat: { projectId: 'chats', chatId: 'asked-before' }, next: { projectId: 'chats', chatId: 'asked-late' } };
        chats = [chatInfoOf('asked-before'), chatInfoOf('asked-late')];
        studio.answer('home.prepare', () => ({ projectId: 'chats', chatId: 'asked-late' }));
        studio.answer('chat.send', () => ({ queued: false }));
        addMachine(studio, STUDIO, 'Studio', ATLAS);
    });

    async function reconnectWith(watch: () => HomeState | Promise<HomeState>): Promise<void> {
        await open();
        await until(() => button('Send') !== null);
        const before = studio.requests('home.watch').length;
        studio.answer('home.watch', watch);
        await act(async () => studio.drop());
        await act(async () => studio.reopen());
        await until(() => studio.requests('home.watch').length > before);
    }

    test('waits for the machine to know the device', async () => {
        const known = Promise.withResolvers<HomeState>();
        await reconnectWith(() => known.promise);
        const asking = askHome(STUDIO, 'What is left?');
        await act(async () => undefined);
        expect(studio.requests('home.prepare')).toEqual([]);

        await act(async () => known.resolve(home));
        await asking;
        expect(studio.requests('chat.send')).toMatchObject([{ chatId: 'asked-late', text: 'What is left?' }]);
    });

    test('is refused while the machine does not take this device, which the whole conversation says too', async () => {
        const refuse = async (): Promise<HomeState> => {
            throw new TransportError('home-unreadable', 'home.json is broken');
        };
        await reconnectWith(refuse);
        await act(async () => conversationDialog.set(true));
        const dialog = (): HTMLElement | null => document.body.querySelector<HTMLElement>('[role="dialog"]');
        await until(() => dialog()?.textContent?.includes('This machine could not read your Home.') === true);
        await expect(askHome(STUDIO, 'What is left?')).rejects.toMatchObject({ code: 'not-asked' });
        expect(studio.requests('chat.send')).toEqual([]);

        studio.answer('home.watch', () => home);
        await clickOn(button('Try again', dialog()!));
        await until(() => dialog()?.textContent?.includes('This machine could not read your Home.') === false);
        await askHome(STUDIO, 'What is left?');
        expect(studio.requests('chat.send')).toHaveLength(1);
        await act(async () => conversationDialog.set(false));
    });

    test.each(['taken', 'refused'])('asks a second question only once the first one was %s', async (outcome) => {
        const first = Promise.withResolvers<{ queued: boolean }>();
        studio.answer('home.prepare', () => home.next!);
        studio.answer('chat.send', ({ text: sent }) => (sent === 'What is left?' ? first.promise : { queued: false }));
        await open();
        await until(() => button('Send') !== null);
        home = { ...home, next: { projectId: 'chats', chatId: 'empty-1' } };
        const asking = askHome(STUDIO, 'What is left?').catch((e: unknown) => e);
        const second = askHome(STUDIO, 'And my reviews?');
        await until(() => studio.requests('chat.send').length === 1);
        expect(studio.requests('home.prepare')).toHaveLength(1);

        if (outcome === 'taken') {
            home = { ...home, next: { projectId: 'chats', chatId: 'empty-2' } };
            first.resolve({ queued: false });
        } else {
            first.reject(new TransportError('chat-busy', 'Not now'));
        }

        await asking;
        await second;
        expect(studio.requests('chat.send').map(({ chatId }) => chatId)).toEqual(['empty-1', outcome === 'taken' ? 'empty-2' : 'empty-1']);
    });

    test.each(['taken', 'refused'])('goes to another CLI only after the questions before it, the first of them %s', async (outcome) => {
        const first = Promise.withResolvers<{ queued: boolean }>();
        studio.answer('home.prepare', ({ provider }) => {
            if (provider === 'codex') {
                throw new TransportError('provider-not-installed', 'Codex is not installed');
            }

            return { projectId: 'chats', chatId: 'empty' };
        });
        studio.answer('chat.send', ({ text: sent }) => (sent === 'What is left?' ? first.promise : { queued: false }));
        await open();
        await until(() => button('Send') !== null);
        const asking = askHome(STUDIO, 'What is left?').catch((e: unknown) => e);
        const second = askHome(STUDIO, 'And my reviews?');
        const switching = switchHomeChat(STUDIO, { provider: 'codex', selection: { model: 'gpt', options: {} } }).catch((e: unknown) => e);
        await until(() => studio.requests('chat.send').length === 1);
        await act(async () => undefined);
        expect(studio.requests('home.prepare')).toEqual([{}]);

        if (outcome === 'taken') {
            first.resolve({ queued: false });
        } else {
            first.reject(new TransportError('chat-busy', 'Not now'));
        }

        await asking;
        await second;
        expect(await switching).toMatchObject({ code: 'provider-not-installed' });
        expect(studio.requests('chat.send')).toHaveLength(2);
        expect(studio.requests('home.prepare')).toMatchObject([{}, {}, { provider: 'codex' }]);
    });

    test('ends with the Home it was asked on', async () => {
        const known = Promise.withResolvers<HomeState>();
        await reconnectWith(() => known.promise);
        const asking = askHome(STUDIO, 'What is left?');
        const outcome = expect(asking).rejects.toMatchObject({ code: 'not-asked' });
        await act(async () => undefined);
        await page.unmount();
        await outcome;
        expect(studio.requests('home.prepare')).toEqual([]);
    });
});

describe('two machines that each keep a Home', () => {
    async function openBoth(): Promise<void> {
        attic.answer('home.watch', () => home);
        useHome.setState({ machine: STUDIO });
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        addMachine(attic, ATTIC, 'Attic', BOREALIS);
        await open();
    }

    test('a question typed for one stays with it', async () => {
        await openBoth();
        const question = 'Show what changed in my projects this week';
        await until(() => button(question) !== null);
        await clickOn(button(question));
        const box = (): string => page.host.querySelector('.cm-content')?.textContent ?? '';
        await until(() => box() === question);

        await act(async () => useHome.getState().pickMachine(ATTIC));
        await until(() => button('Attic, options for Home') !== null && button(question) !== null);
        expect(box()).not.toContain(question);

        await act(async () => useHome.getState().pickMachine(STUDIO));
        await until(() => box() === question);
    });

    test('an example goes under what a person already typed', async () => {
        await openBoth();
        const question = 'Show what changed in my projects this week';
        await until(() => button(question) !== null && page.host.querySelector('.cm-content') !== null);
        const editor = (): EditorView => EditorView.findFromDOM(page.host.querySelector<HTMLElement>('.cm-content')!)!;
        await act(async () => editor().dispatch(editor().state.replaceSelection('In Dutch, please.'), { userEvent: 'input.type' }));
        await clickOn(button(question));

        await until(() => editor().state.doc.toString() === `In Dutch, please.\n\n${question}`);
    });

    test('an answer put away on each stays away on both after a restart', async () => {
        const asked = (machine: FakeMachine, name: string): void => {
            const own = { ...home, chat: { projectId: 'chats', chatId: `put-${name}` } };
            machine.answer('home.watch', () => own);
            machine.answer('chat.attach', () => ({
                info: chatInfoOf(`put-${name}`),
                items: [
                    { kind: 'user', id: `asked-${name}`, createdAt: JUST_NOW - 1, text: `What broke in the ${name}?` } as unknown as ChatItem,
                    { kind: 'assistant', id: `told-${name}`, createdAt: JUST_NOW, text: 'Nothing broke.', streaming: false } as unknown as ChatItem
                ]
            }));
        };
        await openBoth();
        asked(studio, 'studio');
        asked(attic, 'attic');

        for (const [id, name] of [
            [ATTIC, 'attic'],
            [STUDIO, 'studio']
        ] as const) {
            await act(async () => useHome.getState().pickMachine(id));
            await until(() => text().includes(`What broke in the ${name}?`));
            await clickOn(button('Close', page.host));
            await until(() => !text().includes(`What broke in the ${name}?`));
        }

        reloadAnswerStandings();
        await act(async () => useHome.getState().pickMachine(ATTIC));
        await until(() => useChats.getState().byKey[endpointKey(ATTIC, 'put-attic')]?.items['told-attic'] !== undefined);
        await until(() => button('Attic, options for Home') !== null);
        expect(text()).not.toContain('What broke in the attic?');
    });

    test('still asks a second question that waited for the first one once Home shows another machine', async () => {
        const first = Promise.withResolvers<{ queued: boolean }>();
        studio.answer('chat.send', ({ text: sent }) => (sent === 'What is left?' ? first.promise : { queued: false }));
        studio.answer('home.prepare', () => ({ projectId: 'chats', chatId: 'asked-late' }));
        await openBoth();
        await act(async () => useHome.getState().pickMachine(STUDIO));
        await until(() => button('Studio, options for Home') !== null);
        const asking = askHome(STUDIO, 'What is left?');
        const second = askHome(STUDIO, 'And my reviews?');
        await until(() => studio.requests('chat.send').length === 1);
        await act(async () => useHome.getState().pickMachine(ATTIC));
        await until(() => button('Attic, options for Home') !== null);

        first.resolve({ queued: false });
        await asking;
        await second;
        expect(studio.requests('chat.send')).toMatchObject([{ text: 'What is left?' }, { text: 'And my reviews?' }]);
    });

    test('Output that is open can be closed with no machine that has it, and with every machine away', async () => {
        const shown = (): boolean => button('Output')?.dataset.active === 'true';
        studio.answer('artifact.list', () => ({ artifacts: [] }));
        await openBoth();
        await act(async () => attic.answersOnly(['home.watch']));
        await until(() => button('Output') !== null);
        await clickOn(button('Output'));
        await until(shown);
        await act(async () => {
            studio.lose();
            attic.lose();
        });
        await clickOn(button('Output'));
        await until(() => !shown());

        await act(async () => studio.reopen());
        await clickOn(button('Output'));
        await until(shown);
        await act(async () => studio.answersOnly(['home.watch']));
        await clickOn(button('Output'));
        await until(() => button('Output') === null);
    });

    test('a choice made on one is still open on the other, also under the same card', async () => {
        home = { ...home, document: pageOf([cardOf('same', 'Same card', '<Choices><Choice>Go on</Choice><Choice>Stop here</Choice></Choices>')]) };
        studio.answer('home.choose', () => ({ queued: false }));
        attic.answer('home.choose', () => ({ queued: false }));
        await openBoth();
        await until(() => button('Go on') !== null);
        await clickOn(button('Go on'));
        await until(() => studio.requests('home.choose').length === 1);

        await act(async () => useHome.getState().pickMachine(ATTIC));
        await until(() => button('Attic, options for Home') !== null && (button('Stop here') as HTMLButtonElement | null)?.disabled === false);
        await clickOn(button('Stop here'));
        await until(() => attic.requests('home.choose').length === 1);
        expect(studio.requests('home.choose')).toHaveLength(1);
    });

    test('what was snoozed is read from both, also where no project was opened', async () => {
        await openBoth();
        await until(() => studio.requests('snooze.list').length > 0 && attic.requests('snooze.list').length > 0);
    });
});

describe('the Home of another device', () => {
    beforeEach(() => {
        home = { ...home, devices: [...home.devices, LAPTOP] };
        studio.answer('home.take', () => changeHome({ document: pageOf([cardOf('trip', 'Trip', 'Leave at nine.')], home.document.rev + 1) }));
        addMachine(studio, STUDIO, 'Studio', ATLAS);
    });

    async function takeFromMenu(): Promise<void> {
        await until(() => button('Studio, options for Home') !== null);
        await clickOn(button('Studio, options for Home'));
        await clickOn(menuItem('Travel laptop'));
    }

    test('an empty page takes it over at once', async () => {
        await open();
        await until(() => button('Travel laptop') !== null);
        await clickOn(button('Travel laptop'));
        await until(() => text().includes('Leave at nine.'));

        expect(studio.requests('home.take')).toEqual([{ deviceId: homeDeviceId(), from: 'laptop', baseRev: 0 }]);
    });

    test('the app and the browser of one computer are told apart', async () => {
        home = { ...home, devices: [...home.devices, { ...LAPTOP, id: 'laptop-web', kind: 'web' }] };
        await open();

        await until(() => button('Travel laptop (browser)') !== null);
        expect(button('Travel laptop (desktop app)')).not.toBeNull();
    });

    test('devices a routine wrote at one moment are told apart by the end of their id', async () => {
        home = { ...home, devices: [...home.devices, { ...LAPTOP, id: 'laptop-7c1d' }] };
        await open();

        await until(() => [...page.host.querySelectorAll('button')].some((row) => /^Travel laptop \(desktop app, .+, 7c1d\)$/.test(row.textContent ?? '')));
        expect([...page.host.querySelectorAll('button')].filter((row) => row.textContent?.endsWith(', ptop)'))).toHaveLength(1);
    });

    test('a page this version can show nothing of is only replaced after a question', async () => {
        const [own, ...others] = home.devices;
        home = { ...home, document: { ...home.document, rev: 3 }, devices: [{ ...own!, updatedAt: 8 }, ...others] };
        await open();
        await until(() => button('Travel laptop') !== null);
        await clickOn(button('Travel laptop'));

        await until(() => button('Replace page') !== null);
        expect(studio.requests('home.take')).toEqual([]);
    });

    test('a takeover that is refused after a person went to another machine asks nothing there', async () => {
        const answer = Promise.withResolvers<HomeState>();
        studio.answer('home.take', () => answer.promise);
        attic.answer('home.watch', () => ({ ...home, devices: home.devices.slice(0, 1) }));
        addMachine(attic, ATTIC, 'Attic', BOREALIS);
        useHome.setState({ machine: STUDIO });
        await open();
        await until(() => button('Travel laptop') !== null);
        await clickOn(button('Travel laptop'));
        await until(() => studio.requests('home.take').length === 1);

        await act(async () => useHome.getState().pickMachine(ATTIC));
        await until(() => button('Attic, options for Home') !== null);
        const watched = studio.requests('home.watch').length;
        await act(async () => answer.reject(new TransportError('rev-conflict', 'The page moved on')));
        await act(async () => undefined);
        expect(takeOverDialog.get()).toBeNull();
        expect(studio.requests('home.watch')).toHaveLength(watched);
    });

    test('a question about one page goes with it when another window picks another machine', async () => {
        home = { ...home, chat: { projectId: 'chats', chatId: 'studio-chat' }, document: pageOf([cardOf('builds', 'Builds', 'All green.')], 4) };
        chats = [chatInfoOf('studio-chat')];
        attic.answer('home.watch', () => ({ ...home, chat: { projectId: 'chats', chatId: 'attic-chat' } }));
        addMachine(attic, ATTIC, 'Attic', BOREALIS);
        useHome.setState({ machine: STUDIO });
        await open();
        await until(() => text().includes('All green.'));
        await takeFromMenu();
        await until(() => button('Replace page') !== null);
        await act(async () => conversationDialog.set(true));

        await act(async () => useHome.getState().pickMachine(ATTIC));
        await until(() => takeOverDialog.get() === null);
        expect(conversationDialog.isOpen()).toBe(false);
    });

    test('a page with cards is only replaced after a question', async () => {
        home = { ...home, document: pageOf([cardOf('builds', 'Builds', 'All green.')], 4) };
        await open();
        await until(() => text().includes('All green.'));
        await takeFromMenu();
        await until(() => button('Replace page') !== null);
        expect(studio.requests('home.take')).toEqual([]);

        await clickOn(button('Replace page'));
        await until(() => text().includes('Leave at nine.'));
        expect(studio.requests('home.take')).toEqual([{ deviceId: homeDeviceId(), from: 'laptop', baseRev: 4 }]);
        expect(button('Replace page')).toBeNull();
    });

    test('a page that changed under the question is shown and asked about again', async () => {
        home = { ...home, document: pageOf([cardOf('builds', 'Builds', 'All green.')], 4) };
        const take = async (): Promise<HomeState> => {
            throw new TransportError('rev-conflict', 'The page moved on');
        };
        studio.answer('home.take', take);
        await open();
        await until(() => text().includes('All green.'));
        await takeFromMenu();
        await until(() => button('Replace page') !== null);
        await act(async () => {
            changeHome({ document: pageOf([cardOf('builds', 'Builds', 'One is red.', { revision: '2' })], 5) });
        });
        await clickOn(button('Replace page'));

        await until(() => text().includes('One is red.'));
        await until(() => document.body.textContent?.includes('Your page was just updated.') === true);
        await clickOn(button('Replace page'));
        await until(() => studio.requests('home.take').length === 2);
        expect(studio.requests('home.take').map(({ baseRev }) => baseRev)).toEqual([4, 5]);
        await act(async () => takeOverDialog.set(null));
    });

    test('a device a person no longer uses is removed after a question, unless it has Home open', async () => {
        const refuse = async (): Promise<Record<string, never>> => {
            throw new TransportError('device-in-use', 'The device is connected');
        };
        studio.answer('home.forget', refuse);
        await open();
        await until(() => button('Studio, options for Home') !== null);
        await clickOn(button('Studio, options for Home'));
        await clickOn(button('Remove Travel laptop') ?? document.body.querySelector('[aria-label="Remove Travel laptop"]'));
        await until(() => button('Remove') !== null);
        expect(studio.requests('home.forget')).toEqual([]);

        await clickOn(button('Remove'));
        await until(() => document.body.textContent?.includes('That device has Home open now.') === true);

        studio.answer('home.forget', () => {
            changeHome({ devices: home.devices.filter((device) => device.id !== LAPTOP.id) });

            return {};
        });
        await clickOn(button('Remove'));
        await until(() => studio.requests('home.forget').length === 2);
        expect(studio.requests('home.forget')[1]).toEqual({ deviceId: 'laptop' });
        await until(() => button('Travel laptop') === null);
    });
});

/* A window whose width a test changes. Nothing measures itself, so only `resize` tells. */
function resizableWindow(first: number): { resize(next: number): Promise<void>; restore(): void } {
    let pixels = first;
    const width = spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => pixels);
    const measured: ResizeObserverCallback[] = [];
    const observer = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
        constructor(tell: ResizeObserverCallback) {
            measured.push(tell);
        }

        observe(): void {}
        unobserve(): void {}
        disconnect(): void {}
    };

    return {
        resize: async (next) => {
            pixels = next;
            await act(async () => {
                for (const tell of measured) {
                    tell([{ contentRect: { width: next, height: 800 } } as ResizeObserverEntry], {} as ResizeObserver);
                }
            });
        },
        restore: () => {
            width.mockRestore();
            globalThis.ResizeObserver = observer;
        }
    };
}

test('the form of a routine keeps what a person typed when the panel goes from beside the page to over it', async () => {
    const { resize, restore } = resizableWindow(1800);

    try {
        studio.answer('routine.list', () => ({ routines: [], revs: {}, timeZone: 'UTC' }) as never);
        addMachine(studio, STUDIO, 'Studio', ATLAS);
        await open();
        await openRoutines();
        await until(() => button('New routine', routinesPanel()!) !== null);
        await clickOn(button('New routine', routinesPanel()!));
        const title = (): HTMLInputElement | null => routineCard('New routine')?.querySelector<HTMLInputElement>('form input') ?? null;
        await until(() => title() !== null);
        await typeInto(title()!, 'Release notes');
        const overPage = (): boolean => routinesPanel()!.closest('.shadow-float') !== null;
        expect(overPage()).toBe(false);

        await resize(1200);
        expect(overPage()).toBe(true);
        expect(title()?.value).toBe('Release notes');

        await resize(1800);
        expect(overPage()).toBe(false);
        expect(title()?.value).toBe('Release notes');
    } finally {
        restore();
    }
});

describe('the pager', () => {
    test('says which columns are in view and what waits, and moves to a column by click, key and focus', async () => {
        const width = spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
        try {
            chats = [waiting('build')];
            addMachine(studio, STUDIO, 'Studio', ATLAS);
            await open();
            await until(() => button('Your agents, 1 needs you') !== null);
            const shown = (): Array<string | null> => [...page.host.querySelectorAll('nav [aria-current]')].map((bar) => bar.getAttribute('aria-label'));
            expect(shown()).toEqual(['Your agents, 1 needs you', 'First column of your page']);

            await clickOn(button('Second column of your page'));
            await until(() => shown().includes('Second column of your page'));
            expect(shown()).toEqual(['First column of your page', 'Second column of your page']);

            await pressKey(button('First column of your page')!, 'ArrowLeft');
            await until(() => shown().includes('Your agents, 1 needs you'));

            await until(() => button('Show what changed in my projects this week') !== null);
            await act(async () => button('Show what changed in my projects this week')!.focus());
            await until(() => shown().includes('Second column of your page'));
        } finally {
            width.mockRestore();
        }
    });

    test('a window that grows or shrinks keeps the answer a person is on, and scrolling past a column is not stopping there', async () => {
        const { resize, restore } = resizableWindow(1400);
        try {
            const sample = PROMPT_SAMPLES.find((entry) => entry.label === 'Question · Single choice')!.items[0] as ChatItem;
            chats = [chatInfoOf('build', { status: 'needs-you' })];
            studio.answer('chat.attach', () => ({ info: chats[0]!, items: [sample] }));
            addMachine(studio, STUDIO, 'Studio', ATLAS);
            await open();
            const option = (): HTMLElement | null => sectionTitled('Needs you')?.querySelector<HTMLElement>('[role="radio"]') ?? null;
            await until(() => option() !== null);
            const columns = (): string | null => page.host.querySelector('[data-columns]')!.getAttribute('data-columns');
            await until(() => columns() === '3');
            const before = option();
            await clickOn(before);

            await resize(800);
            expect(columns()).toBe('2');
            await resize(400);
            expect(columns()).toBe('1');
            expect(option()).toBe(before);
            expect(option()!.getAttribute('aria-checked')).toBe('true');

            // The keyboard stays where it was, whichever way the column moves.
            await act(async () => option()!.focus());
            await resize(1400);
            expect(document.activeElement).toBe(before);
            await resize(400);
            expect(document.activeElement).toBe(before);

            const shown = (): Array<string | null> => [...page.host.querySelectorAll('nav [aria-current]')].map((bar) => bar.getAttribute('aria-label'));
            const scroller = page.host.querySelector<HTMLElement>('[data-columns] > div')!;
            scroller.scrollTo = () => undefined;
            const scrolledTo = async (left: number): Promise<void> => {
                scroller.scrollLeft = left;
                await act(async () => scroller.dispatchEvent(new Event('scroll', { bubbles: true })));
            };
            await clickOn(button('Second column of your page'));
            await scrolledTo(400);
            expect(shown()).toEqual(['Second column of your page']);
            await scrolledTo(800);
            await scrolledTo(400);
            expect(shown()).toEqual(['First column of your page']);

            await resize(1400);
            expect(option()).toBe(before);
        } finally {
            restore();
        }
    });
});
