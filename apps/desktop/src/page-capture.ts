import type { CapturePointerSample, CaptureTarget } from '@ruimte/desktop-bridge';

/*
 * The one door through which a window records something, as pure decisions, so `main/guests.ts` and
 * `entry.ts` only wire them to Electron. A window may record itself or a browser guest it hosts, once,
 * shortly after it asked; never another window, the screen or a camera. Each rule here is a security
 * boundary: the app's page carries the local secret, and a guest carries any site on the web.
 */

/* How long a grant waits for the window's `getDisplayMedia()`: long enough for a page that is made live first. */
export const CAPTURE_GRANT_MS = 10_000;

/* At most one pointer sample per this many milliseconds, a paint at 120 hertz. */
export const POINTER_SAMPLE_MS = 8;

export function parseCaptureTarget(value: unknown): CaptureTarget | null {
    if (typeof value !== 'object' || value === null) {
        return null;
    }

    const target = value as { kind?: unknown; webContentsId?: unknown };

    if (target.kind === 'window') {
        return { kind: 'window' };
    }

    if (target.kind === 'guest' && typeof target.webContentsId === 'number' && Number.isSafeInteger(target.webContentsId) && target.webContentsId > 0) {
        return { kind: 'guest', webContentsId: target.webContentsId };
    }

    return null;
}

function sameTarget(a: CaptureTarget, b: CaptureTarget): boolean {
    return a.kind === b.kind && (a.kind === 'window' || (b.kind === 'guest' && a.webContentsId === b.webContentsId));
}

/* The part of a guest's `WebContents` the checks read. */
export interface GuestContents<Page> {
    isDestroyed(): boolean;
    getType(): string;
    readonly hostWebContents: Page | null;
}

/* Who asked: the page that sent the request and the window it is the page of (null for anything else, a guest included). */
export interface CaptureAsker<Page, Window> {
    readonly sender: Page;
    readonly senderWindow: Window | null;

    /* Whether the request came from the main frame of that page; a visual or an extension's frame never does. */
    readonly mainFrame: boolean;
}

/*
 * Whether a guest is one the asking window hosts, alive, of the kind asked for. `hostWebContents` and
 * the window the guest is drawn in must both be the asker's, as in `browser-routes.ts`, so a window
 * never reaches a guest of another window by guessing its id.
 */
export function guestOfAsker<Page, Window, Guest extends GuestContents<Page>>(
    guest: Guest | null | undefined,
    asker: CaptureAsker<Page, Window>,
    windowOf: (guest: Guest) => Window | null,
    kind: (guest: Guest) => boolean
): guest is Guest {
    if (guest === null || guest === undefined || asker.senderWindow === null || !asker.mainFrame) {
        return false;
    }

    if (guest.isDestroyed() || guest.getType() !== 'webview' || guest.hostWebContents !== asker.sender) {
        return false;
    }

    return windowOf(guest) === asker.senderWindow && kind(guest);
}

interface Pending {
    target: CaptureTarget;
    expiresAt: number;
}

interface GrantsOptions {
    now(): number;

    /* A grant was taken: the stream exists from here on, so the pointer of a guest starts. */
    onUse?(windowId: number, target: CaptureTarget): void;

    /* A grant that was in use ended: stopped, its window navigated or closed, or its guest went. */
    onEnd?(windowId: number, target: CaptureTarget): void;
}

/*
 * The grants per window, keyed by the window's id. A window holds at most one waiting grant and one in
 * use. A waiting grant is taken once, within `CAPTURE_GRANT_MS`; arming again replaces it.
 */
export class CaptureGrants {
    private readonly pending = new Map<number, Pending>();
    private readonly using = new Map<number, CaptureTarget>();
    private readonly options: GrantsOptions;

    constructor(options: GrantsOptions) {
        this.options = options;
    }

    /* Answers how long the grant waits. */
    arm(windowId: number, target: CaptureTarget): number {
        this.pending.set(windowId, { target, expiresAt: this.options.now() + CAPTURE_GRANT_MS });

        return CAPTURE_GRANT_MS;
    }

    /* The waiting grant of a window, without taking it, for Electron's permission check. */
    armed(windowId: number): CaptureTarget | null {
        const grant = this.pending.get(windowId);

        if (grant === undefined) {
            return null;
        }

        if (this.options.now() >= grant.expiresAt) {
            this.pending.delete(windowId);

            return null;
        }

        return grant.target;
    }

    /* Takes the waiting grant, once; what it names is in use from here until it ends. */
    take(windowId: number): CaptureTarget | null {
        const target = this.armed(windowId);

        if (target === null) {
            return null;
        }

        this.pending.delete(windowId);
        this.release(windowId);
        this.using.set(windowId, target);
        this.options.onUse?.(windowId, target);

        return target;
    }

    inUse(windowId: number): CaptureTarget | null {
        return this.using.get(windowId) ?? null;
    }

