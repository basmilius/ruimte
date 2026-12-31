import type { RoutineSchedule } from '@ruimte/contracts';
import { useTranslation } from 'react-i18next';
import { useMachineTimeZone } from '@/routines/routine-list';
import { scheduleWords } from '@/routines/words';
import { useEndpointLabel } from '@/state/endpoints';

/* When a routine runs. A schedule is written on the clock of its machine, so it names that machine where the times around it, in `timeZone`, are on another clock. */
export function useScheduleWords(endpointId: string, schedule: RoutineSchedule, timeZone: string): string {
    const { t } = useTranslation('routines');
    const machine = useEndpointLabel(endpointId) ?? '';
    const own = useMachineTimeZone(endpointId);
    const words = scheduleWords(schedule);

    return own === timeZone ? words : t('repeat.machineTime', { schedule: words, machine });
}
