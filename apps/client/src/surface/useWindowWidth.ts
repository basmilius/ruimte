import { useSyncExternalStore } from 'react';

/* What a drag of a column beside the canvas leaves it, so there is room to work in however wide the column is asked for. */
export const MIN_CANVAS_WIDTH = 360;

function subscribe(onChange: () => void): () => void {
    window.addEventListener('resize', onChange);

    return () => window.removeEventListener('resize', onChange);
}

function windowWidth(): number {
    return window.innerWidth;
}

export function useWindowWidth(): number {
    return useSyncExternalStore(subscribe, windowWidth, windowWidth);
}
