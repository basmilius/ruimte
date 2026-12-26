import { applyPlanOps } from '@adecore/plan';
import { ActionRefusal } from '@ruimte/actions';
import type { Plan, PlanPersonOp } from '@ruimte/contracts';
import { findPlan, usePlans } from '@/plan/plans';
import { TransportError, type Transport } from '@/transport-api/transport';

/*
 * A person's changes to a plan. The tick shows at once, from the same rules the daemon runs, and the
 * daemon's answer replaces it; a refusal puts the plan back as it was, unless something newer came in
 * meanwhile, which already says what the plan is. Either refusal comes back under its own code.
 */
export class PlanClient {
    private readonly transport: (endpointId: string) => Pick<Transport, 'request'> | null;
    private readonly now: () => string;

    constructor(transport: (endpointId: string) => Pick<Transport, 'request'> | null, now: () => string = () => new Date().toISOString()) {
        this.transport = transport;
        this.now = now;
    }

    async apply(endpointId: string, chatId: string, planId: string, ops: PlanPersonOp[]): Promise<Plan> {
        const transport = this.transport(endpointId);
        if (transport === null) {
            throw new ActionRefusal('offline', 'The machine of this project is not connected.');
        }
        const before = findPlan(endpointId, chatId, planId);
        if (!before) {
            throw new ActionRefusal('plan-not-found', `This chat has no plan ${planId}.`);
        }
        const local = applyPlanOps(before, ops, { actor: 'person', now: this.now() });
        if (!local.ok) {
            throw new ActionRefusal(local.code, local.message);
        }
        usePlans.getState().putPlan(endpointId, chatId, local.plan);
        try {
            const { plan } = await transport.request('plan.apply', { chatId, planId, ops });
            usePlans.getState().putPlan(endpointId, chatId, plan);
            return plan;
        } catch (error) {
            if (findPlan(endpointId, chatId, planId) === local.plan) {
                usePlans.getState().restorePlan(endpointId, chatId, before);
            }
            throw error instanceof TransportError ? new ActionRefusal(error.code, error.message) : error;
        }
    }
}
