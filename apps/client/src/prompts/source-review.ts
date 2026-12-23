import { useAsyncAction } from '@adecore/ui';
import { oneSourceOf, type LaunchApproval, type LaunchHeld, type LaunchWaiting } from '@ruimte/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { titleHere } from '@/i18n/title-here';
import { launchesWaitingWith } from '@/prompts/ruimte-prompts';

/* The second step of a launch's card, on which a person reads everything a yes to all of a source covers. */
interface OpenReview {
    heading: string;
    body: string;
    confirm: string;
    /* The launches of the card first, then the others that wait. A yes covers these and nothing else. */
    held: readonly LaunchHeld[];
    /* What the yes names beside the card, with the digest of each as it is on screen. */
    others: readonly LaunchWaiting[];
}

export interface SourceReview {
    /* The words of the button that opens the list; null when no other launch of the source waits. */
    offer: string | null;
    open: OpenReview | null;
    loading: boolean;
    failure: string | null;
    show(): void;
    back(): void;
}

/*
 * The way from the card of one launch to a yes for all that waits of its source. The list stays as it was read while it is
 * open, so what a person approves is what is on screen; the machine leaves out what changed since.
 */
export function useSourceReview(endpointId: string, approval: LaunchApproval | undefined): SourceReview {
    const { t } = useTranslation('prompts');
    const [others, setOthers] = useState<readonly LaunchWaiting[] | null>(null);
    const step = useAsyncAction();
    const source = approval === undefined ? null : oneSourceOf(approval.held);
    const total = approval?.sourceWaiting ?? 0;
    const base = { loading: step.busy, failure: step.failure, back: () => setOthers(null) };

    // What a changed card and the list beside it show is what the file said before.
    if (approval === undefined || source === null || approval.changed) {
        return { ...base, offer: null, open: null, show: () => undefined };
    }

    const { held, name, restart } = approval;
    const title = titleHere(source);

    const show = (): void => {
        void step.run(async () => {
            const waiting = await launchesWaitingWith(endpointId, approval);

            setOthers(waiting.filter(({ launchId }) => !held.some((launch) => launch.launchId === launchId)));
        });
    };

    return {
        ...base,
        show,
        offer: total > held.length ? t('launchApproval.approveSource', { total, name: title }) : null,
        open:
            others === null
                ? null
                : {
                      heading: t('launchApproval.sourceHeading', { total: held.length + others.length, name: title }),
                      body: t('launchApproval.sourceBody', { name }),
                      confirm: restart ? t('launchApproval.confirmSourceRestart') : t('launchApproval.confirmSource'),
                      held: [...held, ...others],
                      others
                  }
    };
}
