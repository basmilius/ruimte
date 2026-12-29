import { watchArrival } from '@/splash/arrival';
import { drawSpinner } from '@/splash/spinner';
import { createSplashWait, SPLASH } from '@/splash/timeline';
import { loadingWord } from '@/splash/words';
import { SETTINGS_STORAGE_KEY } from '@/state/settings-key';
import { THEME_STORAGE_KEY } from '@/state/theme-key';
import { WORDMARK_HEIGHT, WORDMARK_PARTS, WORDMARK_VIEW_BOX, WORDMARK_WIDTH } from '@/ui/wordmark';

const SVG = 'http://www.w3.org/2000/svg';

/* The word in the middle, and on a window too narrow for it the part of the width it has on an iPhone. */
const WORD_WIDTH = 389;
const WORD_SHARE = 0.632;

const SPINNER = 20;
const SPINNER_BELOW = 36;
const SPINNER_STRENGTH = 0.55;

const HALO = 754;
const HALO_BEFORE = 331;
const HALO_PAST = 263;

/* Where the glow of a project has its middle in the box ADE CORE draws it in (`.ade-workspace-glow`). */
const GLOW = { x: 182, y: 23 };

/* In the units of the wordmark: how far left of the word the front of the light starts, and how far past it it ends. */
const FRONT_BEFORE = 540;
const FRONT_PAST = 260;

/* From the front of the light to where it has gone out, across the slanted front. */
const SLANT = { x: 520, y: 130 };

/* The mask reaches past the word on both sides wherever the front stands, the glow of the edges included. */
const MASK = { width: 5500, height: 688, before: 2600, above: 100 };

const FILL_STOPS = [
    [0, 1],
    [0.5, 0]
] as const;

const EDGE_STOPS = [
    [0.2, 0],
    [0.62, 1],
    [0.75, 1],
    [1, 0]
] as const;

/* The page has none of the client's tokens yet, so these are `--bg` and `--text` of the light theme and the ground of the drawing. White light would not show on a light ground. */
const PAINTS = {
    dark: { ground: '#08080a', lit: '#fff', text: '#ececf1', edge: '#fff', halo: '#cfd8ff', strength: 0.0275 },
    light: { ground: '#f4f4f5', lit: '#18181b', text: '#18181b', edge: '#738fff', halo: '#738fff', strength: 0.09 }
} as const;

type Paint = (typeof PAINTS)[keyof typeof PAINTS];

interface Point {
    x: number;
    y: number;
}

function stored(key: string): string | null {
    try {
        return localStorage.getItem(key);
    } catch {
        // A browser that blocks storage follows the system, as the client does.
        return null;
    }
}

