import { planProgress, stepState } from '@adecore/plan';
import type { Plan, PlanItem } from '@ruimte/contracts';
import type * as Project from '../../../../../packages/extension/project';
import { ExtensionRefusal } from '../refusal.ts';
import { assertInProject, type ProjectCallHandlers } from './call.ts';

function summaryOf({ id, createdAt, meta, items }: Plan): Project.PlanSummary {
    const { finished, total } = planProgress(items);

    return { id, title: meta.title, kind: meta.kind, done: finished, total, createdAt: Date.parse(createdAt) };
}

function itemOf(item: PlanItem): Project.PlanItem {
    const { id, type, title, description = null } = item;
    const under = item.type === 'section' ? item.items : item.type === 'step' ? (item.steps ?? []) : [];

    return {
        id,
        type,
        title,
        description,
        state: item.type === 'step' ? stepState(item) : null,
        note: item.type === 'step' ? (item.note ?? null) : null,
        items: under.map(itemOf)
    };
}

export const plansCalls: ProjectCallHandlers<'plans'> = {
    'plans.list': async (context, chat) => {
        assertInProject(context, 'chat', chat.id);

        return (await context.machine.chats().plans(chat.id)).map(summaryOf);
    },
    'plans.read': async (context, chat, options) => {
        assertInProject(context, 'chat', chat.id);

        const plans = await context.machine.chats().plans(chat.id);
        const wanted = options?.plan?.id;
        const plan = wanted === undefined ? plans.at(-1) : plans.find(({ id }) => id === wanted);

        if (plan === undefined) {
            if (wanted === undefined) {
                return null;
            }

            throw new ExtensionRefusal('not-found', `The chat ${chat.id} has no plan ${wanted}`);
        }

        return { ...summaryOf(plan), summary: plan.meta.summary ?? null, status: plan.meta.status ?? null, items: plan.items.map(itemOf) };
    }
};
