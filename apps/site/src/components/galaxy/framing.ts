import type { GalaxyFraming } from '@ruimte/galaxy';

/* A measure on a 390px phone and on a 1440px desktop; every width between gets its share. */
type Span = readonly [phone: number, desktop: number];

const PHONE_WIDTH = 390;
const DESKTOP_WIDTH = 1440;

const ROLL: Span = [-24, -16];
const SCALE: Span = [235, 600];
const DISK_STARS: Span = [14000, 60000];
const FLIGHT_STARS: Span = [300, 760];

/* Where its center stands down the sky above the headline, from 0 to 1. */
const DOWN: Span = [0.55, 0.53];

function between([phone, desktop]: Span, width: number): number {
    const share = Math.min(1, Math.max(0, (width - PHONE_WIDTH) / (DESKTOP_WIDTH - PHONE_WIDTH)));

    return phone + (desktop - phone) * share;
}

/** Where the galaxy stands behind the page; `sky` is the height above the headline. */
export function framingOf(width: number, sky: number): GalaxyFraming {
    return {
        center: [width / 2, sky * between(DOWN, width)],
        // Wider than the design the galaxy grows along, but never so far that its foot reaches the headline.
        scale: between(SCALE, width) * Math.min(1.25, Math.max(1, width / DESKTOP_WIDTH)),
        roll: between(ROLL, width),
        sky,
        diskStars: Math.round(between(DISK_STARS, width)),
        flightStars: Math.round(between(FLIGHT_STARS, width))
    };
}