function themeAtStart(): keyof typeof PAINTS {
    const theme = stored(THEME_STORAGE_KEY);

    if (theme === 'light' || theme === 'dark') {
        return theme;
    }

    return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function box(style: string, ...children: Element[]): HTMLElement {
    const element = document.createElement('div');

    element.style.cssText = `position:absolute;${style}`;
    element.append(...children);

    return element;
}

function drawWord(style: string): SVGElement {
    const svg = document.createElementNS(SVG, 'svg');

    svg.setAttribute('viewBox', WORDMARK_VIEW_BOX);
    svg.style.cssText = `position:absolute;inset:0;display:block;width:100%;height:100%;overflow:visible;${style}`;

    for (const { x, d } of WORDMARK_PARTS) {
        const path = document.createElementNS(SVG, 'path');

        path.setAttribute('d', d);
        path.setAttribute('transform', `translate(${x})`);
        path.setAttribute('fill-rule', 'evenodd');
        svg.append(path);
    }

    return svg;
}

/* Slow, fast, slow, on a cube each way, which two curves describe exactly. `at` draws a part of the way, which is even between two. */
function move(element: Element, at: (part: number) => string, duration: number): Animation {
    return element.animate(
        [
            { transform: at(0), easing: 'cubic-bezier(0.333333, 0, 0.666667, 0)' },
            { transform: at(0.5), easing: 'cubic-bezier(0.333333, 1, 0.666667, 1)' },
            { transform: at(1) }
        ],
        { duration, fill: 'both' }
    );
}

function fade(element: Element, from: number, to: number, duration: number, delay = 0): Animation {
    return element.animate({ opacity: [from, to] }, { duration, delay, fill: 'both' });
}

function nextFrame(): Promise<number> {
    return new Promise((resolve) => requestAnimationFrame(resolve));
}

function mix(from: number, to: number, part: number): number {
    return from + (to - from) * part;
}

/* The gradient of a slanted front, placed by hand since CSS measures a gradient from the corners of its box. */
function lightGradient(stops: readonly (readonly [number, number])[], unit: number): string {
    const reach = Math.hypot(SLANT.x, SLANT.y);
    const across = SLANT.x / reach;
    const down = SLANT.y / reach;
    const length = MASK.width * across + MASK.height * down;
    const front = (MASK.before - MASK.width / 2) * across + (MASK.above - MASK.height / 2) * down + length / 2;
    const angle = 90 + (Math.atan2(SLANT.y, SLANT.x) * 180) / Math.PI;

    return `linear-gradient(${angle}deg, ${stops.map(([at, alpha]) => `rgb(0 0 0 / ${alpha}) ${(front + at * reach) * unit}px`).join(', ')})`;
}

/*
 * Moves a front of light over `content`. A gradient that moves is painted on the main thread, so here the
 * masked box moves and what is in it moves back as much, which the compositor does while the app starts.
 */
function lightOver(content: Element, stops: readonly (readonly [number, number])[], width: number): HTMLElement {
    const unit = width / WORDMARK_WIDTH;
    const still = box(`left:${MASK.before * unit}px;top:${MASK.above * unit}px;width:${width}px;height:${WORDMARK_HEIGHT * unit}px`, content);

    const front = box(
        `left:${-MASK.before * unit}px;top:${-MASK.above * unit}px;width:${MASK.width * unit}px;height:${MASK.height * unit}px;mask-image:${lightGradient(stops, unit)}`,
        still
    );

    const at = (part: number): number => mix(-FRONT_BEFORE, WORDMARK_WIDTH + FRONT_PAST, part) * unit;

    move(front, (part) => `translateX(${at(part)}px)`, SPLASH.light);
    move(still, (part) => `translateX(${-at(part)}px)`, SPLASH.light);

    return front;
}

interface Landing {
    rect: DOMRect;
    color: string;
}

/* The wordmark of the page behind the splash screen, null where it shows none or something stands over it. */
function findLanding(splash: Element): Landing | null {
    const mark = document.querySelector('[data-splash-landing] svg');
    const rect = mark?.getBoundingClientRect();

    if (mark === null || rect === undefined || rect.width === 0) {
        return null;
    }

    const middle = [rect.x + rect.width / 2, rect.y + rect.height / 2] as const;
    // The wordmark itself lets the pointer through, so what is behind it answers.
    const top = document.elementsFromPoint(...middle).find((element) => !splash.contains(element));

    return top !== undefined && (top.contains(mark) || mark.contains(top)) ? { rect, color: getComputedStyle(mark).color } : null;
}

/* The light behind the title bar of the page, null while a person has it off. */
function findGlow(): { at: Point; color: string } | null {
    const glow = document.querySelector('.ade-workspace-glow');

    if (glow === null || glow.hasAttribute('data-off')) {
        return null;
    }

    const { x, y } = glow.getBoundingClientRect();

    return { at: { x: x + GLOW.x, y: y + GLOW.y }, color: getComputedStyle(glow).getPropertyValue('--workspace-glow') };
}

function haloLight(paint: Paint, color: string): HTMLElement {
    return box(`inset:0;background:radial-gradient(closest-side, ${color}, transparent);opacity:${paint.strength}`);
}

/*
 * Plays the splash screen over the page: a light goes over the word, first its edges and then its fill,
 * and the word flies to the wordmark of the app while that appears.
 */
export function playSplash(): void {
    const paint = PAINTS[themeAtStart()];
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const root = document.documentElement;
    const width = Math.min(WORD_WIDTH, innerWidth * WORD_SHARE);
    const height = (width * WORDMARK_HEIGHT) / WORDMARK_WIDTH;
    const left = (innerWidth - width) / 2;
    const top = (innerHeight - height) / 2;

    // The wordmark stays away until the word lands on it.
    const style = document.createElement('style');
    style.textContent = `html[data-splash] { background: ${paint.ground} } html[data-splash] [data-splash-landing] { visibility: hidden }`;

    const cool = haloLight(paint, paint.halo);
    const halo = box(`left:${-HALO / 2}px;top:${-HALO / 2}px;width:${HALO}px;height:${HALO}px;opacity:0`, cool);
    // The flight moves this one, since the halo itself is still on its way with the light when the word leaves.
    const haloFlight = box('inset:0', halo);
    const sky = box(`inset:0;overflow:hidden;background:${paint.ground}`, haloFlight);
    const word = box(`left:${left}px;top:${top}px;width:${width}px;height:${height}px;transform-origin:0 0`);
    const waiting = box(`left:0;right:0;top:${top + height + SPINNER_BELOW}px;text-align:center;color:${paint.text}`);
    const splash = box('position:fixed;inset:0;z-index:2147483647;overflow:hidden;contain:strict;cursor:default', sky, word, waiting);

    sky.setAttribute('aria-hidden', 'true');
    word.setAttribute('aria-hidden', 'true');
    // There from the start, since a screen reader only announces what comes into a region it knows.
    waiting.setAttribute('role', 'status');

    const haloFrom: Point = { x: left - HALO_BEFORE, y: innerHeight / 2 };
    const haloTo: Point = { x: left + width + HALO_PAST, y: innerHeight / 2 };

    const between = (from: Point, to: Point) => (part: number) => `translate(${mix(from.x, to.x, part)}px, ${mix(from.y, to.y, part)}px)`;

    /* Answers how long the light is on its way once its first frame shows. A page behind another only gets there once it is seen. */
    const light = async (): Promise<number> => {
        if (calm) {
            word.append(drawWord(`fill:${paint.text}`));
            await nextFrame();
            await nextFrame();

            return 0;
        }

        const edge = `fill:none;stroke:${paint.edge};stroke-width:9;filter:drop-shadow(0 0 ${(10 * width) / WORDMARK_WIDTH}px ${paint.edge})`;

        word.append(lightOver(drawWord(edge), EDGE_STOPS, width), lightOver(drawWord(`fill:${paint.lit}`), FILL_STOPS, width));
        fade(halo, 0, 1, SPLASH.haloAppears);

        const { startTime } = await move(halo, between(haloFrom, haloTo), SPLASH.light).ready;

        return Number(document.timeline.currentTime) - Number(startTime);
    };

    const end = (): void => {
        splash.remove();
        style.remove();
        delete root.dataset.splash;
    };

    const fly = ({ rect, color }: Landing): void => {
        const glow = findGlow();
        const target = glow?.at ?? { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
        const text = drawWord(`fill:${color}`);

        word.append(text);
        fade(text, 0, 1, SPLASH.flight);
        move(
            word,
            (part) => `translate(${mix(0, rect.x - left, part)}px, ${mix(0, rect.y - top, part)}px) scale(${mix(1, rect.width / width, part)})`,
            SPLASH.flight
        );
        move(haloFlight, between({ x: 0, y: 0 }, { x: target.x - haloTo.x, y: target.y - haloTo.y }), SPLASH.flight);
        fade(halo, 1, 0, SPLASH.haloFade, SPLASH.haloFades);

        if (glow !== null) {
            const warm = haloLight(paint, glow.color);

            halo.append(warm);
            fade(cool, paint.strength, 0, SPLASH.flight);
            fade(warm, 0, paint.strength, SPLASH.flight);
        }
    };

    const spin = (): void => {
        waiting.append(drawSpinner(SPINNER, loadingWord(stored(SETTINGS_STORAGE_KEY), window.ruimteDesktop?.systemLanguages ?? navigator.languages)));
        fade(waiting, 0, SPINNER_STRENGTH, SPLASH.spinnerFade);
    };

    const leave = (): void => {
        const landing = findLanding(splash);
        const duration = SPLASH.ends - SPLASH.appBegins;

        if (landing !== null && !calm) {
            word.replaceChildren(drawWord(`fill:${paint.lit}`));
            fly(landing);
        } else {
            delete root.dataset.splash;
            fade(word, 1, 0, duration, SPLASH.appBegins);
        }

        // Before the app shows through, whatever the spinner had faded in to.
        fade(waiting, Number(getComputedStyle(waiting).opacity), 0, SPLASH.appBegins);
        void fade(sky, 1, 0, duration, SPLASH.appBegins).finished.then(end);
    };

    const wait = createSplashWait({ after: (ms, run) => void setTimeout(run, ms), spin, leave });

    watchArrival(window, () => wait.appArrived());
    root.dataset.splash = '';
    document.head.append(style);
    document.body.append(splash);

    void light().then(wait.begin);
}
