/* The beat every pet on the page moves to, about six frames a second, which pixel art needs no more than.
   The pets keep this pace rather than the spinners', so their beat is a clock of its own. */
export const PET_TICK_MS = 160;

/* How often a beat that holds still looks whether a person is back. It paints nothing, so no frame comes of it. */
export const PET_AWAY_CHECK_MS = 1000;

type TickListener = (tick: number) => void;

const listeners = new Set<TickListener>();
let timer: ReturnType<typeof setTimeout> | null = null;
let tick = 0;

/*
 * Whether a person is elsewhere: the window is hidden, or another window or app has the keyboard. Chromium
 * keeps hundreds of megabytes of GPU memory for a window that paints at all and frees them only after about
 * ten seconds without a frame, so the pets hold still until someone is back at this window.
 */
function away(): boolean {
    return typeof document !== 'undefined' && (document.hidden || !document.hasFocus());
}

/* The next beat on a grid of the document's clock, so a late timer does not drift and every pet keeps one phase.
   `performance.now()` and `document.timeline` share their origin. */
function schedule(): void {
    timer = setTimeout(beat, away() ? PET_AWAY_CHECK_MS : PET_TICK_MS - (performance.now() % PET_TICK_MS));
}

function beat(): void {
    if (!away()) {
        tick += 1;

        for (const each of listeners) {
            each(tick);
        }
    }

    // The last pet may have left on this beat.
    if (listeners.size === 0) {
        timer = null;
        return;
    }

    schedule();
}

/*
 * One timer for the whole page, running only while a pet listens, so a pet repaints its own canvas
 * on a beat without React rendering anything for it. A pet that comes while the beat holds still is
 * painted once, so a mood that changes behind a person's back still shows.
 */
export function onPetTick(listener: TickListener): () => void {
    listeners.add(listener);
    listener(tick);
    if (timer === null) {
        schedule();
    }
    return () => {
        listeners.delete(listener);
        if (listeners.size === 0 && timer !== null) {
            clearTimeout(timer);
            timer = null;
        }
    };
}
