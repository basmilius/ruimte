import { afterEach, describe, expect, test } from 'bun:test';
import { useChats } from '@adecore/agents-react/state';
import type { ChatRequestSummary, ProjectCanvasView, ProjectView } from '@ruimte/contracts';
import { act } from 'react';
import { startAttentionWatch, useAttention } from '@/state/attention';
import { useDocument } from '@/state/document';
import { endpointKey, splitKey } from '@/state/keys';
import { mount, until, type Mounted } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const MAIN: ProjectCanvasView = {
    kind: 'canvas',
    id: 'main',
    name: 'Main',
    nodes: [{ id: 'asking', kind: 'chat', title: 'Asking', x: 0, y: 0, w: 560, h: 360 }],
    texts: [],
    edges: [],
    layouts: []
};
const LATER: ProjectView = { kind: 'chat', id: 'later', name: 'Later', node: {} };

let workspace: FakeWorkspace;
let page: Mounted;
let stopAttention: (() => void) | null = null;

function waitingCount(): string | null {
    return page.host.querySelector('button[aria-label="Next node that needs you, in any view"]')?.textContent ?? null;
}

afterEach(async () => {
    await page.unmount();
    stopAttention?.();
    stopAttention = null;
    useAttention.getState().setUnseen(new Set());
    workspace.close();
});

describe('the count of what needs you in the dock', () => {
    test('counts a node that comes into the project while no chat changed', async () => {
        workspace = await openFakeWorkspace(new FakeMachine(), { views: [MAIN] }, { activeViewId: MAIN.id, views: {} });
        page = mount();
        await page.renderApp();
        await until(() => Object.keys(useChats.getState().statusByKey).some((key) => splitKey(key).id === 'asking'));
        await act(async () => {
            useChats.setState((state) => {
                const [key, row] = Object.entries(state.statusByKey).find(([each]) => splitKey(each).id === 'asking')!;
                const waiting = { ...row, info: { ...row.info, status: 'needs-you' as const } };
                const statusByKey = { ...state.statusByKey, [key]: waiting, [endpointKey(splitKey(key).endpointId, LATER.id)]: waiting };

                return { statusByKey, activityByKey: statusByKey };
            });
        });
        await until(() => waitingCount() === '1');

        await act(async () => useDocument.setState((state) => ({ views: [...state.views, LATER] })));
        await until(() => waitingCount() === '2');
    });

    test('counts a turn that failed out of sight apart from one that finished', async () => {
        const machine = new FakeMachine();
        machine.answer('push.attention', () => ({ entries: [], marksFrom: 0, turns: true }));
        workspace = await openFakeWorkspace(machine, { views: [MAIN, LATER] }, { activeViewId: MAIN.id, views: {} });
        stopAttention = startAttentionWatch();
        page = mount();
        await page.renderApp();
        await until(() => Object.keys(useChats.getState().statusByKey).some((key) => splitKey(key).id === 'asking'));
        const count = (label: string): string | null => page.host.querySelector(`button[aria-label="${label}"]`)?.textContent ?? null;
        await act(async () => {
            const { statusByKey: before } = useChats.getState();
            const [key, row] = Object.entries(before).find(([each]) => splitKey(each).id === 'asking')!;
            const later = endpointKey(splitKey(key).endpointId, LATER.id);
            const statusByKey = { ...before, [later]: { ...row, info: { ...row.info, status: 'idle' as const, failure: { at: 1, kind: 'error' as const } } } };

            useChats.setState({ statusByKey, activityByKey: statusByKey });
            machine.emit('push.attention', { nodeId: LATER.id, issuedAt: 100, readThrough: 0 });
        });

        await until(() => count('Next agent that failed while you were away') === '1');
        expect(count('Next agent that finished while you were away')).toBeNull();

        await act(async () => machine.emit('push.attention', { nodeId: LATER.id, issuedAt: 100, readThrough: 100 }));
        await until(() => count('Next agent that failed while you were away') === null);
    });

    test('its tooltip says what each node asks, the one that waited longest first', async () => {
        workspace = await openFakeWorkspace(new FakeMachine(), { views: [MAIN, LATER] }, { activeViewId: MAIN.id, views: {} });
        page = mount();
        await page.renderApp();
        await until(() => Object.keys(useChats.getState().statusByKey).some((key) => splitKey(key).id === 'asking'));
        const question = (createdAt: number, text: string): ChatRequestSummary => ({
            requestId: text,
            itemId: text,
            kind: 'question',
            createdAt,
            question: { questions: [{ id: 'q', header: 'Question', question: text, choices: [], multiSelect: false }] }
        });
        await act(async () => {
            useChats.setState((state) => {
                const [key, row] = Object.entries(state.statusByKey).find(([each]) => splitKey(each).id === 'asking')!;
                const waiting = (requests: ChatRequestSummary[]) => ({ ...row, info: { ...row.info, status: 'needs-you' as const, requests } });
                const statusByKey = {
                    ...state.statusByKey,
                    [key]: waiting([question(2_000, 'Which database?')]),
                    [endpointKey(splitKey(key).endpointId, LATER.id)]: waiting([question(1_000, 'Ship it today?')])
                };

                return { statusByKey, activityByKey: statusByKey };
            });
        });
        await until(() => waitingCount() === '2');

        const button = page.host.querySelector<HTMLButtonElement>('button[aria-label="Next node that needs you, in any view"]')!;
        await act(async () => {
            button.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true, pointerType: 'mouse' }));
            button.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' }));
            button.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
            button.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
        });
        await until(() => document.querySelector('[role="tooltip"]') !== null);
        const text = document.querySelector('[role="tooltip"]')!.textContent!;
        expect(text).toContain('Later: Asks: Ship it today?');
        expect(text).toContain('Asking: Asks: Which database?');
        expect(text.indexOf('Later:')).toBeLessThan(text.indexOf('Asking:'));
    });
});
