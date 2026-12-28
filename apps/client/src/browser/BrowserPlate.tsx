import { Icon } from '@adecore/ui';
import { useTranslation } from 'react-i18next';
import { BrowserControlMark } from '@/browser/BrowserControlItems';
import { ERROR_ICON } from '@/browser/error-icons';
import { classifyLoadError } from '@/browser/load-error';
import { usePageSnapshots } from '@/browser/page-snapshots';
import { prettyUrl } from '@/browser/pretty-url';
import { useBrowserRow } from '@/clients/browser/registry';
import { useEndpointId } from '@/state/current-endpoint';
import { endpointKey } from '@/state/keys';
import { Favicon } from '@/surface/Favicon';
import { NodePicture } from '@/surface/nodes/node-chrome';

/*
 * What a page past the render distance shows in its node while it keeps running out of sight: the last
 * picture of it, marked as one, since a page that updates by itself does not update here. Without a
 * picture, the page's mark, title and address, in the manner of a file's plate. No words to read: at
 * this zoom they would be a few pixels high.
 */
export function BrowserPlate({ id, kind = 'node' }: { id: string; kind?: 'node' | 'view' }) {
    const { t } = useTranslation('canvas');
    const endpointId = useEndpointId();
    const key = endpointKey(endpointId, id);
    const imageUrl = usePageSnapshots((s) => s.byKey[key]?.imageUrl ?? null);
    const title = useBrowserRow(id, (row) => row?.title ?? '');
    const url = useBrowserRow(id, (row) => row?.url ?? '');
    const failure = useBrowserRow(id, (row) => row?.error ?? null);
    const error = failure === null || failure.ownerRoute ? null : classifyLoadError(failure.code, failure.description, failure.crashed);

    const picture =
        imageUrl !== null && failure === null ? (
            <NodePicture imageUrl={imageUrl} label={t('browser.plate.picture')} />
        ) : (
            <div
                className="flex h-full w-full flex-col items-center justify-center gap-2 bg-surface-sunken px-4 text-text-faint"
                role="img"
                aria-label={t('browser.plate.identity')}
            >
                {error === null ? <Favicon id={id} size={32} /> : <Icon icon={ERROR_ICON[error.kind]} size={32} />}
                {title !== '' && <span className="max-w-full truncate text-sm text-text-muted">{title}</span>}
                {url !== '' && <span className="max-w-full truncate text-sm">{prettyUrl(url)}</span>}
            </div>
        );
    return (
        <div className="relative h-full w-full">
            {picture}
            <BrowserControlMark id={id} kind={kind} endpointId={endpointId} />
        </div>
    );
}
