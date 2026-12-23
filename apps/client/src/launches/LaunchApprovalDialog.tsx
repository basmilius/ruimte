import { Button, Dialog, FormError, Icon, ScrollArea, useAsyncAction } from '@adecore/ui';
import { oneSourceOf, type LaunchWaiting } from '@ruimte/contracts';
import { Play } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { titleHere } from '@/i18n/title-here';
import { launchApprovalAnswers } from '@/launches/approval-answer';
import { useLaunches, type LaunchesState } from '@/launches/state';
import { useSourceReview } from '@/prompts/source-review';
import { SourceReviewButton } from '@/prompts/SourceReviewButton';
import { startsGroup, useLaunchApprovals } from '@/state/launch-approvals';
import { HeldCommands } from '@/surface/HeldCommand';
import { fireAndForget } from '@/transport-api/transport';

type CardAsk = Extract<NonNullable<LaunchesState['ask']>, { kind: 'card' }>;

function close(): void {
    useLaunches.getState().setAsk(null);
}

/*
 * The card a start raised, asked here when the window shows no canvas whose prompt stack has it. Closing the dialog
 * without an answer leaves the card, which a canvas shows once one is on screen.
 */
export function LaunchApprovalDialog({ ask }: { ask: CardAsk | null }) {
    // The last question stays drawn while the dialog closes.
    const [shown, setShown] = useState(ask);

    if (ask !== null && ask !== shown) {
        setShown(ask);
    }

    return (
        <Dialog.Root open={ask !== null} onOpenChange={(open) => !open && close()}>
            <Dialog.Popup size="sm" className="flex max-h-[85vh] flex-col">
                {shown !== null && <Question key={shown.requestId} ask={shown} open={ask !== null} />}
            </Dialog.Popup>
        </Dialog.Root>
    );
}

function Question({ ask, open }: { ask: CardAsk; open: boolean }) {
    const { t } = useTranslation('prompts');
    const cards = useLaunchApprovals((state) => state.approvals[ask.owner.endpointId]);
    const approval = cards?.find((candidate) => candidate.requestId === ask.requestId);
    const [last, setLast] = useState(approval);
    const step = useAsyncAction();

    if (approval !== undefined && approval !== last) {
        setLast(approval);
    }

    const card = approval ?? last;
    const held = card?.held ?? ask.held;
    const group = startsGroup(ask.launchId, held);
    const source = oneSourceOf(held);
    const locked = step.busy || approval === undefined || approval.changed;
    // An answer takes the card down before the start after it is done, which is no news to the person who gave it.
    const gone = open && !step.busy && cards !== undefined && approval === undefined;
    // The last card too, so the list stays on screen while the yes to it runs and the dialog closes.
    const review = useSourceReview(ask.owner.endpointId, card);
    const list = review.open;
    const idle = card?.restart === true ? t('launchApproval.confirmRestart') : t('launchApproval.confirm');
    const asked = card === undefined ? t('launchApproval.headingUnnamed') : t('launchApproval.heading', { name: card.name });
    const runs = group && card !== undefined ? t('launchApproval.group', { name: card.name }) : t('launchApproval.body');
    // Says why the launches are not drawn: they are not, or may not be, what the file says now.
    const stale = approval?.changed === true ? t('launchApproval.changed', { name: approval.name }) : gone ? t('launchApproval.gone') : null;

    const approve = async (others?: readonly LaunchWaiting[]): Promise<void> => {
        if (approval === undefined) {
            return;
        }

        if (!(await launchApprovalAnswers.approve(ask.owner.endpointId, approval, others))) {
            throw new Error(t('error.expired'));
        }

        // The start after the yes may ask again (a port that is taken), which replaces this question.
        if (useLaunches.getState().ask === ask) {
            close();
        }
    };

    const decline = (): void => {
        void fireAndForget('launch.decline', launchApprovalAnswers.decline(ask.owner.endpointId, ask.requestId));
        close();
    };

    return (
        <>
            <Dialog.Title className="shrink-0 break-words">{list?.heading ?? asked}</Dialog.Title>
            <Dialog.Description className="mt-1 shrink-0 break-words">{stale ?? list?.body ?? runs}</Dialog.Description>
            {/* Only the launches scroll, so the answers stay in view however many there are. */}
            {stale === null && (
                <ScrollArea className="-mx-5 min-h-0" viewportClassName="px-5 py-3">
                    <HeldCommands held={list?.held ?? held} group={list !== null || group} />
                </ScrollArea>
            )}
            <div className="flex shrink-0 flex-col gap-2">
                {source !== null && list === null && stale === null && (
                    <p className="text-xs break-words text-text-muted">{t('launchApproval.source', { name: titleHere(source) })}</p>
                )}
                {step.failure !== null && <FormError className="break-words">{step.failure}</FormError>}
                {list === null && <SourceReviewButton review={review} disabled={locked} />}
            </div>
            <Dialog.Footer className="shrink-0">
                {list === null ? (
                    <Button key="decline" disabled={step.busy} onClick={decline}>
                        {t('launchApproval.decline')}
                    </Button>
                ) : (
                    <Button key="back" disabled={step.busy} onClick={review.back}>
                        {t('launchApproval.back')}
                    </Button>
                )}
                <Button variant="primary" disabled={locked} onClick={() => void step.run(() => approve(list?.others))}>
                    <Icon icon={Play} size={12} />
                    {step.busy ? t('launchApproval.confirming') : (list?.confirm ?? idle)}
                </Button>
            </Dialog.Footer>
        </>
    );
}
