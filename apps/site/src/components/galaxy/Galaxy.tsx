'use client';

import type { GalaxyRenderer } from '@ruimte/galaxy';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useReducedAnimations } from '../motion-preferences.ts';
import { framingOf } from './framing.ts';

const STILL = '/galaxy.webp';
const REVEAL_SECONDS = 2.6;

/* Nothing here moves fast enough to need more frames, and a laptop on battery notices the difference. */
const FRAME_MS = 1000 / 30;

/* How far the page scrolls, as a part of the sky, until the galaxy is black. */
const FADE_DISTANCE = 0.8;

/** How bright the galaxy is, from 1 at the top of the page to 0 once the page has moved over it. */
function brightnessAt(sky: number): number {
    const passed = Math.min(1, Math.max(0, window.scrollY / (sky * FADE_DISTANCE)));

    return (1 - passed) ** 2;
}

/**
 * The galaxy behind the page, drawn on a canvas, or a picture of it where that cannot be. It stays in place while the
 * page scrolls over it and goes black with the scroll. `--sky` is the height above the headline, in `svh`, so a phone's
 * address bar never resizes it.
 */
export function Galaxy() {
    const reduced = useReducedAnimations();
    const [failed, setFailed] = useState(false);
    const canvas = useRef<HTMLCanvasElement>(null);
    const sky = useRef<HTMLDivElement>(null);
    const backdrop = useRef<HTMLDivElement>(null);

    useLayoutEffect(() => {
        const element = backdrop.current;
        const above = sky.current;

        if (!element || !above) {
            return;
        }

        const fade = () => {
            const brightness = brightnessAt(above.clientHeight);
            element.style.opacity = String(brightness);
            element.style.visibility = brightness === 0 ? 'hidden' : 'visible';
        };

        fade();
        window.addEventListener('scroll', fade, { passive: true });
        window.addEventListener('resize', fade);

        return () => {
            window.removeEventListener('scroll', fade);
            window.removeEventListener('resize', fade);
        };
    }, []);

    useEffect(() => {
        const element = canvas.current;
        const above = sky.current;

        if (!element || !above || failed) {
            return;
        }

        let galaxy: GalaxyRenderer | null = null;
        let stopped = false;
        let frame = 0;
        let visible = false;
        let time = 0;
        let last = 0;

        const draw = () => {
            const reveal = reduced ? 1 : 1 - (1 - Math.min(1, time / REVEAL_SECONDS)) ** 3;
            galaxy?.draw({ time: reduced ? 0 : time, reveal });
        };

        const tick = (now: number) => {
            frame = requestAnimationFrame(tick);

            // A little early counts, or a 60 Hz screen would skip two frames as often as one.
            if (last !== 0 && now - last < FRAME_MS - 4) {
                return;
            }

            time += last === 0 ? 0 : Math.min((now - last) / 1000, 0.1);
            last = now;
            draw();
        };

        const sync = () => {
            cancelAnimationFrame(frame);
            last = 0;

            if (galaxy !== null && !reduced && visible && !document.hidden) {
                frame = requestAnimationFrame(tick);
            }
        };

        const look = () => {
            const now = brightnessAt(above.clientHeight) > 0;

            if (now !== visible) {
                visible = now;
                sync();
            }
        };

        const resize = () => {
            const framing = framingOf(element.clientWidth, above.clientHeight);
            galaxy?.resize(element.clientWidth, element.clientHeight, framing, Math.min(window.devicePixelRatio || 1, 2));
            draw();
            look();
        };

        const lose = () => setFailed(true);
        const bounds = new ResizeObserver(resize);

        const start = async () => {
            const { createGalaxy } = await import('@ruimte/galaxy');

            if (stopped) {
                return;
            }

            galaxy = createGalaxy(element);

            if (galaxy === null) {
                setFailed(true);

                return;
            }

            bounds.observe(element);
            window.addEventListener('scroll', look, { passive: true });
            element.addEventListener('webglcontextlost', lose);
            document.addEventListener('visibilitychange', sync);
        };

        start().catch(lose);

        return () => {
            stopped = true;
            cancelAnimationFrame(frame);
            bounds.disconnect();
            window.removeEventListener('scroll', look);
            element.removeEventListener('webglcontextlost', lose);
            document.removeEventListener('visibilitychange', sync);
            galaxy?.dispose();
        };
    }, [reduced, failed]);

    return (
        <div ref={backdrop} aria-hidden className="pointer-events-none fixed inset-x-0 top-0 -z-10 h-[calc(var(--sky)*1.5)] overflow-hidden">
            {failed ? (
                <img src={STILL} alt="" className="absolute inset-0 size-full object-cover object-top" />
            ) : (
                <canvas ref={canvas} className="absolute inset-0 size-full" />
            )}
            <noscript>
                <img src={STILL} alt="" className="absolute inset-0 size-full object-cover object-top" />
            </noscript>
            <div ref={sky} className="absolute inset-x-0 top-0 h-(--sky)" />
            <div className="galaxy-edge absolute inset-0" />
        </div>
    );
}
