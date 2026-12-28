import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { Plan, ProjectNode } from '@ruimte/contracts';
import { act } from 'react';
import { startPlanPanelWatch } from '@/plan/plan-panel-watch';
import { usePlans } from '@/plan/plans';
import { liveCanvas } from '@/state/canvas';
import { currentEndpointId } from '@/state/current-endpoint';
import { useUi } from '@/state/ui';
import { clickOn, until } from '../../testing/dom';
import { openForkPage, OTHER_MACHINE, type ForkPage } from '../../testing/fork-page';

const CHAT: ProjectNode = { id: 'chat-planned', kind: 'chat', title: 'Planner', machine: OTHER_MACHINE, x: 0, y: 0, w: 560, h: 640, provider: 'claude' };
const PLAN: Plan = {
    id: 'plan-release',
    rev: 1,
    createdAt: '2026-11-04T09:00:00.000Z',
    meta: { title: 'Ship the release', kind: 'steps', checks: 'anyone' },
    items: [
        { type: 'step', id: 'migrate', title: 'Write the migration' },
        { type: 'step', id: 'test', title: 'Run the tests', state: 'done' }
    ]
};

let fork: ForkPage;
let stopWatch: () => void;

function button(match: (button: HTMLButtonElement) => boolean): HTMLButtonElement | null {
    return [...fork.page.host.querySelectorAll('button')].find(match) ?? null;
}

function pill(): HTMLButtonElement | null {
    return button((candidate) => candidate.textContent === '1/2');
}

function panelShown(): boolean {
    return fork.page.host.textContent!.includes('Write the migration');
}

beforeEach(async () => {
    fork = await openForkPage(CHAT);
    await act(async () => {
        liveCanvas('main')!.setViewport({ w: 1280, h: 800 });
        // The workspace's own machine answered that the chat has no plan, which is not its to say.
        usePlans.getState().setMachinePlans(currentEndpointId(), []);
    });
    stopWatch = startPlanPanelWatch();
});

afterEach(async () => {
    stopWatch();
    await fork.close();
});

describe('the plan of a chat that runs on another machine', () => {
    test('opens from its pill, and a tick goes to that machine', async () => {
        fork.there.answer('plan.apply', () => ({ plan: { ...PLAN, rev: 2 } }));
        await act(async () => fork.there.emit('plan.changed', { chatId: CHAT.id, plan: PLAN }));
        await until(() => pill() !== null);
        await clickOn(pill());
        await until(panelShown);

        await clickOn(button((candidate) => candidate.getAttribute('aria-label') === 'Open'));
        await until(() => fork.there.requests('plan.apply').length === 1);
        expect(fork.there.requests('plan.apply')[0]).toMatchObject({ chatId: CHAT.id, planId: PLAN.id });
        expect(fork.here.requests('plan.apply')).toEqual([]);
    });

    test('opens by itself when the chat makes it on screen, and is no plan nobody has seen', async () => {
        await act(async () => {
            fork.there.emit('plan.changed', { chatId: CHAT.id, plan: PLAN });
            fork.there.emit('plan.created', { chatId: CHAT.id, planId: PLAN.id });
        });
        await until(panelShown);
        // The watch looks again once a frame.
        await act(async () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));

        expect(useUi.getState().planOpen).toBe(true);
        expect(pill()!.querySelector('.bg-accent')).toBeNull();
    });
});
