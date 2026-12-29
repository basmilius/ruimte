/* The moments of the splash screen, in milliseconds. `apps/ios/App/Splash/SplashTimeline.swift` holds the same ones for the iPhone. */
export const SPLASH = {
    /* The light goes over the word and on past it, so the word is whole at 0.77 of this, which is when it leaves. */
    light: 1300,
    haloAppears: 340,
    /* The word leaves the middle, from the first frame. */
    leaves: 1000,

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
    leave(): void;
}

interface SplashWait {
    /* `elapsed` is how long the animation ran before the page heard that it started. */
    begin(elapsed: number): void;
    appArrived(): void;
}

/*
 * Lets the word go once the light went over it. A page that is not drawn by then holds it until it is, and nothing else
 * does, so every page a window can start with has to say so (`arrival.ts`).
 */
export function createSplashWait({ after, leave }: SplashWaitOptions): SplashWait {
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
        },
        appArrived() {
            arrived = true;

            if (lit) {
                go();
            }
        }
    };
}
