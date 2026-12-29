/* The moments of the splash screen, in milliseconds. `apps/ios/App/Splash/SplashTimeline.swift` holds the same ones for the iPhone. */
export const SPLASH = {
    /* The light goes over the word and on past it, so the word is whole at 0.77 of this, which is when it leaves. */
    light: 1300,
    haloAppears: 340,
    /* The earliest the word leaves the middle, from the first frame. */
    leaves: 1000,
    /* A start that takes this long gets a spinner under the word, from the first frame. */
    spinner: 4000,
    spinnerFade: 500,

    /* From here on after the word left. */
    flight: 600,
    appBegins: 200,
    haloFades: 500,
    haloFade: 450,
    ends: 700
} as const;

export const SHORTEST_SPLASH = SPLASH.leaves + SPLASH.ends;

interface SplashWaitOptions {
    after(ms: number, run: () => void): void;
    spin(): void;
    leave(): void;
}

interface SplashWait {
    /* `elapsed` is how long the animation ran before the page heard that it started. */
    begin(elapsed: number): void;
    appArrived(): void;
}

/*
 * Lets the word go once the app has something to show, and never before the light went over it. Nothing else ends the
 * wait, so every way a start can end has to say so (`arrival.ts`).
 */
export function createSplashWait({ after, spin, leave }: SplashWaitOptions): SplashWait {
    let lit = false;
    let arrived = false;
    let left = false;

    const go = (): void => {
        if (!left) {
            left = true;
            leave();
        }
    };

    return {
        begin(elapsed) {
            after(SPLASH.leaves - elapsed, () => {
                lit = true;

                if (arrived) {
                    go();
                }
            });
            after(SPLASH.spinner - elapsed, () => {
                if (!left) {
                    spin();
                }
            });
        },
        appArrived() {
            arrived = true;

            if (lit) {
                go();
            }
        }
    };
}
