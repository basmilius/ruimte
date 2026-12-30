import { unpackDraft } from '@adecore/agents-react/chat';
import { Button, useNow } from '@adecore/ui';
import { formatAgo } from '@adecore/ui/format';
import type { StoredDraft } from '@ruimte/contracts';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { chooseDraft, showDraftOf, useDraftSync } from '@/state/draft-sync';
import { endpointKey } from '@/state/keys';

const MINUTE_MS = 60_000;

/* Over the composer: the draft in it came from another device, or that device has a different one and a person chooses. */
export function DraftNotice({ endpointId, chatId, focused }: { endpointId: string; chatId: string; focused: boolean }) {
    const key = endpointKey(endpointId, chatId);
    const conflict = useDraftSync((state) => state.conflicts[key]);
    const arrived = useDraftSync((state) => state.arrived[key]);

    useEffect(() => showDraftOf(endpointId, chatId), [endpointId, chatId]);

    if (conflict !== undefined) {
        return <TwoDrafts endpointId={endpointId} theirs={conflict} focused={focused} />;
    }

    if (arrived !== undefined) {
        return (
            <div className="border-b border-border px-3 py-1.5 text-xs text-text-muted" role="status">
                <Origin draft={arrived} />
            </div>
        );
    }

    return null;
}

function Origin({ draft: { device, rev, files } }: { draft: StoredDraft }) {
    const { t } = useTranslation('chat');
    const now = useNow(MINUTE_MS);
    const ago = formatAgo(Math.max(0, now - rev));

    return (
        <>
            {device === undefined ? t('drafts.typedElsewhere', { ago }) : t('drafts.typedOn', { device, ago })}
            {files !== undefined && ` ${t('drafts.filesStay', { count: files })}`}
        </>
    );
}

function TwoDrafts({ endpointId, theirs, focused }: { endpointId: string; theirs: StoredDraft; focused: boolean }) {
    const { t } = useTranslation('chat');
    // Out of the tab order while the composer is not in use, as the editor is.
    const tabIndex = focused ? undefined : -1;
    const { chatId, draft } = theirs;

    return (
        <div data-composer-action className="flex flex-col gap-2 border-b border-border px-3 py-2 text-xs" role="group" aria-label={t('drafts.two')}>
            <div className="flex flex-col gap-0.5">
                <span className="font-medium text-text">{t('drafts.two')}</span>
                <span className="text-text-muted">
                    <Origin draft={theirs} />
                </span>
            </div>
            <p className="line-clamp-3 break-words whitespace-pre-wrap text-text select-text">{draft === null ? null : unpackDraft(draft).text.trim()}</p>
            <div className="flex flex-wrap gap-1">
                <Button size="xs" variant="primary" tabIndex={tabIndex} onClick={() => chooseDraft(endpointId, chatId, 'both')}>
                    {t('drafts.keepBoth')}
                </Button>
                <Button size="xs" tabIndex={tabIndex} onClick={() => chooseDraft(endpointId, chatId, 'mine')}>
                    {t('drafts.keepMine')}
                </Button>
                <Button size="xs" tabIndex={tabIndex} onClick={() => chooseDraft(endpointId, chatId, 'theirs')}>
                    {t('drafts.useTheirs')}
                </Button>
            </div>
        </div>
    );
}
