import { Flyout, IconButton } from '@adecore/ui';
import clsx from 'clsx';
import { Maximize2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { closeRoutineForm, expandRoutineForm, moveRoutineForm, type RoutineFormRequest } from '@/routines/form-state';
import { useRoutineList } from '@/routines/routine-list';
import { RoutineForm } from '@/routines/RoutineForm';
import { RoutineMachineScope } from '@/routines/RoutineMachineScope';
import { showRoutine } from '@/state/routines-panel';

interface RoutineFormCardProps {
    endpointId: string;
    request: RoutineFormRequest;
    round: number;
    expanded: boolean;
}

/* The form of a routine where its card stands, new or there already. */
export function RoutineFormCard({ endpointId, request, round, expanded }: RoutineFormCardProps) {
    const { t } = useTranslation('routines');

    // Held here as well, since a save names the revs of the machine a person moved the form to.
    useRoutineList(endpointId);

    return (
        <>
            <header className={clsx('flex shrink-0 items-center gap-1 border-b border-border pr-2 pl-4', expanded ? 'h-12' : 'h-11')}>
                <Flyout.Title className="grow truncate text-sm font-semibold text-text">
                    {t(request.editing === undefined ? 'form.newTitle' : 'form.editTitle')}
                </Flyout.Title>
                {!expanded && <IconButton icon={Maximize2} size="sm" label={t('card.openWindow')} onClick={expandRoutineForm} />}
                <IconButton icon={X} size="sm" label={t('card.close')} render={<Flyout.Close />} />
            </header>
            <RoutineMachineScope endpointId={endpointId}>
                <RoutineForm
                    key={round}
                    endpointId={endpointId}
                    request={request}
                    roomy={expanded}
                    onMachine={moveRoutineForm}
                    onCancel={closeRoutineForm}
                    onDone={(projectId, routineId) => {
                        closeRoutineForm();
                        showRoutine({ endpointId, projectId, routineId });
                    }}
                />
            </RoutineMachineScope>
        </>
    );
}
