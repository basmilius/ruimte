import { Dialog, Segmented } from '@adecore/ui';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PagePicture } from '@/browser-runs/PagePicture';
import { browserRunDialog, pickEnlarged } from '@/browser-runs/picture-dialog';
import { pageKey } from '@/browser-runs/run';
import { pageLabel } from '@/browser-runs/words';
import { useBrowserRuns } from '@/state/browser-runs';
import { useCurrentProjectKey } from '@/state/project';
import { useServers } from '@/state/server';

/* As wide as the machine sends a page. */
const LARGE_PICTURE_PX = 1_280;

export function BrowserRunDialog() {
    const { t } = useTranslation('browser-runs');
    const project = useCurrentProjectKey();
    const request = browserRunDialog.useRequest();
    // The window may have gone on to another project while this dialog was still loading.
    const requested = request?.project === project ? request : null;
    // The last one asked for, so it stays drawn while the dialog closes.
    const [shown, setShown] = useState(requested);

    if (requested !== null && requested !== shown) {
        setShown(requested);
    }

    // A page of this project is none of the next one's, which opens in the same shell.
    useEffect(() => () => browserRunDialog.set(null), [project]);

    const page = shown?.pages.find((candidate) => pageKey(candidate) === shown.page) ?? null;
    const session = useBrowserRuns((state) =>
        shown === null ? undefined : state.sessions[shown.endpointId]?.find(({ sessionId }) => sessionId === page?.sessionId)
    );
    const live = session?.pages.some(({ id, code }) => id === page?.id && code !== 'crashed') === true;
    const streams = useServers((state) => shown !== null && state.byEndpoint[shown.endpointId]?.streamingAllowed !== false);

    return (
        <Dialog.Root open={requested !== null} onOpenChange={(open) => !open && browserRunDialog.set(null)}>
            <Dialog.Popup className="flex h-[min(860px,calc(100dvh-64px))] w-[min(1320px,calc(100vw-64px))] flex-col overflow-hidden p-0">
                <div className="flex shrink-0 items-center gap-3 border-b border-border px-4 py-2">
                    <Dialog.Title className="min-w-0 grow truncate py-1">{session?.address ?? shown?.address ?? t('card.label')}</Dialog.Title>
                    {shown !== null && shown.pages.length > 1 && (
                        <Segmented
                            size="sm"
                            label={t('card.pages')}
                            value={shown.page}
                            onValueChange={pickEnlarged}
                            options={shown.pages.map((candidate) => ({ id: pageKey(candidate), label: pageLabel(candidate.id) }))}
                        />
                    )}
                </div>
                {shown !== null && page !== null && (
                    <PagePicture
                        key={shown.page}
                        endpointId={shown.endpointId}
                        run={shown.run}
                        sessionId={page.sessionId}
                        page={page.id}
                        width={LARGE_PICTURE_PX}
                        watching={requested !== null && live && streams}
                        large
                        className="min-h-0 grow"
                    />
                )}
            </Dialog.Popup>
        </Dialog.Root>
    );
}
