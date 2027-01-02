import { messageOf } from '@adecore/ui';
import { oneSourceOf, type LaunchApproval, type LaunchHeld } from '@ruimte/contracts';
import i18next from 'i18next';
import { titleHere } from '@/i18n/title-here';
import { followStart, startAfterApprovalFailed } from '@/launches/actions';
import { shownLaunches } from '@/launches/model';
import { useLaunches, type LaunchOwner } from '@/launches/state';
import type { LaunchApprovalAnswers } from '@/prompts/launch-answers';
import { endpointKey } from '@/state/keys';
import { useToasts } from '@/state/toasts';
import { visibleText } from '@/surface/visible-text';
import { machineTransport } from '@/transport';
import { TransportError } from '@/transport-api/transport';

interface LeftOut {
    title: string;
    description: string;
}

/*
 * What a yes to all of a source left out: launches that changed while the person read them are not what they said yes to.
 * `held` are those of the card, whose start is held again; `changed` are ids of the others.
 */
function leftOutOf(owner: LaunchOwner, approval: LaunchApproval, held: readonly LaunchHeld[], changed: readonly string[], total: number): LeftOut {
    const source = oneSourceOf(approval.held);
    const name = source === null ? approval.name : titleHere(source);
    const document = useLaunches.getState().documents[endpointKey(owner.endpointId, owner.projectId)];
    const names = new Map((document === undefined ? [] : shownLaunches(document)).map((launch) => [launch.id, launch.name]));
    const named = (ids: readonly string[]): string => ids.map((id) => visibleText(names.get(id) ?? id)).join(', ');
    // One the source stopped listing waits on nobody.
    const gone = changed.filter((id) => document !== undefined && !names.has(id));
    const waiting = [
        ...held.map(({ launchId, name: called }) => visibleText(called ?? launchId)),
        ...changed.filter((id) => !gone.includes(id)).map((id) => named([id]))
    ];
    const nothing = held.length + changed.length >= total;

    return {
        title: i18next.t(nothing ? 'prompts:launchApproval.nothingApproved' : 'prompts:launchApproval.leftOut', { name }),
        description: [
            ...(held.length > 0 && !nothing ? [i18next.t('prompts:launchApproval.notStarted', { name: visibleText(approval.name) })] : []),
            ...(gone.length > 0 ? [i18next.t('prompts:launchApproval.leftOutGone', { names: named(gone) })] : []),
            ...(waiting.length > 0 ? [i18next.t('prompts:launchApproval.leftOutNames', { names: waiting.join(', ') })] : [])
        ].join(' ')
    };
}

function sayNotStarted(name: string): void {
    useToasts.getState().show({
        kind: 'error',
        title: i18next.t('prompts:launchApproval.heldAgain', { name: visibleText(name) }),
        description: i18next.t('prompts:launchApproval.heldAgainWhy')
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
        const owner = { endpointId, projectId: approval.projectId };
        const total = approval.held.length + others.length;
        const result = await link.request('launch.approve', { requestId: approval.requestId }).catch((e: unknown) => {
            // The card changed, so the others were never asked for. The machine's sentence names the launch of the card alone.
            if (others.length > 0 && e instanceof TransportError && e.code === 'launch-changed') {
                const { title, description } = leftOutOf(
                    owner,
                    approval,
                    approval.held,
                    others.map(({ launchId }) => launchId),
                    total
                );

                throw new Error(`${title}. ${description}`, { cause: e });
            }

            throw e;
        });

        if (!result.accepted) {
            return false;
        }

        const source = oneSourceOf(approval.held);
        // The start read the launches again and found something else than the person said yes to.
        const held = result.start?.outcome === 'held' ? (result.start.held ?? approval.held) : [];
        let toldHeld = held.length === 0;

        // After the card, which the machine first holds to what the person read; the others start nothing.
        if (source !== null && others.length > 0) {
            try {
                const { changed } = await link.request('launches.approveSource', {
                    projectId: approval.projectId,
                    extension: source.extension,
                    source: source.id,
                    launches: others.map(({ launchId, digest }) => ({ launchId, digest }))
                });

                if (held.length + changed.length > 0) {
                    useToasts.getState().show({ kind: 'error', ...leftOutOf(owner, approval, held, changed, total) });
                    toldHeld = true;
                }
            } catch (e) {
                useToasts.getState().show({
                    kind: 'error',
                    title: i18next.t('prompts:launchApproval.approveSourceFailed', { name: titleHere(source) }),
                    description: messageOf(e)
                });
            }
        }

        if (!toldHeld) {
            sayNotStarted(approval.name);
        }

        if (result.failed !== undefined) {
            startAfterApprovalFailed(approval.name, result.failed);
        } else if (result.start !== undefined) {
            followStart(owner, approval.launchId, { restart: approval.restart, replace: false, approve: false, cards: true }, result.start, approval.name);
        }

        return true;
    },
    decline: async (endpointId, requestId) => (await machineTransport(endpointId).request('launch.decline', { requestId })).accepted
};
