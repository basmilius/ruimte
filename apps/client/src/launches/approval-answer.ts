import { followStart, startAfterApprovalFailed } from '@/launches/actions';
import type { LaunchApprovalAnswers } from '@/prompts/ruimte-prompts';
import { machineTransport } from '@/transport';

/*
 * A person's answer to a card that asks to approve a launch, straight to the machine that holds it. A yes resolves once
 * the machine approved what the card shows and tried the start; what that start still asks (a port that is taken, a
 * launch that changed again) and why it failed reach the person as a start of their own would.
 */
export const launchApprovalAnswers: LaunchApprovalAnswers = {
    approve: async (endpointId, approval) => {
        const result = await machineTransport(endpointId).request('launch.approve', { requestId: approval.requestId });

        if (!result.accepted) {
            return false;
        }

        if (result.failed !== undefined) {
            startAfterApprovalFailed(approval.name, result.failed);
        } else if (result.start !== undefined) {
            const owner = { endpointId, projectId: approval.projectId };

            followStart(owner, approval.launchId, { restart: approval.restart, replace: false, approve: false, cards: true }, result.start);
        }

        return true;
    },
    decline: async (endpointId, requestId) => (await machineTransport(endpointId).request('launch.decline', { requestId })).accepted
};
