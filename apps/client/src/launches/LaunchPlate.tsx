import { Button, EmptyState } from '@adecore/ui';
import { formatDuration } from '@adecore/ui/format';
import { launchAddressOf } from '@ruimte/contracts';
import { CircleAlert, CircleX, Unplug } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { showLaunchOutput, startLaunch } from '@/launches/actions';
import { offerFailedLaunch } from '@/launches/launch-to-chat';
import { shortAddress, type LaunchView } from '@/launches/model';
import { useProjectLaunches } from '@/launches/state';
import { splitKey } from '@/state/keys';

/* Why a page has no server, by the launch that is one. `children` are the ways out a page always has. */
export function LaunchPlate({ view, children }: { view: LaunchView; children?: ReactNode }) {
    const { t } = useTranslation('launches');
    const { key } = useProjectLaunches();
    const { launch, phase, status } = view;
    const { name } = launch;
    const start = (): void => void startLaunch(launch.id);
    const output = (
        <Button variant="secondary" size="sm" onClick={() => showLaunchOutput(launch.id)}>
            {t('showOutput')}
        </Button>
    );

    function plate(icon: typeof Unplug | null, title: string, text: string, actions: ReactNode): ReactNode {
        return (
            <EmptyState
                icon={icon ?? undefined}
                busy={icon === null}
                title={title}
                action={
                    <div className="flex flex-wrap items-center justify-center gap-2">
                        {actions}
                        {children}
                    </div>
                }
            >
                {text}
            </EmptyState>
        );
    }

    if (phase === 'failed' && status !== null) {
        return plate(
            CircleX,
            t('failed.title', { name }),
            t('failed.description', { code: status.exitCode ?? '?', duration: formatDuration((status.endedAt ?? status.startedAt) - status.startedAt) }),
            <>
                <Button variant="primary" size="sm" onClick={start}>
                    {t('failed.again')}
                </Button>
                <Button
                    variant="secondary"
                    size="sm"
                    onClick={(e) => {
                        if (key !== null) {
                            void offerFailedLaunch({ endpointId: splitKey(key).endpointId, projectId: status.projectId }, status, {
                                x: e.clientX,
                                y: e.clientY
                            });
                        }
                    }}
                >
                    {t('chat:selection.title')}
                </Button>
                {output}
            </>
        );
    }

    if (phase === 'held') {
        return plate(
            CircleAlert,
            t('page.held', { name }),
            t('page.heldHint'),
            <Button variant="primary" size="sm" onClick={start}>
                {t('page.review')}
            </Button>
        );
    }

    if (phase === 'starting' || phase === 'stopping') {
        return plate(null, t(`page.${phase}`, { name }), phase === 'starting' ? t('page.loadsAgain') : '', output);
    }

    return plate(
        Unplug,
        t('page.idle', { name }),
        t('page.serves', { address: shortAddress(launchAddressOf(launch) ?? '') }),
        <Button variant="primary" size="sm" onClick={start}>
            {t('start', { name })}
        </Button>
    );
}
