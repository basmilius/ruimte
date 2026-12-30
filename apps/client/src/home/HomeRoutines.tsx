import { ErrorBoundary, lazyDialog } from '@adecore/ui';
import { RoutineFormDialog } from '@/routines/dialogs';
import { useRoutinesStage } from '@/state/routines-stage';
import { failed } from '@/surface/surface-failure';
import { HomeChatLayers } from './HomeChatHost';

const HomeRoutinesStage = lazyDialog(
    () => import('./HomeRoutinesStage'),
    'HomeRoutinesStage',
    useRoutinesStage,
    (state) => state.open
);

/* The week of every machine and the form of a routine. The layers are for the chat of a run. */
export function HomeRoutines() {
    return (
        <HomeChatLayers>
            <ErrorBoundary label={failed('routines')} compact>
                <HomeRoutinesStage />
            </ErrorBoundary>
            <ErrorBoundary label={failed('routines')} compact>
                <RoutineFormDialog />
            </ErrorBoundary>
        </HomeChatLayers>
    );
}
