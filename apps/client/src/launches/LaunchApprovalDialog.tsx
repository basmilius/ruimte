import { Button, Dialog, FormError, Icon, useAsyncAction } from '@adecore/ui';
import type { LaunchSourceRef } from '@ruimte/contracts';
import { Play } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { titleHere } from '@/i18n/title-here';
import { launchApprovalAnswers } from '@/launches/approval-answer';
import { useLaunches, type LaunchesState } from '@/launches/state';
import { oneSourceOf, startsGroup, useLaunchApprovals } from '@/state/launch-approvals';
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
            <Dialog.Popup size="sm">{shown !== null && <Question key={shown.requestId} ask={shown} open={ask !== null} />}</Dialog.Popup>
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
    const idle = card?.restart === true ? t('launchApproval.confirmRestart') : t('launchApproval.confirm');

    const approve = async (everything?: LaunchSourceRef): Promise<void> => {
        if (approval === undefined) {
            return;
        }

        if (!(await launchApprovalAnswers.approve(ask.owner.endpointId, approval, everything))) {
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
            <Dialog.Title className="break-words">
                {card === undefined ? t('launchApproval.headingUnnamed') : t('launchApproval.heading', { name: card.name })}
            </Dialog.Title>
            <Dialog.Description className="mt-1 mb-3 break-words">
                {group && card !== undefined ? t('launchApproval.group', { name: card.name }) : t('launchApproval.body')}
            </Dialog.Description>
            <HeldCommands held={held} group={group} />
            {source !== null && <p className="mt-2 text-xs text-text-muted">{t('launchApproval.source', { name: titleHere(source) })}</p>}
            {approval?.changed === true && <p className="mt-2 text-xs text-status-needs-you">{t('launchApproval.changed', { name: approval.name })}</p>}
            {gone && <p className="mt-2 text-xs text-status-needs-you">{t('launchApproval.gone')}</p>}
            {step.failure !== null && <FormError className="mt-2 break-words">{step.failure}</FormError>}
            <Dialog.Footer>
                <Button disabled={step.busy} onClick={decline}>
                    {t('launchApproval.decline')}
                </Button>
                {source !== null && (
                    <Button disabled={locked} onClick={() => void step.run(() => approve(source))}>
                        {t('launchApproval.approveSource', { name: titleHere(source) })}
                    </Button>
                )}
                <Button variant="primary" disabled={locked} onClick={() => void step.run(() => approve())}>
                    <Icon icon={Play} size={12} />
                    {step.busy ? t('launchApproval.confirming') : idle}
                </Button>
            </Dialog.Footer>
        </>
    );
}
