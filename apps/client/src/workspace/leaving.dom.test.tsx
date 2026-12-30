import { afterEach, beforeEach, expect, test } from 'bun:test';
import type { RequestMap } from '@ruimte/contracts';
import type { DesktopBridge } from '@ruimte/desktop-bridge';
import { act } from 'react';
import { useLeaveConflict } from '@/project/leave-conflict';
import { closeProject, openProject } from '@/project/open';
import { NO_TABS, useWindowTabs } from '@/project/window-tabs';
import { goHome, moveToNewWindow } from '@/project/windows';
import { useDocument } from '@/state/document';
import { liveDrawing } from '@/state/drawing';
import { useProject } from '@/state/project';
import { useToasts } from '@/state/toasts';
import { TransportError } from '@/transport-api/transport';
import { workspaceIsLive } from '@/workspace/connections';
import { windowWorkspace } from '@/workspace/window';
import { until } from '../../testing/dom';
import { installDesktop, removeDesktop } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { FAKE_PROJECT, openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const ENDPOINT_ID = 'fake-machine';
const HERE = `${ENDPOINT_ID}:${FAKE_PROJECT.projectId}`;
const NEXT = { ...FAKE_PROJECT, projectId: 'project-next', name: 'Next', folder: '/work/next' };
const SKETCH = { kind: 'drawing', id: 'drawing-sketch', name: 'Sketch' } as const;
const BOX = { kind: 'rect', id: 'box', x: 0, y: 0, w: 100, h: 60, stroke: 'ink', strokeWidth: 2, seed: 1 } as const;
const CONFLICT = { version: 3, rev: 9, name: 'Atlas', color: '#000', views: [] } as const;

let machine: FakeMachine;
let workspace: FakeWorkspace;

beforeEach(async () => {
    machine = new FakeMachine();
    machine.answer('drawing.open', () => ({ document: { version: 1 as const, rev: 3, elements: [] } }));
    workspace = await openFakeWorkspace(machine, { views: [SKETCH] }, { activeViewId: SKETCH.id, views: {} });
    machine.answer('project.open', answerOpen);
    machine.answer('project.save', ({ baseRev }) => ({ rev: baseRev + 1 }));
    await until(() => liveDrawing(SKETCH.id)?.rev === 3);
});

afterEach(() => {
    workspace.close();
    removeDesktop();
    useWindowTabs.setState({ tabs: NO_TABS });
    useLeaveConflict.setState({ answer: null });
    useToasts.setState({ toasts: [] });
});

function answerOpen(payload: RequestMap['project.open']['payload']): RequestMap['project.open']['result'] {
    const summary = 'projectId' in payload && payload.projectId === NEXT.projectId ? NEXT : FAKE_PROJECT;

    return {
        summary,
        document: { version: 3, rev: 1, name: summary.name, color: summary.color, views: [] },
        local: { activeViewId: null, views: {} }
    };
}

function installShell(move: NonNullable<DesktopBridge['moveToNewWindow']>): void {
    installDesktop({ claimWindow: async () => true, moveToNewWindow: move });
}

function shownProject(): string | undefined {
    return useProject.getState().current?.projectId;
}

function refuse(): never {
    throw new TransportError('internal', 'Disk full');
}

test('a move that cannot save the project keeps it here with the edit, and gives the reason', async () => {
    const asked: unknown[][] = [];
    installShell(async (...args) => asked.push(args) > 0);
    machine.answer('project.save', refuse);
    useDocument.getState().renameView(SKETCH.id, 'Renamed');

    expect(await moveToNewWindow()).toBe(false);
    expect(asked).toEqual([]);
    expect(workspaceIsLive()).toBe(true);
    expect(useDocument.getState().views[0]?.name).toBe('Renamed');
    expect(useToasts.getState().toasts).toMatchObject([{ title: 'Could not save the project', description: 'Disk full' }]);
});

test('an edit made while the shell decides is saved after it refused the move, also with a full storage', async () => {
    const answer = Promise.withResolvers<boolean>();
    let asked = false;
    installShell(() => {
        asked = true;

        return answer.promise;
    });
    const moving = moveToNewWindow();
    await until(() => asked);
    const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')!;
    const full = {
        getItem: () => null,
        setItem: () => {
            throw new DOMException('Full', 'QuotaExceededError');
        },
        removeItem: () => undefined
    };
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: full });

    try {
        useDocument.getState().renameView(SKETCH.id, 'Late');
        answer.resolve(false);
        expect(await moving).toBe(false);
        expect(workspaceIsLive()).toBe(true);
        await windowWorkspace()!.connection.projects.flush();
        expect(machine.requests('project.save').at(-1)?.content.views).toMatchObject([{ name: 'Late' }]);
    } finally {
        Object.defineProperty(globalThis, 'localStorage', before);
    }
});

test('a move with a conflict asks once, also when the window goes on to the tab beside it', async () => {
    installShell(async () => true);
    useWindowTabs.setState({ tabs: { keys: [HERE, `${ENDPOINT_ID}:${NEXT.projectId}`], active: HERE } });
    useProject.getState().setConflict({ ...CONFLICT, views: [] });
    const moving = moveToNewWindow();
    await until(() => useLeaveConflict.getState().answer !== null);
    useLeaveConflict.getState().answer!(true);

    expect(await moving).toBe(true);
    expect(useLeaveConflict.getState().answer).toBeNull();
    expect(shownProject()).toBe(NEXT.projectId);
});

test('a switch goes through once the person leaves the conflict, and saves none of its edits', async () => {
    useDocument.getState().renameView(SKETCH.id, 'Dropped');
    useProject.getState().setConflict({ ...CONFLICT, views: [] });
    const switching = openProject(ENDPOINT_ID, NEXT.projectId);
    await until(() => useLeaveConflict.getState().answer !== null);
    useLeaveConflict.getState().answer!(true);

    expect(await switching).toBe('done');
    expect(shownProject()).toBe(NEXT.projectId);
    expect(machine.requests('project.save')).toEqual([]);
});

test.each([
    ['closing', closeProject],
    ['going Home', goHome],
    ['a move', () => moveToNewWindow()]
] as const)('a drawing the machine refuses is sent once on %s', async (_way, leave) => {
    installShell(async () => true);
    machine.answer('drawing.save', refuse);
    await act(async () => liveDrawing(SKETCH.id)!.addElement(BOX));

    await leave();
    expect(machine.requests('drawing.save')).toHaveLength(1);
});
