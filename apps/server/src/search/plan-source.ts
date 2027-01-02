import { allSteps, planProgress } from '@adecore/plan';
import type { Plan, ProjectSearchHit, ProjectSearchResult } from '@ruimte/contracts';
import { FileCache } from '../disk/file-cache.ts';
import type { PlanStore } from '../plans/plan-store.ts';
import type { SearchedChat } from './chat-sources.ts';
import type { SearchSource, SourceFound, SourceSearch } from './project-search.ts';
import { titleMatcher } from './title-match.ts';

const KEPT_PLANS = 5000;

interface PlanSourceDeps {
    chatsOf(projectId: string): readonly SearchedChat[];
    plans: Pick<PlanStore, 'read' | 'pathOf'>;
}

/* The title and the steps of every plan, one hit per plan. */
export class PlanSource implements SearchSource {
    private readonly deps: PlanSourceDeps;
    private readonly kept = new FileCache<Plan[]>({ limit: KEPT_PLANS, sizeOf: (plans) => plans.length });

    constructor(deps: PlanSourceDeps) {
        this.deps = deps;
    }

    async find({ projectId, query, stopped }: SourceSearch): Promise<SourceFound> {
        const match = titleMatcher(query);
        const hits: ProjectSearchHit[] = [];
        const failed: ProjectSearchResult['failed'] = [];

        for (const { chatId, title: chatTitle } of this.deps.chatsOf(projectId)) {
            if (stopped()) {
                break;
            }

            try {
                const plans = await this.kept.get(chatId, [this.deps.plans.pathOf(chatId)], () => this.deps.plans.read(chatId));

                hits.push(...plans.flatMap((plan) => hitOf(plan, match, chatId, chatTitle)));
            } catch {
                failed.push({ title: chatTitle, reason: 'The plans of this chat could not be read' });
            }
        }

        return { hits, failed };
    }

    release(): void {
        this.kept.clear();
    }
}

function hitOf(plan: Plan, match: ReturnType<typeof titleMatcher>, chatId: string, chatTitle: string): ProjectSearchHit[] {
    const inTitle = match(plan.meta.title);
    const step = inTitle === null ? allSteps(plan.items).find((candidate) => match(candidate.title) !== null) : undefined;
    const found = inTitle ?? (step === undefined ? null : match(step.title));

    if (found === null) {
        return [];
    }

    const { finished, total } = planProgress(plan.items);

    return [
        {
            type: 'plan',
            chatId,
            planId: plan.id,
            title: plan.meta.title,
            ...(step === undefined ? {} : { stepId: step.id }),
            finished,
            total,
            chatTitle,
            ...found,
            at: Date.parse(plan.createdAt) || 0
        }
    ];
}
