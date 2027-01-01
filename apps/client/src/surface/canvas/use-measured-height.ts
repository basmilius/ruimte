import { useLayoutEffect, useRef, type RefObject } from 'react';
import { CHROME_H } from '@/surface/canvas/derived-card-look';

interface MeasuredHeight {
    contentRef: RefObject<HTMLDivElement | null>;
    /* For content that knows its own height, so it needs no `contentRef`. */
    report: (content: number) => void;
}

/*
 * Tells `onMeasure` the height a card would take to show all of its content, and again whenever that changes.
 * Before paint, so a card that opens is drawn at its height and what stands under it moves once.
 */
export function useMeasuredHeight(onMeasure: (height: number) => void): MeasuredHeight {
    const contentRef = useRef<HTMLDivElement>(null);
    const latest = useRef(onMeasure);

    useLayoutEffect(() => {
        latest.current = onMeasure;
    });

    useLayoutEffect(() => {
        const content = contentRef.current;

        if (content === null) {
            return;
        }

        const measure = (): void => latest.current(CHROME_H + content.offsetHeight);
        const resizes = new ResizeObserver(measure);
        resizes.observe(content);
        measure();

        return () => resizes.disconnect();
    }, []);

    return { contentRef, report: (content) => latest.current(CHROME_H + content) };
}
