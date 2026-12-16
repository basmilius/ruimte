import { useChats } from '@adecore/agents-react/state';
import { activeStepIds } from '@adecore/plan';
import { Icon, Pill, Tooltip } from '@adecore/ui';
import clsx from 'clsx';
import { CheckCheck, LoaderCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { openPlanFromPill } from '@/plan/plan-panel-watch';
import { hasFailedStep, planCounter } from '@/plan/plan-view';
import { useChatPlans, usePlans, type ChatPlans } from '@/plan/plans';
import { chatWorking } from '@/state/agent-work';
import { useEndpointId } from '@/state/current-endpoint';
import { endpointKey } from '@/state/keys';
import { useUi } from '@/state/ui';

function PlanPillContent({ chatId, plans }: { chatId: string; plans: ChatPlans }) {
    const { t } = useTranslation('plan');
    const endpointId = useEndpointId();
    const key = endpointKey(endpointId, chatId);
    const unseenId = usePlans((s) => s.unseen[key] ?? null);
    const anchoredPlanId = useUi((s) => (s.planAnchor?.chatId === chatId ? s.planAnchor.planId : null));
    const working = useChats((s) => chatWorking(s.statusByKey[key]));
    const plan = plans.find((entry) => entry.id === (unseenId ?? anchoredPlanId)) ?? plans[0];

    if (!plan) {
        return null;
    }

    const unseen = unseenId !== null;
    const failed = hasFailedStep(plan);
    const busy = working && activeStepIds(plan).length > 0;
    const label = [
        plan.meta.title,
        plans.length > 1 ? t('pill.count', { count: plans.length }) : null,
        unseen ? t('pill.unseen') : null,
        failed ? t('pill.failed') : null
    ]
        .filter((part): part is string => part !== null)
        .join('. ');

    return (
        <Tooltip label={label}>
            <Pill
                tone="raised"
                className="tabular-nums"
                icon={<Icon icon={busy ? LoaderCircle : CheckCheck} size={12} className={clsx(busy && 'animate-spin text-accent')} />}
                onClick={() => openPlanFromPill(chatId, plan.id)}
            >
                {planCounter(plan)}
                {(failed || unseen) && (
                    <span className="flex items-center gap-0.5" aria-hidden>
                        {failed && <span className="h-1.5 w-1.5 rounded-full bg-status-error" />}
                        {unseen && <span className="h-1.5 w-1.5 rounded-full bg-accent" />}
                    </span>
                )}
            </Pill>
        </Tooltip>
    );
}

/*
 * "6/11" in a chat's header, only while the chat has a plan. A red dot for a failed step, an
 * accent dot for a plan nobody has opened yet, and a small ring while the agent works on a step.
 * Pressing it puts the plan in the panel, even after the panel was closed.
 */
export function PlanPill({ chatId }: { chatId: string }) {
    const plans = useChatPlans(chatId);

    if (plans.length === 0) {
        return null;
    }

    return <PlanPillContent chatId={chatId} plans={plans} />;
}
