import { ScrollArea, useMeasuredWidth } from '@adecore/ui';
import clsx from 'clsx';
import { useEffect, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { firstInView, HOME_COLUMNS, type ColumnCount } from './columns';
import { OwnPlace } from './OwnPlace';
import { showColumn, usePager } from './pager-state';

/* What is under the prompt box has faded out where the box begins, 16px over the bottom, however high it is. */
const FADE = 'mask-[linear-gradient(black_calc(100%-var(--home-dock)-88px),transparent_calc(100%-var(--home-dock)-16px))]';

/*
 * The room under the prompt box at the end of a column, held over the whole fade while there is more to scroll, so
 * nothing there can be pressed. It stands in the column, or the wheel would not scroll over it.
 */
function FadeCover() {
    return <div aria-hidden className="sticky bottom-0 z-10 h-[calc(var(--home-dock)+88px)]" />;
}

/* The columns side by side, a page of one column wide, scrolled sideways by a trackpad or a finger and snapped to a column. */
function useColumnScroll(count: ColumnCount, step: number) {
    const scroller = useRef<HTMLDivElement | null>(null);
    /* Where a press of a bar is taking the pager. On its way there it passes columns nobody asked for. */
    const target = useRef<number | null>(null);
    const ask = usePager((state) => state.ask);

    // The column at the left stays there when the width changes.
    useLayoutEffect(() => {
        if (step === 0) {
            return;
        }

        const first = firstInView(usePager.getState().first, count);
        usePager.setState({ count, first });
        target.current = null;

        if (scroller.current !== null) {
            scroller.current.scrollLeft = first * step;
        }
    }, [count, step]);

    useEffect(() => {
        if (ask === null) {
            return;
        }

        const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const left = ask.first * step;
        // A jump passes nothing on its way, and a pager that is there already scrolls no more and would wait for good.
        const passes = !still && Math.abs((scroller.current?.scrollLeft ?? left) - left) > 1;
        usePager.setState({ first: ask.first, ask: null });
        target.current = passes ? left : null;
        scroller.current?.scrollTo({ left, behavior: still ? 'auto' : 'smooth' });
        // Only a new ask moves the pager; a new width is the effect above.
        // oxlint-disable-next-line react-hooks/exhaustive-deps
    }, [ask]);

    const follow = (): void => {
        const left = scroller.current?.scrollLeft ?? 0;

        if (count === HOME_COLUMNS || step === 0) {
            return;
        }

        if (target.current !== null) {
            // The columns are whole pixels wide, so the last page can stop one short.
            if (Math.abs(left - target.current) <= 1) {
                target.current = null;
            }

            return;
        }

        const first = firstInView(Math.round(left / step), count);

        if (first !== usePager.getState().first) {
            usePager.setState({ first });
        }
    };

    /* A person who takes over, or a scroll that stopped elsewhere, says where the pager is again. */
    const letGo = (): void => {
        target.current = null;
    };

    const onScrollEnd = (): void => {
        letGo();
        follow();
    };

    return { ref: scroller, onScroll: follow, onScrollEnd, onWheel: letGo, onTouchStart: letGo };
}

interface PagerProps {
    count: ColumnCount;
    ownHost: HTMLElement;
    /* The page an agent writes, laid out for `count` columns. */
    page: { lead: ReactNode; first: ReactNode; second: ReactNode };
    /* How much of the bottom the prompt box covers, 0 without one. */
    covered: number;
}

/*
 * The page of the agent, with the own column in front of it where the sidebar has no room. The cards are drawn anew
 * when that changes and keep what was set on them (`ui-block`).
 */
export function Pager({ count, ownHost, page: { lead, first, second }, covered }: PagerProps) {
    const [measure, width] = useMeasuredWidth();
    const step = Math.floor(width / count);
    const scroll = useColumnScroll(count, step);
    const whole = count === HOME_COLUMNS;
    const column = { width: step } satisfies CSSProperties;
    const area = { coveredBottom: covered, viewportClassName: covered === 0 ? 'pb-6' : FADE };
    const cover = covered === 0 ? null : <FadeCover />;

    return (
        <div ref={measure} data-columns={count} className="h-full min-w-0">
            <div
                {...scroll}
                className={clsx(
                    'flex h-full overflow-y-hidden',
                    whole ? 'overflow-x-hidden' : 'snap-x snap-mandatory overflow-x-auto overscroll-x-contain [scrollbar-width:none]'
                )}
            >
                {whole ? (
                    <ScrollArea className="h-full min-w-0 grow" {...area}>
                        {/* 1200 pixels of cards between the paddings, in the middle like the prompt box. */}
                        <div className="mx-auto flex max-w-[1248px] flex-col gap-4 px-6 pt-5">
                            {lead}
                            <div className="grid grid-cols-2 items-start gap-4">
                                <div className="flex min-w-0 flex-col gap-4">{first}</div>
                                <div className="flex min-w-0 flex-col gap-4">{second}</div>
                            </div>
                        </div>
                        {cover}
                    </ScrollArea>
                ) : (
                    <>
                        <div className="h-full shrink-0 snap-start" style={column}>
                            <ScrollArea className="h-full" {...area}>
                                <OwnPlace host={ownHost} className="px-3 pt-2" />
                                {cover}
                            </ScrollArea>
                        </div>
                        {/* A control in a column out of view brings that column in view once it has the focus. */}
                        <div className="h-full shrink-0 snap-start border-l border-separator" style={column} onFocus={() => showColumn(1)}>
                            <ScrollArea className="h-full" {...area}>
                                <div className="flex flex-col gap-4 px-4 pt-5">
                                    {lead}
                                    {first}
                                </div>
                                {cover}
                            </ScrollArea>
                        </div>
                        <div className="h-full shrink-0 snap-start" style={column} onFocus={() => showColumn(2)}>
                            <ScrollArea className="h-full" {...area}>
                                <div className={clsx('flex flex-col gap-4 pt-5 pr-4', count === 1 ? 'pl-4' : 'pl-1')}>{second}</div>
                                {cover}
                            </ScrollArea>
                        </div>
                    </>
                )}
            </div>
        </div>
    );
}
