import { useLayoutEffect, useRef } from 'react';

/* Where the own column stands now, by the element it is drawn into (`own-host.ts`). */
export function OwnPlace({ host, className }: { host: HTMLElement; className?: string }) {
    const place = useRef<HTMLDivElement | null>(null);

    useLayoutEffect(() => {
        place.current?.append(host);
    }, [host]);

    return <div ref={place} className={className} />;
}
