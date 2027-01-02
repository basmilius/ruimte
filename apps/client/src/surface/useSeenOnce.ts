import { useEffect, useState, type RefObject } from 'react';

/*
 * Whether the element came near the screen once. `ahead` is how far outside it that counts, as a CSS length.
 * Without an observer everything counts as seen.
 */
export function useSeenOnce(ref: RefObject<HTMLElement | null>, ahead: string): boolean {
    const [seen, setSeen] = useState(() => typeof IntersectionObserver === 'undefined');

    useEffect(() => {
        const element = ref.current;

        if (seen || element === null) {
            return;
        }

        const observer = new IntersectionObserver(
            (entries) => {
                if (entries.some((entry) => entry.isIntersecting)) {
                    setSeen(true);
                }
            },
            { rootMargin: ahead }
        );
        observer.observe(element);

        return () => observer.disconnect();
    }, [ref, ahead, seen]);

    return seen;
}
