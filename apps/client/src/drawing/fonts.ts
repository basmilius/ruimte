import { DEFAULT_FONT_STACKS } from '@adecore/drawing';
import { useEffect, useState } from 'react';
import { fireAndForget } from '@/transport-api/transport';

let loaded: Promise<void> | null = null;

/*
 * Kalam is the hand of a drawing, loaded on first use rather than with the app. The text is only
 * measured once the face is really there: measuring against the fallback would size every box wrong.
 */
export function loadDrawingFont(): Promise<void> {
    loaded ??= (async () => {
        await import('@fontsource/kalam/400.css');
        if (typeof document === 'undefined' || !document.fonts) {
            return;
        }
        await fireAndForget('document.fonts.load', document.fonts.load(`400 20px ${DEFAULT_FONT_STACKS.hand}`));
    })();
    return loaded;
}

/* Whether the hand is there. It loads with the first drawing on screen, which has to paint again once this turns true. */
export function useDrawingFont(): boolean {
    const [ready, setReady] = useState(false);

    useEffect(() => {
        let alive = true;

        void loadDrawingFont().then(() => {
            if (alive) {
                setReady(true);
            }
        });

        return () => {
            alive = false;
        };
    }, []);

    return ready;
}
