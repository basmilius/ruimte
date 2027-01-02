import { Button } from '@adecore/ui';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { showLaunchOutput } from '@/launches/actions';
import { LaunchPlate } from '@/launches/LaunchPlate';
import { useLaunchServing } from '@/launches/state';

/* Over a page that found no server: the launch it waits for, or what the page says itself. A launch that already runs explains nothing, though its output may. */
export function PageLaunchPlate({ address, actions, otherwise }: { address: string; actions: ReactNode; otherwise: (output: ReactNode) => ReactNode }) {
    const { t } = useTranslation('launches');
    const view = useLaunchServing(address);

    if (view === null) {
        return otherwise(null);
    }

    if (view.phase === 'running' || view.phase === 'passed') {
        return otherwise(
            <Button variant="secondary" size="sm" onClick={() => showLaunchOutput(view.launch.id)}>
                {t('showOutput')}
            </Button>
        );
    }

    return (
        <div className="absolute inset-0 z-10 flex items-center justify-center bg-bg" role="alert">
            <LaunchPlate view={view}>{actions}</LaunchPlate>
        </div>
    );
}
