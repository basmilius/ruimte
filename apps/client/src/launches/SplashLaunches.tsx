import { Button, Tile } from '@adecore/ui';
import { isLoopbackBrowserUrl, launchPortOf } from '@ruimte/contracts';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { BrowserSplash } from '@/browser/BrowserSplash';
import { openPage } from '@/browser/open-page';
import { showLaunchOutput, startLaunch } from '@/launches/actions';
import { LaunchDot } from '@/launches/LaunchControls';
import { shortAddress, type LaunchView } from '@/launches/model';
import { launchesWithAddress } from '@/launches/page-launch';
import { useProjectLaunches } from '@/launches/state';

/* The start page of a browser node, with the launches of the project that serve a page above the ports. */
export function SplashLaunches({ id, className }: { id: string; className?: string }) {
    const { t } = useTranslation('launches');
    const { document, views } = useProjectLaunches();
    const launches = launchesWithAddress(views, document?.launches ?? []);

    function actions({ launch, phase }: LaunchView, url: string): ReactNode {
        if (phase === 'held') {
            return (
                <Button variant="secondary" size="xs" onClick={() => void startLaunch(launch.id)}>
                    {t('page.review')}
                </Button>
            );
        }

        return (
            <>
                {(phase === 'idle' || phase === 'failed') && (
                    <Button
                        variant="secondary"
                        size="xs"
                        aria-label={t('start', { name: launch.name })}
                        onClick={() =>
                            // The page waits for the server from here, and loads once it answers.
                            void startLaunch(launch.id).then((started) => {
                                if (started) {
                                    openPage(id, url);
                                }
                            })
                        }
                    >
                        {t('page.start')}
                    </Button>
                )}
                {phase !== 'idle' && phase !== 'running' && (
                    <Button variant="ghost" size="xs" onClick={() => showLaunchOutput(launch.id)}>
                        {t('showOutput')}
                    </Button>
                )}
            </>
        );
    }

    return (
        <BrowserSplash
            id={id}
            className={className}
            launches={launches.map(({ view, url }) => {
                const address = shortAddress(url);
                const status = view.phase === 'failed' ? t('exit', { code: view.status?.exitCode ?? '?' }) : t(`phase.${view.phase}`);

                return {
                    id: view.launch.id,
                    port: isLoopbackBrowserUrl(url) ? launchPortOf(url) : null,
                    running: view.phase === 'running',
                    tile: (
                        <Tile
                            icon={<LaunchDot view={view} />}
                            title={view.launch.name}
                            description={t('page.status', { address, status })}
                            onClick={() => openPage(id, url)}
                        />
                    ),
                    actions: actions(view, url)
                };
            })}
        />
    );
}
