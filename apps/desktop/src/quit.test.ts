import { afterEach, beforeEach, describe, expect, type Mock, spyOn, test } from 'bun:test';
import { EventEmitter } from 'node:events';
import { createWindows } from '@adecore/shell';
import type { App, BrowserWindow } from 'electron';
import { createQuit } from './quit';

function quitEvent() {
    return {
        defaultPrevented: false,
        preventDefault() {
            this.defaultPrevented = true;
        }
    };
}

/* The clock of the shell and the quit, run by hand. */
class Timers {
    private pending: { run: () => void; ms: number }[] = [];

    readonly later = (run: () => void, ms: number): (() => void) => {
        const timer = { run, ms };
        this.pending.push(timer);

        return () => {
            this.pending = this.pending.filter((other) => other !== timer);
        };
    };

    /* Fires what is due at once, and with `limit` also what waits on a machine that hangs. */
    fire(limit = false): boolean {
        const due = this.pending.filter(({ ms }) => limit || ms === 0);
        this.pending = this.pending.filter((timer) => !due.includes(timer));
        due.forEach(({ run }) => run());

        return due.length > 0;
    }

    /* What the quit waits for at most right now. */
    limit(): number | undefined {
        return this.pending.find(({ ms }) => ms > 0)?.ms;
    }
}

class FakeWindow extends EventEmitter {
    readonly webContents = Object.assign(new EventEmitter(), { id: 0 });
    readonly id: number;
    refuses = false;
    /* Its page is asked first, as `WindowClosing.mayClose` does. */
    held = false;
    private readonly app: FakeApp;
    private destroyed = false;

    constructor(id: number, app: FakeApp) {
        super();
        this.id = id;
        this.app = app;
        app.windows.push(this);
        this.on('close', (event: ReturnType<typeof quitEvent>) => this.held && event.preventDefault());
    }

    getNormalBounds() {
        return { x: 0, y: 0, width: 1, height: 1 };
    }

    isDestroyed(): boolean {
        return this.destroyed;
    }

    close(): void {
        const event = quitEvent();
        this.emit('close', event);

        if (event.defaultPrevented) {
            this.app.quitting = false;

            return;
        }

        if (this.refuses) {
            this.webContents.emit('will-prevent-unload', quitEvent());
            this.app.quitting = false;

            return;
        }

        this.app.events.push(`closed ${this.id}`);
        this.destroy();
    }

    destroy(): void {
        this.destroyed = true;
        this.app.windows = this.app.windows.filter((window) => window !== this);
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

        this.exit();
    }

    exit(): void {
        this.windows.forEach((window) => window.destroy());
        this.ended = true;
        this.events.push('ended');
    }

    relaunch(): void {
        this.events.push('relaunch');
    }
}

interface RigOptions {
    ask?: () => boolean;
    settleWindows?: () => Promise<boolean>;
    keepRunning?: boolean;
    switchedOff?: boolean;
    settle?: () => Promise<void>;
    stop?: () => Promise<void>;
    sendReports?: (ms: number) => Promise<void>;
}

/* The window code of `@adecore/shell` and the quit, wired as `entry.ts` does, with two windows open. */
function rig(options: RigOptions = {}) {
    const app = new FakeApp();
    const timers = new Timers();
    let created = 0;
    let stopAsked = false;

    const quit = createQuit({
        app: app as unknown as App,
        machine: {
            settleBeforeQuit: options.settle ?? (() => Promise.resolve()),
            stopsOnQuit: () => stopAsked,
            stopOnQuit: (stop) => {
                stopAsked = stop;
            },
            controller: {
                quit: (stopMachine) => {
                    app.events.push(options.keepRunning && !stopMachine ? 'kept' : 'stopped');

                    return options.stop?.() ?? Promise.resolve();
                }
            }
        },
        sendReports: options.sendReports ?? (() => Promise.resolve()),
        ask: async () => options.ask?.() ?? true,
        settleWindows: options.settleWindows ?? (() => Promise.resolve(true)),
        switchedOff: () => options.switchedOff === true,
        calledOff: () => void app.events.push('called off'),
        later: timers.later
    });

    const open = (): BrowserWindow => {
        const window = new FakeWindow(++created, app);
        quit.watch(window as never);

        return window as never;
    };

    const windows = createWindows({
        state: { has: () => false, bounds: () => ({ width: 1, height: 1 }), track: () => undefined, flush: () => undefined } as never,
        session: { read: () => JSON.stringify({ version: 1, windows: [null, null] }), write: () => undefined },
        create: quit.windows(open, () => new FakeWindow(0, app) as never),
        platform: 'darwin',
        setTimeout: timers.later
    });

    windows.attach(app as unknown as App, { confirmQuit: (request) => quit.confirm(request) });
    quit.attach();
    windows.restore();

    /* Until nothing moves anymore but a machine that hangs. */
    const settle = async (): Promise<void> => {
        do {
            for (let i = 0; i < 20; i++) {
                await Promise.resolve();
            }
        } while (timers.fire());
    };

    return {
        app,
        quit,
        windows,
        timers,
        settle,
        stopMachine: () => {
            stopAsked = true;
        }
    };
}

