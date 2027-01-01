'use client';

import { type CSSProperties, type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import type { Rect } from '../app/edge-route.ts';
import { NarrowContext } from './narrow.ts';
import { PlaybackContext, useStagePlayback } from './playback.ts';

/* Tailwind's `sm`, below which a whole window would be too small to read. */
const NARROW = '(width < 40rem)';

interface SceneProps {
    readonly width: number;
    readonly height: number;
    readonly label: string;

    /** The part to show on a phone, instead of all of it. */
    readonly crop?: Rect;
    readonly children: ReactNode;
}

/**
 * A scene drawn at a fixed size and scaled to its container, so every node keeps its place from a
 * phone to a wide screen. The drawing is one image to a screen reader, described by `label`.
 */
export function Scaled({ width, height, label, crop, children }: SceneProps) {
    const ref = useRef<HTMLDivElement>(null);
    const [scale, setScale] = useState<number | null>(null);
    const [narrow, setNarrow] = useState(false);
    const shown = narrow && crop ? crop : { x: 0, y: 0, w: width, h: height };
    const cropWidth = crop?.w ?? width;

    useLayoutEffect(() => {
        const element = ref.current;
        if (!element) {
            return;
        }
        const resize = new ResizeObserver(([entry]) => {
            const small = window.matchMedia(NARROW).matches;
            setNarrow(small);
            setScale(entry.contentRect.width / (small ? cropWidth : width));
        });
        resize.observe(element);
        return () => resize.disconnect();
    }, [width, cropWidth]);

    // Until the first measure the drawing is at its full size, so the frame clips it rather than let a phone's page
    // scroll sideways; the margin keeps the shadows of nodes at the edge.
    return (
        <div
            ref={ref}
            role="img"
            aria-label={label}
            className={`relative aspect-(--whole) w-full overflow-clip ${crop ? 'max-sm:aspect-(--part)' : '[overflow-clip-margin:16px]'}`}
            style={{ '--whole': `${width} / ${height}`, '--part': `${cropWidth} / ${crop?.h ?? height}` } as CSSProperties}
        >
            <div
                aria-hidden
                inert
                className="absolute top-0 left-0 origin-top-left"
                style={{ width, height, transform: `scale(${scale ?? 1}) translate(${-shown.x}px, ${-shown.y}px)`, opacity: scale === null ? 0 : 1 }}
            >
                <NarrowContext value={narrow}>{children}</NarrowContext>
            </div>
        </div>
    );
}

/** A scaled scene that plays while it is on screen. */
export function Stage(props: SceneProps) {
    const ref = useRef<HTMLDivElement>(null);
    const playback = useStagePlayback(ref);
    return (
        <div ref={ref}>
            <PlaybackContext value={playback}>
                <Scaled {...props} />
            </PlaybackContext>
        </div>
    );
}
