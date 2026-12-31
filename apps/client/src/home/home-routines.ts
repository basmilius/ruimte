import { useRoutineLists } from '@/routines/routine-list';
import { useMachineLists } from './machine-lists';

/* The routines of every connected machine. The rail reads them for as long as Home is on screen. */
export function useHomeRoutines() {
    const lists = useRoutineLists((state) => state.lists);

    return useMachineLists('routine.list', (endpointId) => lists[endpointId]);
}