describe('a quit', () => {
    test('stops the machine after the last window closed, and then ends the app', async () => {
        const { app, settle } = rig();
        app.quit();
        await settle();

        expect(app.events).toEqual(['closed 1', 'closed 2', 'stopped', 'ended']);
    });

    test('that is turned down closes and stops nothing', async () => {
        const { app, settle } = rig({ ask: () => false });
        app.quit();
        await settle();

        expect(app.events).toEqual(['called off']);
    });

    test('that a person calls off in a window closes no window and leaves the machine running, and the next one goes', async () => {
        let stays = true;
        const { app, settle } = rig({ settleWindows: async () => !stays });
        app.quit();
        await settle();
        expect(app.events).toEqual(['called off']);
        expect(app.windows).toHaveLength(2);

        stays = false;
        app.quit();
        await settle();
        expect(app.events).toEqual(['called off', 'closed 1', 'closed 2', 'stopped', 'ended']);
    });

    test('with no window left open still waits for the machine', async () => {
        const stop = Promise.withResolvers<void>();
        const { app, settle } = rig({ stop: () => stop.promise });
        app.windows.forEach((window) => window.close());
        app.quit();
        await settle();

        expect(app.ended).toBe(false);

        stop.resolve();
        await settle();

        expect(app.ended).toBe(true);
    });

    test('asked again while the machine stops neither ends the app early nor stops it twice', async () => {
        const stop = Promise.withResolvers<void>();
        const { app, settle } = rig({ stop: () => stop.promise });
        app.quit();
        await settle();
        app.quit();
        await settle();

        expect(app.ended).toBe(false);

        stop.resolve();
        await settle();

        expect(app.events).toEqual(['closed 1', 'closed 2', 'stopped', 'ended']);
    });
});

describe('a window that refuses to close', () => {
    test('leaves the machine running, and the next quit asks again and stops it', async () => {
        let asked = 0;

        const { app, settle } = rig({
            ask: () => {
                asked++;

                return true;
            }
        });

        const last = app.windows[1]!;
        last.refuses = true;
        app.quit();
        await settle();

        expect(app.events).toEqual(['closed 1', 'called off']);

        last.refuses = false;
        app.quit();
        await settle();

        expect(asked).toBe(2);
        expect(app.events).toEqual(['closed 1', 'called off', 'closed 2', 'stopped', 'ended']);
    });

    test('makes the app forget the restart and "Stop the machine", so a later quit does what the switch says', async () => {
        const { app, quit, settle, stopMachine } = rig({ keepRunning: true });
        const last = app.windows[1]!;
        last.refuses = true;
        stopMachine();
        quit.now({ args: ['--safe-mode'] });
        await settle();

        last.refuses = false;
        app.quit();
        await settle();

        expect(app.events).toEqual(['closed 1', 'called off', 'closed 2', 'kept', 'ended']);
    });

    test('does not save the machine of a person who switched to none', async () => {
        const { app, quit, settle, stopMachine } = rig({ keepRunning: true, switchedOff: true });
        const last = app.windows[1]!;
        last.refuses = true;
        stopMachine();
        quit.now({});
        await settle();

        last.refuses = false;
        app.quit();
        await settle();

        expect(app.events.slice(-3)).toEqual(['closed 2', 'stopped', 'ended']);
    });
});

