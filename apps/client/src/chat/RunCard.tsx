import { Icon, useTickingText } from '@adecore/ui';
import { formatDuration } from '@adecore/ui/format';
import clsx from 'clsx';
import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';

/* The lines that show while the card is closed and the agent is at work. */
export const TAIL = 3;

export function Elapsed({ since }: { since: number }) {
    const text = useTickingText(() => formatDuration(Date.now() - since));

    return <span ref={text} className="shrink-0 tabular-nums" />;
}

interface RunCardProps {
    label?: string;
    /* Beside the words, or left out where there is none or the pictures stand among them. */
    picture?: ReactNode;
    /* How the agent stands, before the name; the app, once it is done and nothing shows its window. */
    mark?: ReactNode;
    name: string;
    detail: ReactNode;
    side?: ReactNode;
    open: boolean;
    onToggle: (() => void) | null;
    children: ReactNode;
}

/* A run of calls as one card: the picture on the left, and the words beside it, which go under it where they no longer fit. */
export function RunCard({ label, picture, mark, name, detail, side, open, onToggle, children }: RunCardProps) {
    const head = (
        <>
            {mark !== undefined && <span className="grid size-5 shrink-0 place-items-center">{mark}</span>}
            <span className="flex min-w-0 grow items-baseline gap-2 leading-5">
                <span className="max-w-3/5 shrink-0 truncate font-medium text-text">{name}</span>
                <span className="min-w-0 truncate tabular-nums" aria-live={label === undefined ? undefined : 'polite'}>
                    {detail}
                </span>
            </span>
            {side !== undefined && <span className="flex h-5 shrink-0 items-center gap-2">{side}</span>}
            {onToggle !== null && (
                <span className="grid h-5 shrink-0 place-items-center text-text-faint group-hover/head:text-text">
                    <Icon icon={ChevronRight} size={12} className={clsx('transition-transform', open && 'rotate-90')} />
                </span>
            )}
        </>
    );

    return (
        <div
            className="flex flex-wrap items-start gap-x-3.5 gap-y-2 rounded-lg bg-ui-tile p-2.5 text-xs text-text-muted"
            role={label === undefined ? undefined : 'group'}
            aria-label={label}
        >
            {picture}
            <div className="flex min-w-48 flex-1 flex-col gap-1">
                {onToggle === null ? (
                    <div className="flex items-start gap-2">{head}</div>
                ) : (
                    <button type="button" aria-expanded={open} className="group/head flex w-full items-start gap-2 text-left" onClick={onToggle}>
                        {head}
                    </button>
                )}
                {children}
            </div>
        </div>
    );
}
