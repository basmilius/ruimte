import { beforeEach, describe, expect, test } from 'bun:test';
import type { Plan, PlanOfChat } from '@ruimte/contracts';
import { PlanClient } from '@/plan/plan-client';
import { findPlan, PlanSync, plansOf, subscribePlanCreated, usePlans } from '@/plan/plans';
import { TransportError } from '@/transport-api/transport';
import { FakeMachine } from '../../testing/fake-machine';
import { turnOver } from '../../testing/settle';

function planOf(id: string, createdAt: string, rev = 1): Plan {
    return {
        id,
        rev,
        createdAt,
        meta: { title: id, kind: 'steps', checks: 'anyone' },
        items: [
            { type: 'step', id: 'one', title: 'One' },
            { type: 'step', id: 'locked', title: 'Locked', checks: 'agent' }
        ]
    };
}

let transport: FakeMachine;
let listed: PlanOfChat[];

beforeEach(() => {
    usePlans.setState({ byChat: {}, loaded: {}, unseen: {} });
    listed = [];
    transport = new FakeMachine();
    transport.drop();
    transport.answer('plan.list', () => ({ plans: listed }));
    transport.answer('plan.apply', () => ({ plan: { ...listed[0]!.plan, rev: listed[0]!.plan.rev + 1 } }));
});

describe('the plans of a machine', () => {
    test('asked for when the socket opens, newest first, and not known before that', async () => {
        listed = [
            { chatId: 'chat-a', plan: planOf('older', '2026-09-16T10:00:00Z') },
            { chatId: 'chat-a', plan: planOf('newer', '2026-09-16T11:00:00Z') }
        ];
        const sync = new PlanSync('local', transport);
        expect(findPlan('local', 'chat-a', 'gone')).toBeUndefined();
        transport.reopen();
        await turnOver();
        expect(plansOf('local', 'chat-a').map((plan) => plan.id)).toEqual(['newer', 'older']);
        expect(findPlan('local', 'chat-a', 'gone')).toBeNull();
        sync.dispose();
        expect(plansOf('local', 'chat-a')).toEqual([]);
    });

    test('follows changes and removals, and never takes an older rev over a newer one', () => {
        const sync = new PlanSync('local', transport);
        transport.emit('plan.changed', { chatId: 'chat-a', plan: planOf('p', '2026-09-16T10:00:00Z', 4) });
        transport.emit('plan.changed', { chatId: 'chat-a', plan: planOf('p', '2026-09-16T10:00:00Z', 3) });
        expect(plansOf('local', 'chat-a')[0]?.rev).toBe(4);
        transport.emit('plan.removed', { chatId: 'chat-a', planId: 'p' });
        expect(plansOf('local', 'chat-a')).toEqual([]);
        sync.dispose();
    });

    test('tells who listens about a new plan, which a change does not', () => {
        const sync = new PlanSync('local', transport);
        const heard: string[] = [];
        const off = subscribePlanCreated((endpointId, chatId, planId) => heard.push(`${endpointId}:${chatId}:${planId}`));
        transport.emit('plan.changed', { chatId: 'chat-a', plan: planOf('p', '2026-09-16T10:00:00Z') });
        transport.emit('plan.created', { chatId: 'chat-a', planId: 'p' });
        expect(heard).toEqual(['local:chat-a:p']);
        off();
        sync.dispose();
    });

    test('a dot for an unseen plan goes with the plan', () => {
        usePlans.getState().putPlan('local', 'chat-a', planOf('p', '2026-09-16T10:00:00Z'));
        usePlans.getState().markUnseen('local', 'chat-a', 'p');
        usePlans.getState().removePlan('local', 'chat-a', 'p');
        expect(usePlans.getState().unseen).toEqual({});
    });
});

describe('a person changing a plan', () => {
    beforeEach(() => {
        transport.reopen();
        listed = [{ chatId: 'chat-a', plan: planOf('p', '2026-09-16T10:00:00Z') }];
        usePlans.getState().setMachinePlans('local', listed);
    });

    test('the tick shows at once and the answer takes its place', async () => {
        const client = new PlanClient(
            () => transport,
            () => '2026-09-16T12:00:00Z'
        );
        const done = client.apply('local', 'chat-a', 'p', [{ op: 'set', ids: ['one'], state: 'done' }]);
        const shown = plansOf('local', 'chat-a')[0]!;
        expect(shown.items[0]).toMatchObject({ state: 'done', by: 'person', at: '2026-09-16T12:00:00Z' });
        expect((await done).id).toBe('p');
        expect(plansOf('local', 'chat-a')).toEqual([{ ...listed[0]!.plan, rev: 2 }]);
        expect(plansOf('local', 'chat-a')[0]!.items[0]).not.toHaveProperty('state');
        expect(transport.requests('plan.apply')).toEqual([{ chatId: 'chat-a', planId: 'p', ops: [{ op: 'set', ids: ['one'], state: 'done' }] }]);
    });

    test('a step only the agent checks is refused here, without asking the machine', async () => {
        const client = new PlanClient(() => transport);
        await expect(client.apply('local', 'chat-a', 'p', [{ op: 'set', ids: ['locked'], state: 'done' }])).rejects.toMatchObject({ code: 'step-locked' });
        expect(transport.requests('plan.apply')).toEqual([]);
    });

    test('a refusal from the machine puts the plan back at the rev the machine has, so the next change of the agent still lands', async () => {
        transport.answer('plan.apply', () => {
            throw new TransportError('step-locked', 'Only the agent checks "one"');
        });
        const client = new PlanClient(() => transport);
        for (let attempt = 0; attempt < 2; attempt += 1) {
            await expect(client.apply('local', 'chat-a', 'p', [{ op: 'set', ids: ['one'], state: 'done' }])).rejects.toThrow('Only the agent checks "one"');
        }
        expect(plansOf('local', 'chat-a')[0]!.items[0]).not.toHaveProperty('state');
        expect(plansOf('local', 'chat-a')[0]!.rev).toBe(1);
        const byAgent = {
            ...planOf('p', '2026-09-16T10:00:00Z', 2),
            meta: { title: 'Renamed by the agent', kind: 'steps' as const, checks: 'anyone' as const }
        };
        // A socket that never dropped, so no list comes to set things right.
        transport.drop();
        const sync = new PlanSync('local', transport);
        transport.emit('plan.changed', { chatId: 'chat-a', plan: byAgent });
        expect(plansOf('local', 'chat-a')[0]).toEqual(byAgent);
        sync.dispose();
    });
});
