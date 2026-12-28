import { Button, Icon, IconButton, Popover } from '@adecore/ui';
import { formatClock, formatNumber } from '@adecore/ui/format';
import type { PageError, PageErrorCounts, PageErrors } from '@ruimte/contracts';
import clsx from 'clsx';
import i18next from 'i18next';
import { CircleX, MessageSquarePlus, TriangleAlert, type LucideIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { outsideBlock, pageAddress, sourceOfHost } from '@/chat-offer/outside-text';
import { offerSelection } from '@/chat-offer/selection-to-chat';
import { usePageErrors } from '@/clients/browser/page-errors';
import { useBrowser, useBrowserRow } from '@/clients/browser/registry';
import { useEndpointId } from '@/state/current-endpoint';
import { endpointKey } from '@/state/keys';
import { useProject } from '@/state/project';
import { browserClientFor } from '@/workspace/connections';

const LEVEL: Record<PageError['level'], { icon: LucideIcon; className: string }> = {
    error: { icon: CircleX, className: 'text-status-error' },
    warning: { icon: TriangleAlert, className: 'text-status-needs-you' }
};

/* The most a counter in a narrow bar says. */
const SHOWN_MAX = 99;

function shownCount(count: number): string {
    return count > SHOWN_MAX ? `${formatNumber(SHOWN_MAX)}+` : formatNumber(count);
}

/* `3 errors, 1 warning`, without the kind there is none of. */
function countsText(errors: number, warnings: number): string {
    return [
        ...(errors > 0 ? [i18next.t('browser:pageErrors.errors', { count: errors, formatted: formatNumber(errors) })] : []),
        ...(warnings > 0 ? [i18next.t('browser:pageErrors.warnings', { count: warnings, formatted: formatNumber(warnings) })] : [])
    ].join(', ');
}

/* As a line of a text for a chat, which has no icons. */
function lineOf({ level, text, source, count }: PageError): string {
    return `${level}${count > 1 ? ` ×${count}` : ''}: ${text}${source === undefined ? '' : `\n    ${source}`}`;
}

function countOf(entries: readonly PageError[], level: PageError['level']): number {
    return entries.reduce((sum, entry) => sum + (entry.level === level ? entry.count : 0), 0);
}

function offerPageErrors(endpointId: string, id: string, since: number, entries: readonly PageError[], at: { x: number; y: number }): void {
    const folder = useProject.getState().current?.folder;

    if (folder === undefined) {
        return;
    }

    const address = pageAddress(useBrowser.getState().byKey[endpointKey(endpointId, id)]?.url ?? '');
    const counts = countsText(countOf(entries, 'error'), countOf(entries, 'warning'));

    offerSelection(
        {
            block: outsideBlock(i18next.t('browser:pageErrors.origin', { address, counts, time: formatClock(since) }), entries.map(lineOf).join('\n'), 'start'),
            label: i18next.t('browser:pageErrors.label', { address, counts }),
            source: sourceOfHost(id, folder)
        },
        at
    );
}

/* The list behind the counter. A page the machine runs keeps it there, so it is asked for again when the counts move. */
function usePageErrorList(id: string, streamed: PageErrorCounts | null): { read: PageErrors | null; failed: boolean } {
    const endpointId = useEndpointId();
    const own = usePageErrors((state) => state.byKey[endpointKey(endpointId, id)] ?? null);
    const [answer, setAnswer] = useState<{ read: PageErrors | null; failed: boolean }>({ read: null, failed: false });
    const stamp = streamed === null ? null : `${streamed.since} ${streamed.errors} ${streamed.warnings}`;

    useEffect(() => {
        if (stamp === null) {
            return;
        }

        let alive = true;
        const asked = browserClientFor(endpointId)?.errors(id) ?? Promise.resolve(null);
        asked.then(
            (read) => alive && setAnswer({ read, failed: read === null }),
            () => alive && setAnswer((last) => ({ ...last, failed: true }))
        );

        return () => {
            alive = false;
        };
    }, [endpointId, id, stamp]);

    return streamed === null ? { read: own, failed: false } : answer;
}

function PageErrorList({ id, counts, streamed, close }: { id: string; counts: PageErrorCounts; streamed: PageErrorCounts | null; close: () => void }) {
    const { t } = useTranslation('browser');
    const endpointId = useEndpointId();
    const { read, failed } = usePageErrorList(id, streamed);
    // Errors first, each level in the order it came, since the first is most often the cause of the rest.
    const entries = (['error', 'warning'] as const).flatMap((level) => read?.entries.filter((entry) => entry.level === level) ?? []);
    const more = read === null ? 0 : read.errors + read.warnings - countOf(entries, 'error') - countOf(entries, 'warning');

    function add(chosen: readonly PageError[], event: { clientX: number; clientY: number }): void {
        const at = { x: event.clientX, y: event.clientY };
        close();
        offerPageErrors(endpointId, id, counts.since, chosen, at);
    }

    return (
        <>
            <p className="shrink-0 px-3 pt-3 pb-1 text-xs text-text-muted">{t('pageErrors.since', { time: formatClock(counts.since) })}</p>
            <ul className="min-h-0 grow overflow-y-auto px-1">
                {entries.map((entry) => (
                    <li key={`${entry.level} ${entry.source ?? ''} ${entry.text}`} className="flex items-start gap-2 rounded-md px-2 py-1.5">
                        <span className={clsx('flex h-5 items-center', LEVEL[entry.level].className)}>
                            <Icon icon={LEVEL[entry.level].icon} size={14} />
                        </span>
                        <span className="flex min-w-0 grow flex-col">
                            <span className="line-clamp-4 text-sm break-words whitespace-pre-wrap text-text select-text">{entry.text}</span>
                            <span className="truncate text-xs text-text-muted">
                                {[entry.count > 1 ? `×${formatNumber(entry.count)}` : null, formatClock(entry.at), entry.source].filter(Boolean).join('  ')}
                            </span>
                        </span>
                        <IconButton icon={MessageSquarePlus} size="xs" label={t('chat:selection.title')} onClick={(event) => add([entry], event)} />
                    </li>
                ))}
                {more > 0 && <li className="px-2 py-1.5 text-xs text-text-muted">{t('pageErrors.more', { count: more, formatted: formatNumber(more) })}</li>}
            </ul>
            {failed && <p className="shrink-0 px-3 py-2 text-xs text-text-muted">{t('pageErrors.failed')}</p>}
            {entries.length > 0 && (
                <div className="shrink-0 border-t border-border p-2">
                    <Button variant="secondary" size="sm" onClick={(event) => add(entries, event)}>
                        {t('pageErrors.addAll')}
                    </Button>
                </div>
            )}
        </>
    );
}

/* How many errors and warnings the page has since it loaded, in its bar; nothing while it has none, and for a machine too old to say. */
export function PageErrorCounter({ id }: { id: string }) {
    const { t } = useTranslation('browser');
    const [open, setOpen] = useState(false);
    const key = endpointKey(useEndpointId(), id);
    const own = usePageErrors((state) => state.byKey[key] ?? null);
    const streamed = useBrowserRow(id, (row) => row?.pageErrors ?? null);
    const counts = streamed ?? own;

    if (counts === null || counts.errors + counts.warnings === 0) {
        return null;
    }

    return (
        <Popover.Root open={open} onOpenChange={setOpen}>
            <Popover.Trigger
                render={<Button size="xs" className="tabular-nums" />}
                aria-label={t('pageErrors.counter', { counts: countsText(counts.errors, counts.warnings) })}
            >
                {counts.errors > 0 && (
                    <span className="flex items-center gap-1 text-status-error">
                        <Icon icon={CircleX} size={14} />
                        {shownCount(counts.errors)}
                    </span>
                )}
                {counts.warnings > 0 && (
                    <span className="flex items-center gap-1 text-status-needs-you">
                        <Icon icon={TriangleAlert} size={14} />
                        {shownCount(counts.warnings)}
                    </span>
                )}
            </Popover.Trigger>
            <Popover.Popup align="end" sideOffset={6} className="flex max-h-96 w-96 flex-col">
                <PageErrorList id={id} counts={counts} streamed={streamed} close={() => setOpen(false)} />
            </Popover.Popup>
        </Popover.Root>
    );
}
