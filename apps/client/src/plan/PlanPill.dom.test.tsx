import { afterEach, describe, expect, test } from 'bun:test';
import { useChats } from '@adecore/agents-react/state';
import type { Plan } from '@ruimte/contracts';
import { act, Profiler } from 'react';
import { PlanPill } from '@/plan/PlanPill';
import { usePlans } from '@/plan/plans';
import { currentEndpointId } from '@/state/current-endpoint';
import { endpointKey } from '@/state/keys';
import { useUi } from '@/state/ui';
import { chatInfoOf } from '../../testing/chat-info';
import { mount, type Mounted } from '../../testing/dom';

const PLAN: Plan = {
    id: 'plan-1',
    rev: 1,
    createdAt: '2026-11-04T09:00:00.000Z',
    meta: { title: 'Ship it', kind: 'steps', checks: 'anyone' },
    items: [
        { type: 'step', id: 's1', title: 'Step 1', state: 'active' },
        { type: 'step', id: 's2', title: 'Step 2', state: 'done' }
    ]
};

let page: Mounted | null = null;

afterEach(async () => {
    await page?.unmount();
    page = null;
    useChats.setState({ byKey: {}, statusByKey: {}, activityByKey: {} });
    usePlans.getState().forget(currentEndpointId());
    useUi.setState({ planAnchor: null });
});

describe('PlanPill', () => {
    test('skips chat and UI subscriptions when no plan exists, and ignores streaming deltas once a plan exists', async () => {
        const endpointId = currentEndpointId();
        const key = endpointKey(endpointId, 'chat-1');
        let renders = 0;

        page = mount();
        await page.render(
            <Profiler
                id="plan-pill"
                onRender={() => {
                    renders += 1;
                }}
            >
                <PlanPill chatId="chat-1" />
            </Profiler>
        );

        const afterMount = renders;

        expect(page.host.textContent).toBe('');

        // Chat status transitions and plan anchor updates do not wake PlanPill when the chat has no plans.
        await act(async () => {
            useChats.getState().status(key, chatInfoOf('chat-1', { status: 'running' }));
            useUi.setState({ planAnchor: { chatId: 'chat-1', planId: 'plan-1', dismissed: false } });
        });
        expect(renders).toBe(afterMount);

        await act(async () => {
            useChats
                .getState()
                .reset(key, chatInfoOf('chat-1', { status: 'idle' }), [
                    { id: 'a1', kind: 'assistant', createdAt: 1, turnId: null, text: 'Hi', streaming: true }
                ]);
            usePlans.getState().putPlan(endpointId, 'chat-1', PLAN);
        });

        expect(page.host.textContent).toContain('1/2');
        expect(page.host.querySelector('.animate-spin')).toBeNull();

        const afterPlan = renders;

        // Streaming text deltas mutate `byKey` without touching `statusByKey`; PlanPill does not re-render.
        await act(async () => {
            useChats.getState().apply(key, { type: 'delta', itemId: 'a1', text: ' there' });
        });
        expect(renders).toBe(afterPlan);
        expect(page.host.querySelector('.animate-spin')).toBeNull();

        await act(async () => {
            useChats.getState().status(key, chatInfoOf('chat-1', { status: 'running' }));
        });
        expect(renders).toBeGreaterThan(afterPlan);
        expect(page.host.querySelector('.animate-spin')).not.toBeNull();
    });
});