describe('a close that is held back', () => {
    test('calls the quit off that it stopped, so the next quit asks again', async () => {
        let asked = 0;

        const { app, settle } = rig({
            ask: () => {
                asked++;

                return true;
            }
        });

        const last = app.windows[1]!;
        last.held = true;
        app.quit();
        await settle();

        expect(app.events).toEqual(['closed 1', 'called off']);

        last.held = false;
        app.quit();
        await settle();

        expect(asked).toBe(2);
        expect(app.ended).toBe(true);
    });

    test('while a restart still asks the windows leaves that restart alone', async () => {
        const settled = Promise.withResolvers<boolean>();
        const { app, quit, settle } = rig({ settleWindows: () => settled.promise });
        const last = app.windows[1]!;
        quit.now({});
        await settle();
        last.held = true;
        last.close();
        last.held = false;

        settled.resolve(true);
        await settle();

        expect(app.events).toEqual(['closed 1', 'closed 2', 'stopped', 'relaunch', 'ended']);
    });
});

test('a restart that goes through starts the app again after the machine stopped', async () => {
    const { app, quit, settle } = rig();
    quit.now({});
    await settle();

    expect(app.events).toEqual(['closed 1', 'closed 2', 'stopped', 'relaunch', 'ended']);
});

describe('a crash report that is still on its way', () => {
    test('is waited for after the machine stopped, before the app ends', async () => {
        const sent = Promise.withResolvers<void>();

        const { app, settle } = rig({
            sendReports: (ms) => {
                app.events.push(`sending for ${ms}`);

                return sent.promise;
            }
        });

        app.quit();
        await settle();

        expect(app.events).toEqual(['closed 1', 'closed 2', 'stopped', 'sending for 2000']);

        sent.resolve();
        await settle();

        expect(app.ended).toBe(true);
    });

    test('that does not get out holds the app for two seconds, within the minute of the whole quit', async () => {
        const hang = (): Promise<void> => new Promise(() => undefined);
        const error = spyOn(console, 'error').mockImplementation(() => undefined);

        try {
            const { app, timers, settle } = rig({ stop: hang, sendReports: hang });
            app.quit();
            await settle();
            const machine = timers.limit();
            timers.fire(true);
            await settle();
            const reports = timers.limit();

            expect(app.ended).toBe(false);
            expect(reports).toBe(2000);
            expect((machine ?? 0) + (reports ?? 0)).toBe(60_000);

            timers.fire(true);
            await settle();

            expect(app.ended).toBe(true);
        } finally {
            error.mockRestore();
        }
    });
});

describe('while the machine stops', () => {
    // The menu opens its new window, and the one it shows the settings in, with `windows.open(null)`.
    const ways: [string, (shell: ReturnType<typeof rig>) => void][] = [
        ['the Dock', ({ app }) => app.emit('activate', {}, false)],
        ['a second launch', ({ app }) => app.emit('second-instance')],
        ['the menu', ({ windows }) => windows.open(null)]
    ];

    for (const [name, ask] of ways) {
        test(`${name} opens no window, and the app still ends`, async () => {
            const stop = Promise.withResolvers<void>();
            const shell = rig({ stop: () => stop.promise });
            const { app, settle } = shell;
            app.quit();
            await settle();

            for (let i = 0; i < 2; i++) {
                ask(shell);
                await Promise.resolve();

                expect(app.windows).toEqual([]);
            }

            stop.resolve();
            await settle();

            expect(app.events).toEqual(['closed 1', 'closed 2', 'stopped', 'ended']);
        });
    }
});

describe('a machine that does not stop', () => {
    let error: Mock<typeof console.error>;

    beforeEach(() => {
        error = spyOn(console, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => error.mockRestore());

    test('is waited for once, however many of its steps hang', async () => {
        const hang = (): Promise<void> => new Promise(() => undefined);
        const { app, timers, settle } = rig({ settle: hang, stop: hang });
        app.quit();
        await settle();

        expect(app.events).toEqual(['closed 1', 'closed 2']);

        timers.fire(true);
        await settle();

        expect(app.events).toEqual(['closed 1', 'closed 2', 'stopped', 'ended']);
    });

    test('is still told to stop when saving first failed, and the app ends', async () => {
        const { app, settle } = rig({
            settle: () => {
                throw new Error('EACCES');
            },
            stop: () => Promise.reject(new Error('EACCES'))
        });

        app.quit();
        await settle();

        expect(app.events).toEqual(['closed 1', 'closed 2', 'stopped', 'ended']);
    });
});