    /* Ends a grant of this target, waiting or in use; another target of the window is left alone. */
    end(windowId: number, target: CaptureTarget): void {
        const waiting = this.pending.get(windowId);

        if (waiting !== undefined && sameTarget(waiting.target, target)) {
            this.pending.delete(windowId);
        }

        const current = this.using.get(windowId);

        if (current !== undefined && sameTarget(current, target)) {
            this.release(windowId);
        }
    }

    /* The window navigated or closed: its page that asked is gone, and so is everything it was granted. */
    drop(windowId: number): void {
        this.pending.delete(windowId);
        this.release(windowId);
    }

    /* A guest went: no window keeps a grant of it. */
    dropGuest(webContentsId: number): void {
        const gone: CaptureTarget = { kind: 'guest', webContentsId };

        for (const windowId of [...this.pending.keys(), ...this.using.keys()]) {
            this.end(windowId, gone);
        }
    }

    private release(windowId: number): void {
        const current = this.using.get(windowId);

        if (current === undefined) {
            return;
        }

        this.using.delete(windowId);
        this.options.onEnd?.(windowId, current);
    }
}

/* What `input-event` hands over; key events carry no position and are never read. */
export interface PointerInput {
    readonly type: string;
    readonly x?: number;
    readonly y?: number;
}

const POINTER_EVENTS: ReadonlySet<string> = new Set(['mouseMove', 'mouseEnter', 'mouseDown', 'mouseUp', 'mouseWheel', 'contextMenu', 'mouseLeave']);

/*
 * The mouse over one guest that is being recorded, from the shell's `input-event` and `cursor-changed`,
 * which also see a frame of another origin inside the page. Samples are coalesced to at most one per
 * `schedule` round, and only position, shape and the button go out: never a key, never page content.
 */
export class PointerTrack {
    private sample: CapturePointerSample;
    private waiting: (() => void) | null = null;
    private stopped = false;
    private readonly emit: (sample: CapturePointerSample) => void;
    private readonly schedule: (run: () => void) => () => void;

    constructor(webContentsId: number, emit: (sample: CapturePointerSample) => void, schedule: (run: () => void) => () => void) {
        this.sample = { webContentsId, x: 0, y: 0, cursor: 'default', pressed: false, inside: false };
        this.emit = emit;
        this.schedule = schedule;
    }

    input(event: PointerInput): void {
        if (this.stopped || !POINTER_EVENTS.has(event.type)) {
            return;
        }

        if (event.type === 'mouseLeave') {
            this.update({ inside: false, pressed: false });

            return;
        }

        if (typeof event.x !== 'number' || typeof event.y !== 'number' || !Number.isFinite(event.x) || !Number.isFinite(event.y)) {
            return;
        }

        const pressed = event.type === 'mouseDown' ? true : event.type === 'mouseUp' ? false : this.sample.pressed;
        this.update({ inside: true, x: event.x, y: event.y, pressed });
    }

    cursor(type: string): void {
        if (this.stopped || typeof type !== 'string' || type.length === 0 || type.length > 64) {
            return;
        }

        this.update({ cursor: type });
    }

    stop(): void {
        this.stopped = true;
        this.waiting?.();
        this.waiting = null;
    }

    private update(change: Partial<CapturePointerSample>): void {
        const next = { ...this.sample, ...change };
        const before = this.sample;

        if (next.x === before.x && next.y === before.y && next.cursor === before.cursor && next.pressed === before.pressed && next.inside === before.inside) {
            return;
        }

        this.sample = next;

        if (this.waiting !== null) {
            return;
        }

        this.waiting = this.schedule(() => {
            this.waiting = null;

            if (!this.stopped) {
                this.emit(this.sample);
            }
        });
    }
}

/* Larger than any window; a rectangle beyond it is no rectangle a person pointed at. */
const RECT_MAX = 32_768;

/*
 * A rectangle of the window in CSS pixels, whole pixels that cover it, or null when it is none. The
 * part outside the window is cut by `capturePage` itself.
 */
export function parseCaptureRect(value: unknown): { x: number; y: number; width: number; height: number } | null {
    if (typeof value !== 'object' || value === null) {
        return null;
    }

    const rect = value as Record<string, unknown>;
    const numbers = [rect.x, rect.y, rect.width, rect.height];

    if (!numbers.every((number) => typeof number === 'number' && Number.isFinite(number))) {
        return null;
    }

    const [x, y, width, height] = numbers as number[];
    const left = Math.max(0, Math.floor(x!));
    const top = Math.max(0, Math.floor(y!));
    const right = Math.ceil(x! + width!);
    const bottom = Math.ceil(y! + height!);

    if (right - left < 1 || bottom - top < 1 || right > RECT_MAX || bottom > RECT_MAX) {
        return null;
    }

    return { x: left, y: top, width: right - left, height: bottom - top };
}
