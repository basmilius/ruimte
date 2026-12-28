import { ScrollArea, useMeasuredWidth } from '@adecore/ui';
import clsx from 'clsx';
import { useEffect, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { columnsFor, firstInView, HOME_COLUMNS, type ColumnCount } from './columns';
import { showColumn, usePager } from './pager-state';

/* What is under the prompt box has faded out where the box begins, 16px over the bottom, however high it is. */
const FADE = 'mask-[linear-gradient(black_calc(100%-var(--home-dock)-88px),transparent_calc(100%-var(--home-dock)-16px))]';

/* The columns side by side, a page of one column wide, scrolled sideways by a trackpad or a finger and snapped to a column. */
function useColumnScroll(count: ColumnCount, width: number) {
    const scroller = useRef<HTMLDivElement | null>(null);
    const ask = usePager((state) => state.ask);
    const step = width / count;

    // The column at the left stays there when the width changes.
    useLayoutEffect(() => {
        const first = firstInView(usePager.getState().first, count);
        usePager.setState({ count, first });

        if (scroller.current !== null) {
            scroller.current.scrollLeft = first * step;
        }
    }, [count, step]);

    useEffect(() => {
        if (ask === null) {
            return;
        }

        if (scroller.current === null) {
            usePager.setState({ ask: null });

            return;
        }

        const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        usePager.setState({ first: ask.first, ask: null });
        scroller.current.scrollTo({ left: ask.first * step, behavior: still ? 'auto' : 'smooth' });
        // Only a new ask moves the pager; a new width is the effect above.
        // oxlint-disable-next-line react-hooks/exhaustive-deps
    }, [ask]);

    const onScroll = (): void => {
        const left = scroller.current?.scrollLeft ?? 0;
        const first = step > 0 ? firstInView(Math.round(left / step), count) : 0;

        if (count < HOME_COLUMNS && first !== usePager.getState().first) {
            usePager.setState({ first });
        }
    };

    return { scroller, onScroll };
}

interface PagerProps {
    own: ReactNode;
    /* The page an agent writes, laid out for this many columns. */
    page(count: ColumnCount): { lead: ReactNode; first: ReactNode; second: ReactNode };
    /* How much of the bottom the prompt box covers. */
    covered: number;
}

export function Pager({ own, page, covered }: PagerProps) {
    const [measure, width] = useMeasuredWidth();
    const count = columnsFor(width);
    const { scroller, onScroll } = useColumnScroll(count, width);
    const { lead, first, second } = page(count);
    const column = { width: Math.floor(width / count) } satisfies CSSProperties;
    const area = { coveredBottom: covered, viewportClassName: clsx('pb-[calc(var(--home-dock)+88px)]', FADE) };

    if (count === HOME_COLUMNS) {
        return (
            <div ref={measure} data-columns={count} className="flex h-full min-w-0">
                <ScrollArea className="h-full w-[clamp(296px,24%,328px)] shrink-0" viewportClassName="px-3 pt-2 pb-6">
                    {own}
                </ScrollArea>
                <div className="h-full min-w-0 grow overflow-hidden rounded-tl-xl border-t border-l border-border bg-surface">
                    <ScrollArea className="h-full" {...area}>
                        <div className="flex flex-col gap-4 px-6 pt-5">
                            {lead}
                            <div className="grid grid-cols-2 items-start gap-4">
                                <div className="flex min-w-0 flex-col gap-4">{first}</div>
                                <div className="flex min-w-0 flex-col gap-4">{second}</div>
                            </div>
                        </div>
                    </ScrollArea>
                </div>
            </div>
        );
    }

    return (
        <div ref={measure} data-columns={count} className="h-full min-w-0">
            <div
                ref={scroller}
                className="flex h-full snap-x snap-mandatory overflow-x-auto overflow-y-hidden overscroll-x-contain [scrollbar-width:none]"
                onScroll={onScroll}
            >
                {/* A control in a column out of view brings that column in view once it has the focus. */}
                <div className="h-full shrink-0 snap-start" style={column} onFocus={() => showColumn(0)}>
                    <ScrollArea className="h-full" {...area}>
                        <div className="px-3 pt-2">{own}</div>
                    </ScrollArea>
                </div>
                <div className="flex h-full shrink-0 rounded-tl-xl border-t border-l border-border bg-surface">
                    <div className="-ml-px h-full shrink-0 snap-start" style={column} onFocus={() => showColumn(1)}>
                        <ScrollArea className="h-full" {...area}>
                            <div className="flex flex-col gap-4 px-4 pt-5">
                                {lead}
                                {first}
                            </div>
                        </ScrollArea>
                    </div>
                    <div className="h-full shrink-0 snap-start" style={column} onFocus={() => showColumn(2)}>
                        <ScrollArea className="h-full" {...area}>
                            <div className={clsx('flex flex-col gap-4 pt-5 pr-4', count === 1 ? 'pl-4' : 'pl-1')}>{second}</div>
                        </ScrollArea>
                    </div>
                </div>
            </div>
        </div>
    );
}
