import { createContext, type RefObject, useContext, useEffect, useLayoutEffect, useState } from 'react';
import { useReducedAnimations } from '../motion-preferences.ts';

export const EASE = [0.22, 1, 0.36, 1] as const;

export interface Playback {
    /** On screen and allowed to move. */
    readonly playing: boolean;
    /** Reduced motion: every scene shows its last step and stays there. */
    readonly still: boolean;
}

export const PlaybackContext = createContext<Playback>({ playing: false, still: true });

export function usePlayback(): Playback {
    return useContext(PlaybackContext);
}

/**
 * Walks a scene through its steps, one duration (ms) each, and starts over after the last. A scene
 * off screen holds its step, so it never runs where nobody looks. Pass a module constant: a new
 * array per render restarts the step.
 */
export function useTimeline(durations: readonly number[]): number {
    const { playing, still } = usePlayback();
    const [step, setStep] = useState(0);
    const last = durations.length - 1;

    useEffect(() => {
        if (!playing || still) {
            return;
        }
        const timer = window.setTimeout(() => setStep((current) => (current >= last ? 0 : current + 1)), durations[step]);
        return () => window.clearTimeout(timer);
    }, [playing, still, step, last, durations]);

    return still ? last : step;
}

/** A counter from `start` that goes up by one every `ms` while the scene plays, and starts over each time `running` changes. */
export function useTicks(start: number, ms: number, running = true): number {
    const { playing } = usePlayback();
    const [ticks, setTicks] = useState(start);
    const [wasRunning, setWasRunning] = useState(running);

    if (running !== wasRunning) {
        setWasRunning(running);
        setTicks(start);
    }

    useEffect(() => {
        if (!playing || !running) {
            return;
        }

        const timer = window.setInterval(() => setTicks((current) => current + 1), ms);

        return () => window.clearInterval(timer);
    }, [playing, running, ms]);

    return ticks;
}

/**
 * Whether a scene may move: while a third of `ref` is on screen, and never under reduced motion.
 */
export function useStagePlayback(ref: RefObject<HTMLElement | null>): Playback {
    const [visible, setVisible] = useState(false);
    const reduced = useReducedAnimations();

    useLayoutEffect(() => {
        const element = ref.current;
        if (!element) {
            return;
        }
        const view = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { threshold: 0.35 });
        view.observe(element);
        return () => view.disconnect();
    }, [ref]);

    return { playing: visible && !reduced, still: reduced };
}
