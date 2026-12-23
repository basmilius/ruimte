import { messageOf } from '@adecore/ui';
import { oneSourceOf } from '@ruimte/contracts';
import i18next from 'i18next';
import { titleHere } from '@/i18n/title-here';
import { followStart, startAfterApprovalFailed } from '@/launches/actions';
import { shownLaunches } from '@/launches/model';
import { useLaunches, type LaunchOwner } from '@/launches/state';
import type { LaunchApprovalAnswers } from '@/prompts/ruimte-prompts';
import { endpointKey } from '@/state/keys';
import { useToasts } from '@/state/toasts';
import { visibleText } from '@/surface/visible-text';
import { machineTransport } from '@/transport';

/* Launches that changed while the person read the list are not what they said yes to, and still wait. */
function sayLeftOut(owner: LaunchOwner, source: string, changed: readonly string[]): void {
    const document = useLaunches.getState().documents[endpointKey(owner.endpointId, owner.projectId)];
    const names = new Map((document === undefined ? [] : shownLaunches(document)).map((launch) => [launch.id, launch.name]));

    useToasts.getState().show({
        kind: 'error',
        title: i18next.t('prompts:launchApproval.leftOut', { name: source }),
        description: i18next.t('prompts:launchApproval.leftOutNames', { names: changed.map((id) => visibleText(names.get(id) ?? id)).join(', ') })
    });
}

/*
 * A person's answer to an approval card, straight to the machine that holds it. What the start after a yes still asks
 * (a port that is taken, a launch that changed again), and why it failed, reach the person as a start of their own would.
 */
export const launchApprovalAnswers: LaunchApprovalAnswers = {
    sourceWaiting: async (endpointId, approval) => {
        const source = oneSourceOf(approval.held);

        if (source === null) {
            return [];
        }

        const { launches } = await machineTransport(endpointId).request('launches.sourceWaiting', {
            projectId: approval.projectId,
            extension: source.extension,
            source: source.id
        });

        return launches;
    },
    approve: async (endpointId, approval, others = []) => {
        const link = machineTransport(endpointId);
        const result = await link.request('launch.approve', { requestId: approval.requestId });

        if (!result.accepted) {
            return false;
        }

        const source = oneSourceOf(approval.held);

        // After the card, which the machine first holds to what the person read; the others start nothing.
        if (source !== null && others.length > 0) {
            try {
                const { changed } = await link.request('launches.approveSource', {
                    projectId: approval.projectId,
                    extension: source.extension,
                    source: source.id,
                    launches: others.map(({ launchId, digest }) => ({ launchId, digest }))
                });

                if (changed.length > 0) {
                    sayLeftOut({ endpointId, projectId: approval.projectId }, titleHere(source), changed);
                }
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
