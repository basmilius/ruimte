import { ButtonGroup, ContextMenu, ErrorBoundary, Icon, IconButton, LazyBoundary, lazyNamed } from '@adecore/ui';
import { formatNumber, useFormatLocale } from '@adecore/ui/format';
import clsx from 'clsx';
import { ChevronLeft, ChevronRight, ExternalLink, Hand } from 'lucide-react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { WaitAge } from '@/attention/WaitLabel';
import { isTypingTarget } from '@/surface/canvas/typing-target';
import { ignorePortalContextMenu } from '@/surface/portal-context-menu';
import { snoozeTargetOf, waitOf } from '@/surface/sidebar-rows';
import { SnoozeMenuItems } from '@/surface/Snooze';
import type { HomeRow } from './own-rows';
import { AgentName, OpenRowItems } from './OwnRow';
import { openRow, placeOf, targetOf } from './row-target';

const WaitingAnswer = lazyNamed(() => import('./WaitingAnswer'), 'WaitingAnswer');

/* The lower edges of the cards behind the one on screen, each narrower than the one before it. */
const EDGES = ['mx-1.5', 'mx-3'] as const;

/* What waits on a person, one at a time and answered where it stands. It never folds, since somebody is held up. */
export function NeedsYou({ rows, showMachine }: { rows: readonly HomeRow[]; showMachine: boolean }) {
    // Formatted numbers follow the locale, which the compiler cannot see.
    'use no memo';
    const { t } = useTranslation(['home', 'shell', 'canvas']);
    useFormatLocale();
    const [shown, setShown] = useState<{ key: string; index: number } | null>(null);
    const stack = useRef<HTMLElement | null>(null);

    // The one on screen may be answered elsewhere; the next one then takes its place in the stack.
    const found = rows.findIndex((row) => row.key === shown?.key);
    const index = found === -1 ? Math.min(shown?.index ?? 0, rows.length - 1) : found;
    const row = rows[index];

    if (row?.key !== shown?.key || (row !== undefined && index !== shown?.index)) {
        // Kept from the first render on, so one that comes in later never takes the place of the card being answered.
        setShown(row === undefined ? null : { key: row.key, index });
    }

    if (row === undefined) {
        return null;
    }

    const since = waitOf(row.entry.node)?.since;

    const step = (delta: number): void => {
        const next = rows[index + delta];

        if (next !== undefined) {
            setShown({ key: next.key, index: index + delta });
        }
    };

    return (
        <section ref={stack} tabIndex={-1} aria-label={t('shell:attention.waiting')} className="flex min-w-0 flex-col gap-1 outline-none">
            <div className="flex h-8 items-center gap-1.5 px-2 text-xs font-medium text-status-needs-you">
                <Icon icon={Hand} size={14} />
                <h2>{t('shell:attention.waiting')}</h2>
                <span className="grow" />
                {rows.length > 1 && (
                    <ButtonGroup className="font-normal text-text-muted">
                        <IconButton icon={ChevronLeft} size="sm" label={t('canvas:promptStack.previous')} disabled={index === 0} onClick={() => step(-1)} />
                        <span className="px-1 whitespace-nowrap tabular-nums">
                            {t('canvas:promptStack.position', { index: formatNumber(index + 1), count: formatNumber(rows.length) })}
                        </span>
                        <IconButton
                            icon={ChevronRight}
                            size="sm"
                            label={t('canvas:promptStack.next')}
                            disabled={index === rows.length - 1}
                            onClick={() => step(1)}
                        />
                    </ButtonGroup>
                )}
            </div>
            {/* By the row, so a menu that is open never acts on the card that comes after. */}
            <ContextMenu.Root key={row.key}>
                <ContextMenu.Trigger
                    className="relative z-1 overflow-hidden rounded-xl border border-status-needs-you/50 bg-surface-raised"
                    onContextMenu={(event) => {
                        ignorePortalContextMenu(event);

                        // A right-click in the answer being typed is for its text.
                        if (isTypingTarget(event.target)) {
                            event.preventBaseUIHandler();
                        }
                    }}
                >
                    {/* As tall as one with a button, so nothing moves on the way to a card that opens nowhere. */}
                    <div className="flex min-h-9.5 min-w-0 items-center gap-2 px-3 pt-2.5 text-sm">
                        <AgentName row={row} />
                        <span className="sr-only">{placeOf(row.project, showMachine)}</span>
                        <span className="grow" />
                        {since !== undefined && (
                            <span className="shrink-0 text-xs text-status-needs-you">
                                <WaitAge since={since} />
                            </span>
                        )}
                        {targetOf(row) !== null && (
                            <IconButton icon={ExternalLink} size="sm" label={t('shell:attention.openSession')} onClick={() => openRow(row)} />
                        )}
                    </div>
                    {row.asks !== null && <p className="px-3 pt-1 text-xs text-text-muted">{t('needsYou.subagent', { title: row.asks })}</p>}
                    <ErrorBoundary label={t('canvas:promptStack.failed')} compact resetKeys={[row.key]}>
                        <LazyBoundary fallback={<p className="p-3 text-sm text-text-muted">{t('shell:sidebar.promptLoading')}</p>}>
                            <WaitingAnswer key={row.key} row={row} onFocusEmpty={() => stack.current?.focus()} />
                        </LazyBoundary>
                    </ErrorBoundary>
                </ContextMenu.Trigger>
                <ContextMenu.Popup>
                    <SnoozeMenuItems endpointId={row.project.endpointId} nodeId={snoozeTargetOf(row.entry.node)} needsYou />
                    {targetOf(row) !== null && <OpenRowItems row={row} />}
                </ContextMenu.Popup>
            </ContextMenu.Root>
            {EDGES.slice(0, rows.length - 1).map((edge) => (
                <div
                    key={edge}
                    aria-hidden
                    className={clsx('-mt-1 h-2 shrink-0 rounded-b-xl border border-t-0 border-status-needs-you/30 bg-surface-raised', edge)}
                />
            ))}
        </section>
    );
}
