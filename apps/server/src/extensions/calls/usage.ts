import { totalTokensOf } from '@ruimte/contracts';
import { ExtensionRefusal } from '../refusal.ts';
import type { ProjectCallHandlers } from './call.ts';

// A week, as the person's own page of usage opens with.
const DEFAULT_DAYS = 7;
const DAY_MS = 86_400_000;

/* A sum of unknown prices stays unknown rather than zero. */
function addCost(total: number | null, cost: number | null): number | null {
    return cost === null ? total : (total ?? 0) + cost;
}

function daysBefore(day: string, days: number): string {
    return new Date(Date.parse(`${day}T00:00:00Z`) - days * DAY_MS).toISOString().slice(0, 10);
}

/* Accounts and the names of other projects never cross: an extension with `usage.read` asked for neither. */
export const usageCalls: ProjectCallHandlers<'usage'> = {
    'usage.summary': async ({ machine, projectId }, options = {}) => {
        const usage = machine.usage();
        const to = options.to ?? usage.today();
        const from = options.from ?? daysBefore(to, DEFAULT_DAYS - 1);

        if (from > to) {
            throw new ExtensionRefusal('refused', `${from} comes after ${to}`);
        }

        const summary = await usage.summary(from, to);
        const models = summary.models
            .map(({ provider, model, totals, costUsd }) => ({ provider, model, tokens: totalTokensOf(totals), costUsd }))
            .toSorted((left, right) => right.tokens - left.tokens);
        const project = summary.projects.find((candidate) => candidate.projectId === projectId);

        return {
            from: summary.from,
            to: summary.to,
            tokens: models.reduce((sum, model) => sum + model.tokens, 0),
            costUsd: models.reduce<number | null>((sum, model) => addCost(sum, model.costUsd), null),
            sessions: summary.sessions,
            models,
            project: project === undefined ? null : { tokens: totalTokensOf(project.totals), costUsd: project.costUsd }
        };
    },
    'usage.limits': ({ machine }) =>
        machine
            .usage()
            .limits()
            .providers.map(({ kind, plan, windows }) => ({
                provider: kind,
                plan,
                windows: windows.map(({ label, used, resetsAt }) => ({ label, used, resetsAt }))
            }))
};

export const providersCalls: ProjectCallHandlers<'providers'> = {
    'providers.list': async ({ machine }) =>
        (await machine.usage().providers())
            .filter(({ installed }) => installed)
            .map(({ kind, name, models }) => ({ id: kind, name, models: models.map((model) => ({ id: model.slug, name: model.name })) }))
};
