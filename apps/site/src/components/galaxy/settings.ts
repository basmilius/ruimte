type Color = readonly [number, number, number];

/* A measure on a 390px phone and on a 1440px desktop; every width between gets its share. */
export type Span = readonly [phone: number, desktop: number];

interface GalaxySettings {
    /* Degrees the disk leans back, from 0 (seen from above) to 90 (seen from the side), and turns on the screen. */
    readonly tilt: number;
    readonly roll: Span;

    /* Pixels per unit of the galaxy, which is about 2.3 units from its center to its edge. */
    readonly scale: Span;

    /* Where its center stands down the sky above the headline, from 0 to 1. */
    readonly down: Span;

    /* How far away the camera is in units; close by, the front of the disk grows and the back shrinks. */
    readonly distance: number;

    /* Radians a second the arms turn. */
    readonly spin: number;
    readonly arms: { readonly count: number; readonly pitch: number; readonly width: number };
    readonly colors: { readonly arm: Color; readonly young: Color; readonly core: Color };
    readonly gas: {
        readonly steps: number;
        readonly thickness: number;
        readonly light: number;
        readonly dust: number;
        readonly bulge: number;
        readonly bulgeSize: number;
        readonly gamma: number;

        /* Mip levels to step down, more of them farther out, so the clouds stay soft where the camera is close to them. */
        readonly softness: number;
    };
    readonly disk: { readonly count: Span; readonly size: number; readonly brightness: number; readonly thickness: number };
    readonly flight: { readonly count: Span; readonly size: number; readonly brightness: number; readonly speed: number; readonly turn: number };

    /* Still stars behind it all, for a desktop's sky. */
    readonly backdrop: number;
}

/* The camera inside the galaxy, on its way to the core past stars that glow. */
export const GALAXY: GalaxySettings = {
    tilt: 34,
    roll: [-24, -16],
    scale: [235, 600],
    down: [0.55, 0.53],
    distance: 2.6,
    spin: 0.02,
    arms: { count: 3, pitch: 2.2, width: 0.26 },
    colors: { arm: [0.5, 0.72, 1.25], young: [0.62, 0.5, 1.25], core: [1.2, 0.88, 0.62] },
    gas: { steps: 10, thickness: 0.02, light: 0.24, dust: 1, bulge: 3, bulgeSize: 0.075, gamma: 1.05, softness: 2.5 },
    disk: { count: [14000, 60000], size: 1, brightness: 0.55, thickness: 0.03 },
    flight: { count: [300, 760], size: 92, brightness: 1, speed: 0.012, turn: 0.012 },
    backdrop: 160
};
