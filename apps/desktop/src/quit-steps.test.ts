import { describe, expect, spyOn, test } from 'bun:test';
import { EventEmitter } from 'node:events';
import { createWindows } from '@adecore/shell';
import type { App } from 'electron';
import { installQuitSteps } from './quit-steps';

function quitEvent() {
    return {
        defaultPrevented: false,
        preventDefault() {
            this.defaultPrevented = true;
        }
    };
}

/* The clock of the shell and the steps, run by hand. */
class Timers {
    private pending: { run: () => void; ms: number }[] = [];

    readonly later = (run: () => void, ms: number): (() => void) => {
        const timer = { run, ms };
        this.pending.push(timer);

        return () => {
            this.pending = this.pending.filter((other) => other !== timer);
        };
    };

    /* Fires what is due at once, and with `limit` also what waits on a hanging step. */
    fire(limit = false): boolean {
        const due = this.pending.filter(({ ms }) => limit || ms === 0);
        this.pending = this.pending.filter((timer) => !due.includes(timer));
        due.forEach(({ run }) => run());

        return due.length > 0;
    }

    waits(): boolean {
        return this.pending.some(({ ms }) => ms > 0);
    }
}

class FakeWindow extends EventEmitter {
    readonly webContents = Object.assign(new EventEmitter(), { id: 0 });
    readonly id: number;
    refuses = false;
    private readonly app: FakeApp;
    private destroyed = false;

    constructor(id: number, app: FakeApp) {
        super();
        this.id = id;
        this.app = app;
        app.windows.push(this);
    }

    getNormalBounds() {
        return { x: 0, y: 0, width: 1, height: 1 };
    }

    isDestroyed(): boolean {
        return this.destroyed;
    }

    close(): void {
        this.emit('close', quitEvent());

        if (this.refuses) {
            this.webContents.emit('will-prevent-unload', quitEvent());
            this.app.quitting = false;

            return;
        }

        this.destroyed = true;
        this.app.windows = this.app.windows.filter((window) => window !== this);
        this.app.events.push(`closed ${this.id}`);
        this.emit('closed');
    }
}

/* Electron's own order (`shell/browser/browser.cc`): a quit during a quit is ignored, and a prevented event ends the quit after its listeners. */
class FakeApp extends EventEmitter {
    readonly events: string[] = [];
    windows: FakeWindow[] = [];
    quitting = false;
    ended = false;

    quit(): void {
        if (this.quitting || this.ended) {
            return;
        }

        const before = quitEvent();
        this.quitting = true;
        this.emit('before-quit', before);

        if (before.defaultPrevented) {
            this.quitting = false;

            return;
        }

        this.windows.forEach((window) => window.close());

        if (!this.quitting || this.windows.length > 0) {
            return;
        }

        const will = quitEvent();
        this.emit('will-quit', will);

        if (will.defaultPrevented) {
            this.quitting = false;

            return;
        }

        this.ended = true;
        this.events.push('ended');
    }
}

function rig(options: { confirm?: () => boolean; steps?: (() => Promise<void>)[]; windows?: number } = {}) {
    const app = new FakeApp();
    const timers = new Timers();
    let created = 0;

    const windows = createWindows({
        state: { has: () => false, bounds: () => ({ width: 1, height: 1 }), track: () => undefined, flush: () => undefined } as never,
        session: { read: () => JSON.stringify({ version: 1, windows: Array.from({ length: options.windows ?? 2 }, () => null) }), write: () => undefined },
        create: () => new FakeWindow(++created, app) as never,
        platform: 'darwin',
        setTimeout: timers.later
    });

    windows.attach(app as unknown as App, { confirmQuit: options.confirm ?? (() => true) });
    installQuitSteps(app as unknown as App, {
        steps: options.steps ?? [async () => void app.events.push('settled'), async () => void app.events.push('stopped')],
        later: timers.later
    });
    windows.restore();

    /* Until nothing moves anymore but a step that hangs. */
    const settle = async (): Promise<void> => {
        do {
            for (let i = 0; i < 20; i++) {
                await Promise.resolve();
            }
        } while (timers.fire());
    };

    return { app, timers, settle };
}

describe('a quit', () => {
    test('stops the machine after the last window closed, and then ends the app', async () => {
        const { app, settle } = rig();
        app.quit();
        await settle();

        expect(app.events).toEqual(['closed 1', 'closed 2', 'settled', 'stopped', 'ended']);
    });

    test('that is turned down closes and stops nothing', async () => {
        const { app, settle } = rig({ confirm: () => false });
        app.quit();
        await settle();

        expect(app.events).toEqual([]);
    });

    test('that a window refuses leaves the machine running, and the next quit asks again and stops it', async () => {
        let asked = 0;

        const { app, settle } = rig({
            confirm: () => {
                asked++;

                return true;
            }
        });

        const last = app.windows[1]!;
        last.refuses = true;
        app.quit();
        await settle();

        expect(app.events).toEqual(['closed 1']);

        last.refuses = false;
        app.quit();
        await settle();

        expect(asked).toBe(2);
        expect(app.events).toEqual(['closed 1', 'closed 2', 'settled', 'stopped', 'ended']);
    });

    test('with no window left open still waits for the machine', async () => {
        const { app, settle } = rig();
        app.windows.forEach((window) => window.close());
        app.quit();
        await settle();

        expect(app.events.slice(2)).toEqual(['settled', 'stopped', 'ended']);
    });

    test('asked again while the machine stops neither ends the app early nor stops it twice', async () => {
        const stop = Promise.withResolvers<void>();
        let stops = 0;

        const { app, settle } = rig({
            steps: [
                () => {
                    stops++;

                    return stop.promise;
                }
            ]
        });

        app.quit();
        await settle();
        app.quit();
        await settle();

        expect(app.ended).toBe(false);

        stop.resolve();
        await settle();

        expect(stops).toBe(1);
        expect(app.ended).toBe(true);
    });

    test('ends although one step fails and another hangs', async () => {
        const error = spyOn(console, 'error').mockImplementation(() => undefined);

        try {
            const ran: string[] = [];

            const { app, timers, settle } = rig({
                steps: [
                    () => {
                        throw new Error('EACCES');
                    },
                    () => new Promise(() => undefined),
                    async () => void ran.push('last')
                ]
            });

            app.quit();
            await settle();

            expect(app.ended).toBe(false);
            expect(timers.waits()).toBe(true);

            timers.fire(true);
            await settle();

            expect(ran).toEqual(['last']);
            expect(app.ended).toBe(true);
            expect(timers.waits()).toBe(false);
        } finally {
            error.mockRestore();
        }
    });
});
