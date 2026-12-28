import { ScrollArea, useMeasuredWidth } from '@adecore/ui';
import clsx from 'clsx';
import { useEffect, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { columnsFor, firstInView, HOME_COLUMNS, type ColumnCount } from './columns';
import { showColumn, usePager } from './pager-state';

/* What is under the prompt box has faded out where the box begins, 16px over the bottom, however high it is. */
const FADE = 'mask-[linear-gradient(black_calc(100%-var(--home-dock)-88px),transparent_calc(100%-var(--home-dock)-16px))]';
const UNDER_DOCK = `pb-[calc(var(--home-dock)+88px)] ${FADE}`;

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
    own: ReactNode;
    /* The page an agent writes, laid out for this many columns. */
    page(count: ColumnCount): { lead: ReactNode; first: ReactNode; second: ReactNode };
    /* How much of the bottom the prompt box covers, 0 without one. */
    covered: number;
}

/*
 * One tree at every width, so a window that grows or shrinks never draws the first column anew: an answer a person
 * is typing there would be gone. Only the cards change places, and they keep what was set on them (`ui-block`).
 */
export function Pager({ own, page, covered }: PagerProps) {
    const [measure, width] = useMeasuredWidth();
    const before = usePager((state) => state.count);
    const count = width === 0 ? before : columnsFor(width);
    const step = Math.floor(width / count);
    const scroll = useColumnScroll(count, step);
    const { lead, first, second } = page(count);
    const whole = count === HOME_COLUMNS;
    const column = { width: step } satisfies CSSProperties;
    const area = { coveredBottom: covered, viewportClassName: covered === 0 ? 'pb-6' : UNDER_DOCK };
    const ownArea = whole ? { viewportClassName: 'pb-6' } : area;

    return (
        <div ref={measure} data-columns={count} className="h-full min-w-0">
            <div
                {...scroll}
                className={clsx(
                    'flex h-full overflow-y-hidden',
                    whole ? 'overflow-x-hidden' : 'snap-x snap-mandatory overflow-x-auto overscroll-x-contain [scrollbar-width:none]'
                )}
            >
                {/* A control in a column out of view brings that column in view once it has the focus. */}
                <div
                    className={clsx('h-full shrink-0 snap-start', whole && 'w-[clamp(296px,24%,328px)]')}
                    style={whole ? undefined : column}
                    onFocus={() => showColumn(0)}
                >
                    <ScrollArea className="h-full" {...ownArea}>
                        <div className="px-3 pt-2">{own}</div>
                    </ScrollArea>
                </div>
                <div
                    className={clsx(
                        'flex h-full rounded-tl-xl border-t border-l border-border bg-surface',
                        whole ? 'min-w-0 grow overflow-hidden' : 'shrink-0'
                    )}
                >
                    {whole ? (
                        <ScrollArea className="h-full min-w-0 grow" {...area}>
                            <div className="flex flex-col gap-4 px-6 pt-5">
                                {lead}
                                <div className="grid grid-cols-2 items-start gap-4">
                                    <div className="flex min-w-0 flex-col gap-4">{first}</div>
                                    <div className="flex min-w-0 flex-col gap-4">{second}</div>
                                </div>
                            </div>
                        </ScrollArea>
                    ) : (
                        <>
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
                        </>
                    )}
                </div>
            </div>
        </div>
    );
}
