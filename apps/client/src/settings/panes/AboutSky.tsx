import { createGalaxy, type GalaxyFraming, type GalaxyRenderer } from '@ruimte/galaxy';
import { useEffect, useRef, useState } from 'react';
import still from '@/settings/panes/about-sky.webp';

const REVEAL_SECONDS = 2.6;

/* Nothing here moves fast enough to need more frames, and a laptop on battery notices the difference. */
const FRAME_MS = 1000 / 30;

/* How far the pane scrolls until the sky is dark, as `.about-sky-art` fades it. */
const FADE_DISTANCE = 330;

/* How much faster the camera flies while a person holds the sky down, and how fast that comes and goes, per second. */
const HELD_SPEED = 16;
const SPEED_UP = 3;
const SLOW_DOWN = 1.3;

/* The widths the measures below were drawn for: the window at its narrowest, and at its full size. */
const NARROW = { width: 402, scale: 240, roll: -24 };
const WIDE = { width: 968, scale: 470, roll: -16 };

function framingOf(width: number): GalaxyFraming {
    const share = Math.min(1, Math.max(0, (width - NARROW.width) / (WIDE.width - NARROW.width)));

    return {
        center: [width / 2, 146],
        scale: NARROW.scale + (WIDE.scale - NARROW.scale) * share,
        roll: NARROW.roll + (WIDE.roll - NARROW.roll) * share,
        sky: 310,
        diskStars: 24000,
        flightStars: 320
    };
}

/** The galaxy of the website behind the About pane. The rows scroll over it, and it goes dark as they do. */
export function AboutSky() {
    const container = useRef<HTMLDivElement>(null);
    const canvas = useRef<HTMLCanvasElement>(null);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        const element = canvas.current;
        const sky = container.current;

        if (!element || !sky || failed) {
            return;
        }

        const galaxy: GalaxyRenderer | null = createGalaxy(element);

        if (galaxy === null) {
            setFailed(true);

            return;
        }

        const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
        let frame = 0;
        let last = 0;
        let time = 0;
        let travel = 0;
        let speed = 0;
        let held = false;

        const draw = () => {
            const reveal = motion.matches ? 1 : 1 - (1 - Math.min(1, time / REVEAL_SECONDS)) ** 3;
            galaxy.draw({ time, travel, reveal });
        };

        const tick = (now: number) => {
            frame = requestAnimationFrame(tick);

            // A little early counts, or a 60 Hz screen would skip two frames as often as one.
            if (last !== 0 && now - last < FRAME_MS - 4) {
                return;
            }

            const step = last === 0 ? 0 : Math.min((now - last) / 1000, 0.1);
            last = now;

            if (Number(getComputedStyle(sky).getPropertyValue('--settings-scroll')) >= FADE_DISTANCE) {
                return;
            }

            speed += ((held ? 1 : 0) - speed) * Math.min(1, step * (held ? SPEED_UP : SLOW_DOWN));
            time += step;
            travel += step * (1 + speed * HELD_SPEED);
            draw();
        };

        const sync = () => {
            cancelAnimationFrame(frame);
            last = 0;

            if (motion.matches) {
                draw();
            } else if (!document.hidden) {
                frame = requestAnimationFrame(tick);
            }
        };

        const resize = () => {
            galaxy.resize(sky.clientWidth, sky.clientHeight, framingOf(sky.clientWidth), Math.min(window.devicePixelRatio || 1, 2));
            draw();
        };

        const press = ({ clientX, clientY }: PointerEvent) => {
            const { left, right, top, bottom } = sky.getBoundingClientRect();
            held = clientX >= left && clientX <= right && clientY >= top && clientY <= bottom;
        };

        const release = () => {
            held = false;
        };

        const lose = () => setFailed(true);
        const bounds = new ResizeObserver(resize);
        bounds.observe(sky);
        element.addEventListener('webglcontextlost', lose);
        motion.addEventListener('change', sync);
        document.addEventListener('visibilitychange', sync);
        // The rows lie over the sky, so a press never reaches it.
        window.addEventListener('pointerdown', press, { passive: true });
        window.addEventListener('pointerup', release, { passive: true });
        window.addEventListener('pointercancel', release, { passive: true });
        sync();

        return () => {
            cancelAnimationFrame(frame);
            bounds.disconnect();
            element.removeEventListener('webglcontextlost', lose);
            motion.removeEventListener('change', sync);
            document.removeEventListener('visibilitychange', sync);
            window.removeEventListener('pointerdown', press);
            window.removeEventListener('pointerup', release);
            window.removeEventListener('pointercancel', release);
            galaxy.dispose();
        };
    }, [failed]);

    return (
        <div ref={container} className="about-sky">
            <div className="about-sky-art">
                {failed ? <img src={still} alt="" className="about-sky-galaxy" /> : <canvas ref={canvas} className="about-sky-galaxy" />}
                <div className="about-sky-shade" />
            </div>
        </div>
    );
}
