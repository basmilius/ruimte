import { messageOf } from '@adecore/ui';
import i18next from 'i18next';
import { titleHere } from '@/i18n/title-here';
import { followStart, startAfterApprovalFailed } from '@/launches/actions';
import type { LaunchApprovalAnswers } from '@/prompts/ruimte-prompts';
import { useToasts } from '@/state/toasts';
import { machineTransport } from '@/transport';

/*
 * A person's answer to an approval card, straight to the machine that holds it. What the start after a yes still asks
 * (a port that is taken, a launch that changed again), and why it failed, reach the person as a start of their own would.
 */
export const launchApprovalAnswers: LaunchApprovalAnswers = {
    approve: async (endpointId, approval, source) => {
        const link = machineTransport(endpointId);
        const result = await link.request('launch.approve', { requestId: approval.requestId });

        if (!result.accepted) {
            return false;
        }

        // After the card, which the machine first holds to what the person read; the rest of the source starts nothing.
        if (source !== undefined) {
            try {
                await link.request('launches.approveSource', { projectId: approval.projectId, extension: source.extension, source: source.id });
            } catch (e) {
                useToasts.getState().show({
                    kind: 'error',
                    title: i18next.t('prompts:launchApproval.approveSourceFailed', { name: titleHere(source) }),
                    description: messageOf(e)
                });
            }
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
