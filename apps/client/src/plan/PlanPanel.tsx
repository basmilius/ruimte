import { allSteps, effectiveChecks } from '@adecore/plan';
import { ErrorBoundary, CloseButton, Icon, Menu, Tooltip, SlidingColumn, ButtonGroup, IconButton, PanelHeader, SectionLabel } from '@adecore/ui';
import type { Plan } from '@ruimte/contracts';
import clsx from 'clsx';
import { ChevronDown, ChevronsDownUp, ChevronsUpDown, Copy, LockOpen, MoreHorizontal, Send } from 'lucide-react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { hasOverlayControls } from '@/desktop/bridge';
import { ActiveStepButton } from '@/plan/ActiveStepButton';
import {
    collapseAll,
    copyPlanMarkdown,
    expandAll,
    focusChat,
    planViewKey,
    sendResultsToChat,
    unlockPlanStepsAction,
    usePlanViewPrefs
} from '@/plan/plan-actions';
import { closePlanPanel, drawnPlanWidth, pickPlan, PLAN_MIN_WIDTH } from '@/plan/plan-panel-watch';
import { resultsText, type PlanFilter } from '@/plan/plan-view';
import { PlanList } from '@/plan/PlanList';
import { useChatPlans, usePlans } from '@/plan/plans';
import { useEndpointId } from '@/state/current-endpoint';
import { forkOriginIn } from '@/state/fork-origin';
import { endpointKey, useEndpointOfNode } from '@/state/keys';
import { useMachineOfNodeId } from '@/state/node-endpoint';
import { useShownPanel, useUi } from '@/state/ui';
import { useViewNodes } from '@/state/view-nodes';
import { usePanelGap } from '@/surface/panel-layout';
import { useInstantWidth } from '@/surface/useInstantWidth';
import { MIN_CANVAS_WIDTH, useWindowWidth } from '@/surface/useWindowWidth';
import { NodeMachineScope } from '@/workspace/node-machine';

/* Only the ids; the words a person reads are `planPanel.filters.<id>`, read inside the menu. */
const FILTERS: readonly PlanFilter[] = ['all', 'open', 'issues'];

function hasLockedStep(plan: Plan): boolean {
    return allSteps(plan.items).some((step) => effectiveChecks(plan, step) === 'agent');
}

/*
 * The plan of one chat, between the grid and the panels: a column of width 0 and inert while closed,
 * its contents mounted until the slide ends. `plan/panel-rules.ts` decides whether it is open.
 */
export function PlanPanel() {
    const gap = usePanelGap();
    const { t } = useTranslation('shell');
    const anchor = useUi((s) => s.planAnchor);
    const open = useUi((s) => s.planOpen);
    const rightOfIt = useShownPanel().open;
    const stored = useUi((s) => s.planWidth);
    const anchoredChatId = anchor?.chatId ?? '';
    const machine = useMachineOfNodeId(anchoredChatId);
    const endpointId = useEndpointOfNode({ machine }, useEndpointId());
    const found = usePlans((s) => s.byChat[endpointKey(endpointId, anchoredChatId)]?.find((entry) => entry.id === anchor?.planId) ?? null);
    /* The plan it showed last, so a panel closing because its plan went away still has something to slide out with. */
    const [shown, setShown] = useState<{ chatId: string; machine: string | undefined; plan: Plan } | null>(null);
    if (anchor !== null && found !== null && (shown?.plan !== found || shown.chatId !== anchor.chatId)) {
        setShown({ chatId: anchor.chatId, machine, plan: found });
    }
    const ref = useRef<HTMLElement>(null);
    const bounds = {
        min: PLAN_MIN_WIDTH,
        // Measured at drag time: the files panel beside it takes its share of the window too.
        max: (): number => {
            const column = ref.current;
            const grid = column?.closest('.ade-workspace')?.querySelector('.ade-workspace-center');
            return grid instanceof HTMLElement && column
                ? grid.clientWidth + column.clientWidth - gap - MIN_CANVAS_WIDTH
                : window.innerWidth - MIN_CANVAS_WIDTH;
        }
    };
    const width = drawnPlanWidth(stored, useWindowWidth());
    const instant = useInstantWidth();

    return (
        <SlidingColumn
            open={open}
            gap={gap}
            edge={false}
            width={width}
            bounds={bounds}
            instant={instant}
            ref={ref}
            onWidthChange={(next) => useUi.getState().setPlanWidth(next)}
        >
            {shown !== null && (
                <NodeMachineScope machine={shown.machine}>
                    <PlanHeader chatId={shown.chatId} plan={shown.plan} inset={open && !rightOfIt && hasOverlayControls()} />
                    {/* The header stays, so the panel can still be closed when a plan fails to draw. */}
                    <ErrorBoundary label={t('planPanel.failed')} resetKeys={[shown.plan.id]} className="min-h-0 grow">
                        <PlanList key={shown.plan.id} chatId={shown.chatId} plan={shown.plan} />
                    </ErrorBoundary>
                </NodeMachineScope>
            )}
        </SlidingColumn>
    );
}

