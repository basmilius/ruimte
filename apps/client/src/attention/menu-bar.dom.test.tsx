import { afterEach, beforeEach, expect, test } from 'bun:test';
import { projectSidebarViews, type ChatInfo, type ProjectView } from '@ruimte/contracts';
import type { AgentActivity } from '@ruimte/desktop-bridge';
import { act } from 'react';
import { startAttentionWatch, useAttention } from '@/state/attention';
import { useDocument } from '@/state/document';
import { useProject } from '@/state/project';
import { useProjectList } from '@/state/project-list';
import { useSettings } from '@/state/settings';
import { useSnoozes } from '@/state/snooze';
import { chatInfoOf } from '../../testing/chat-info';
import { until } from '../../testing/dom';
import { installDesktop, removeDesktop } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { emptyCanvas, projectSummary } from '../../testing/project-fixtures';
import { startMenuBar } from './menu-bar';
import { startShellActivity } from './shell-activity';

const ENDPOINT = 'fake-machine';
const HERE = projectSummary('project-atlas', 'Atlas', '/work/atlas');
const THERE = projectSummary('project-borealis', 'Borealis', '/work/borealis');
const MAIN = emptyCanvas();
const HERE_VIEWS: ProjectView[] = [
    MAIN,
    { kind: 'chat', id: 'build', name: 'Fix the build', node: {} },
    { kind: 'chat', id: 'review', name: 'Review', node: {} }
];
const THERE_VIEWS: ProjectView[] = [{ kind: 'chat', id: 'notes', name: 'Release notes', node: {} }];

let machine: FakeMachine;
let workspace: FakeWorkspace;
let stops: ((() => void) | undefined)[];
let shown: boolean[];
let told: AgentActivity | null;
let pick: (id: string) => void;

function asks(chatId: string, createdAt: number): ChatInfo {
    return chatInfoOf(chatId, {
        status: 'needs-you',
        requests: [
            {
                requestId: chatId,
                itemId: chatId,
                kind: 'approval',
                createdAt,
                approval: { toolName: 'Bash', subject: 'bun test', command: 'bun test', description: null, canAllowAlways: false }
            }
        ]
    });
}

function names(): string[] {
    return (told?.items ?? []).map(({ group, title, project }) => `${group}: ${title} (${project})`);
}

beforeEach(async () => {
    shown = [];
    told = null;
    installDesktop({
        setAgentActivity: (activity) => {
            told = activity;
        },
        menuBar: {
            show: (visible) => void shown.push(visible),
            onOpen: (listener) => {
                pick = listener;

                return () => undefined;
            }
        }
    });

    machine = new FakeMachine();
    machine.answer('chat.list', () => ({ chats: [chatInfoOf('build', { status: 'running' }), asks('review', 2_000), asks('notes', 1_000)] }));
    machine.answer('project.sidebar', () => ({
        projects: [
            { summary: HERE, views: projectSidebarViews(HERE_VIEWS, []) },
            { summary: THERE, views: projectSidebarViews(THERE_VIEWS, []) }
        ]
    }));
    workspace = await openFakeWorkspace(machine, { views: HERE_VIEWS }, { activeViewId: MAIN.id, views: {} });
    machine.answer('project.open', ({ projectId }) => {
        const [summary, views] = projectId === THERE.projectId ? [THERE, THERE_VIEWS] : [HERE, HERE_VIEWS];

        return {
            summary,
            document: { version: 3 as const, rev: 1, name: summary.name, color: summary.color, views },
            local: { activeViewId: views[0]!.id, views: {} }
        };
    });
    useProjectList.getState().setProjects(ENDPOINT, [HERE, THERE]);
    stops = [startAttentionWatch(), startShellActivity(), startMenuBar()];
    await until(() => told?.items?.length === 3);
});

afterEach(() => {
    stops.forEach((stop) => stop?.());
    useSettings.setState({ menuBarItem: true });
    useSnoozes.setState({ byKey: {} });
    useAttention.getState().setUnseen(new Set());
    workspace.close();
    removeDesktop();
});

test('the shell hears the agents of every open project by name, the longest wait first', async () => {
    expect(told).toMatchObject({ working: 1, attention: 2 });
    expect(names()).toEqual(['needs-you: Release notes (Borealis)', 'needs-you: Review (Atlas)', 'working: Fix the build (Atlas)']);

    useSnoozes.setState({ byKey: { [`${ENDPOINT}:notes`]: Number.MAX_SAFE_INTEGER } });
    await until(() => told?.attention === 1);
    expect(names()).toEqual(['needs-you: Review (Atlas)', 'working: Fix the build (Atlas)']);
});

test('a pick goes to the agent, also in another project, and does nothing for one that is gone', async () => {
    await act(async () => pick(`${ENDPOINT}:review`));
    expect(useDocument.getState().activeViewId).toBe('review');

    await act(async () => pick(`${ENDPOINT}:gone`));
    expect(useDocument.getState().activeViewId).toBe('review');

    await act(async () => pick(`${ENDPOINT}:notes`));
    await until(() => useProject.getState().current?.projectId === THERE.projectId);
    expect(useDocument.getState().activeViewId).toBe('notes');
});

test('the switch in the settings takes the item away and brings it back', () => {
    useSettings.getState().update({ menuBarItem: false });
    useSettings.getState().update({ menuBarItem: true });

    expect(shown).toEqual([true, false, true]);
});
