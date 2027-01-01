import { Button } from '@adecore/ui';
import { useTranslation } from 'react-i18next';
import { openLaunchAddress } from '@/launches/actions';
import { useAddressReachable, useProjectLaunches } from '@/launches/state';

/* The port of a worktree, with the app on it: the address of the launch that runs there, else the port alone. */
export function WorktreePortLine({ path, port }: { path: string; port: number }) {
    const { t } = useTranslation('panels');
    const reachable = useAddressReachable();
    const { worktreeViews } = useProjectLaunches();
    const running = [...worktreeViews.values()].find((view) => view.live && view.worktree === path && view.port === port);
    const address = running?.status?.url ?? `http://localhost:${port}`;

    return (
        <div className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 grow truncate">{t('worktree.list.port', { port: String(port) })}</span>
            {reachable && (
                <Button size="xs" className="shrink-0" onClick={() => openLaunchAddress(address)}>
                    {t('worktree.list.openPort')}
                </Button>
            )}
        </div>
    );
}