function PlanHeader({ chatId, plan, inset }: { chatId: string; plan: Plan; inset: boolean }) {
    const { t } = useTranslation('shell');
    const endpointId = useEndpointId();
    const plans = useChatPlans(chatId);
    const title = useViewNodes((views, nodesOf) => forkOriginIn(views, nodesOf, chatId)?.title ?? null);
    const index = plans.findIndex((entry) => entry.id === plan.id);
    const results = resultsText(plan);
    const filter = usePlanViewPrefs((s) => s.filter);
    const collapseDone = usePlanViewPrefs((s) => s.collapseDone);
    const planKey = planViewKey(endpointId, chatId, plan.id);

    return (
        <PanelHeader className={clsx('app-drag', inset && 'toolbar-overlay-inset')}>
            <Tooltip label={t('planPanel.showChat')}>
                <SectionLabel render={<button type="button" onClick={() => focusChat(chatId)} />} className="min-w-0 truncate rounded-md hover:text-text">
                    {title ?? t('planPanel.chat')}
                </SectionLabel>
            </Tooltip>
            {plans.length > 1 && index >= 0 && (
                <Menu.Root>
                    <Menu.Trigger className="flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-text-muted tabular-nums hover:bg-surface-hover hover:text-text data-[popup-open]:bg-surface-active">
                        {t('planPanel.planOf', { number: plans.length - index, total: plans.length })}
                        <Icon icon={ChevronDown} size={12} />
                    </Menu.Trigger>
                    <Menu.Popup className="min-w-56">
                        {plans.map((entry) => (
                            <Menu.Item key={entry.id} onClick={() => pickPlan(entry.id)}>
                                <Menu.Check kind="radio" checked={entry.id === plan.id} />
                                <span className="min-w-0 truncate">{entry.meta.title}</span>
                            </Menu.Item>
                        ))}
                    </Menu.Popup>
                </Menu.Root>
            )}
            <ButtonGroup className="ml-auto shrink-0">
                {/* Keyed, or the step it holds on to of one plan is offered for the next. */}
                <ActiveStepButton key={planKey} chatId={chatId} plan={plan} planKey={planKey} />
                <Menu.Root>
                    <IconButton icon={MoreHorizontal} label={t('planPanel.actions')} render={<Menu.Trigger />} />
                    <Menu.Popup align="end" className="min-w-56">
                        <Menu.Label>{t('planPanel.show')}</Menu.Label>
                        <Menu.RadioGroup value={filter} onValueChange={(value: PlanFilter) => usePlanViewPrefs.getState().setFilter(value)}>
                            {FILTERS.map((id) => (
                                <Menu.RadioItem key={id} value={id}>
                                    {t(`planPanel.filters.${id}`)}
                                </Menu.RadioItem>
                            ))}
                        </Menu.RadioGroup>
                        <Menu.Separator />
                        <Menu.CheckboxItem checked={collapseDone} onCheckedChange={(checked) => usePlanViewPrefs.getState().setCollapseDone(checked)}>
                            {t('planPanel.collapseDone')}
                        </Menu.CheckboxItem>
                        <Menu.Item onClick={() => expandAll(planKey)}>
                            <Icon icon={ChevronsUpDown} size={14} /> {t('planPanel.expandAll')}
                        </Menu.Item>
                        <Menu.Item onClick={() => collapseAll(planKey, plan)}>
                            <Icon icon={ChevronsDownUp} size={14} /> {t('planPanel.collapseAll')}
                        </Menu.Item>
                        <Menu.Separator />
                        <Menu.Item onClick={() => copyPlanMarkdown(plan)}>
                            <Icon icon={Copy} size={14} /> {t('planPanel.copyMarkdown')}
                        </Menu.Item>
                        <Menu.Item disabled={results === null} onClick={() => sendResultsToChat(chatId, plan)}>
                            <Icon icon={Send} size={14} /> {t('planPanel.sendResults')}
                        </Menu.Item>
                        <Menu.Separator />
                        <Menu.Item disabled={!hasLockedStep(plan)} onClick={() => unlockPlanStepsAction(chatId, plan.id, null)}>
                            <Icon icon={LockOpen} size={14} /> {t('planPanel.unlockAll')}
                        </Menu.Item>
                    </Menu.Popup>
                </Menu.Root>
                <CloseButton label={t('planPanel.close')} onClick={closePlanPanel} />
            </ButtonGroup>
        </PanelHeader>
    );
}
