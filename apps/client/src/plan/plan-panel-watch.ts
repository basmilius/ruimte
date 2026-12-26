import { clampColumnSize } from '@adecore/ui';
import { PlanPanelRules, type PlanClock, type PlanPanelIo } from '@/plan/panel-rules';
import { findPlan, subscribePlanCreated, usePlans } from '@/plan/plans';
import { subscribeCanvases } from '@/state/canvas';
import { currentEndpointId } from '@/state/current-endpoint';
import { useDocument } from '@/state/document';
import { chatsInSight, liveSight } from '@/state/in-sight';
import { endpointKey } from '@/state/keys';
import { useUi } from '@/state/ui';

export const PLAN_MIN_WIDTH = 320;
const PLAN_DEFAULT_WIDTH = 360;
// The grid beside the panel keeps at least this much, whatever the drag asks for.
export const MIN_GRID_WIDTH = 360;

/* The project may have been on a wider window than this one, so its stored width is clamped on the way in. */
export function drawnPlanWidth(stored: number | null, windowWidth: number): number {
    return clampColumnSize({ min: PLAN_MIN_WIDTH, max: () => windowWidth - MIN_GRID_WIDTH }, stored ?? PLAN_DEFAULT_WIDTH);
}

const windowClock: PlanClock = {
    setTimeout: (run, ms) => window.setTimeout(run, ms),
    clearTimeout: (handle) => window.clearTimeout(handle as number)
};

let rules: PlanPanelRules | null = null;

function uiIo(clock: PlanClock): PlanPanelIo {
    return {
        get: () => ({ anchor: useUi.getState().planAnchor, open: useUi.getState().planOpen }),
        set: (state) => useUi.getState().setPlanPanel(state),
        clock
    };
}

/* Rules that exist before the watch starts, for a press in a test or before boot; they see no chat in sight. */
function activeRules(): PlanPanelRules {
    return (rules ??= new PlanPanelRules(uiIo(windowClock)));
}

export function openPlanFromPill(chatId: string, planId: string): void {
    usePlans.getState().markSeen(currentEndpointId(), chatId);
    activeRules().pill(chatId, planId);
}

export function closePlanPanel(): void {
    activeRules().close();
}

export function pickPlan(planId: string): void {
    activeRules().pick(planId);
}

/*
 * Keeps the plan panel in line with what is on screen: which chats are in sight, which plans exist
 * and which were just made. The measuring runs once a frame at most, since a pan changes a canvas on
 * every pointer move.
 */
export function startPlanPanelWatch(clock: PlanClock = windowClock): () => void {
    rules?.dispose();
    const own = new PlanPanelRules(uiIo(clock));
    rules = own;

    const pass = (): void => {
        const ui = useUi.getState();
        const planWidth = ui.planOpen ? drawnPlanWidth(ui.planWidth, window.innerWidth) : 0;
        own.sight(chatsInSight(liveSight(), { planWidth }));
        const { planAnchor, planOpen } = useUi.getState();
        if (planAnchor === null) {
            return;
        }
        const endpointId = currentEndpointId();
        // Undefined is a machine that has not answered yet, which says nothing about the plan.
        if (findPlan(endpointId, planAnchor.chatId, planAnchor.planId) === null) {
            own.gone();
            return;
        }
        if (planOpen && usePlans.getState().unseen[endpointKey(endpointId, planAnchor.chatId)] === planAnchor.planId) {
            usePlans.getState().markSeen(endpointId, planAnchor.chatId);
        }
    };

    let queued = false;
    const schedule = (): void => {
        if (queued) {
            return;
        }
        queued = true;
        requestAnimationFrame(() => {
            queued = false;
            pass();
        });
    };

    const offCreated = subscribePlanCreated((endpointId, chatId, planId) => {
        // Measured now rather than a frame ago, so a plan made the moment its chat came up still counts.
        pass();
        if (endpointId !== currentEndpointId() || !own.created(chatId, planId)) {
            usePlans.getState().markUnseen(endpointId, chatId, planId);
        }
    });
    const offCanvases = subscribeCanvases(schedule);
    const offDocument = useDocument.subscribe(schedule);
    const offPlans = usePlans.subscribe(schedule);
    const offUi = useUi.subscribe((state, before) => {
        if (state.planAnchor !== before.planAnchor || state.planOpen !== before.planOpen || state.planWidth !== before.planWidth) {
            schedule();
        }
    });
    pass();
    return () => {
        offCreated();
        offCanvases();
        offDocument();
        offPlans();
        offUi();
        own.dispose();
        if (rules === own) {
            rules = null;
        }
    };
}
