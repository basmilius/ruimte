import { useLayoutEffect, useRef } from 'react';
import { keepFocus, returnFocus } from './own-host';

/* Where the own column or the panel of Home stands now, by the element it is drawn into (`own-host.ts`). */
export function OwnPlace({ host, className }: { host: HTMLElement; className?: string }) {
    const place = useRef<HTMLDivElement | null>(null);

    useLayoutEffect(() => {
        place.current?.append(host);
        returnFocus(host);

        // Before this place goes from the page, which takes the focus out of what stands in it.
        return () => keepFocus(host);
    }, [host]);

    return <div ref={place} className={className} />;
}
