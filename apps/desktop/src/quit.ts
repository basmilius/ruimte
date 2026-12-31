import type { App, BrowserWindow, RelaunchOptions } from 'electron';
import type { Machine } from './main/service';

/* How long the app waits for its last crash reports to go out. */
const REPORTS_WAIT_MS = 2000;

/*
 * How long the app waits for the machine with its windows gone, so a minute with the reports. It bounds what the app waits for, not the
 * commands to the service manager: those are synchronous, so no timer fires while one runs, and they still
 * run after this. Each has a limit of 15 seconds of its own. A stop takes at most two on launchd, three on
 * systemd and five on Windows, so 90, 105 and 135 seconds in all, and more if a restart of the service was
 * under way. A command that ignores the signal at its limit is not bounded.
 */
const MACHINE_WAIT_MS = 60_000 - REPORTS_WAIT_MS;

interface QuitOptions {
    app: Pick<App, 'on' | 'quit' | 'exit' | 'relaunch'>;
    machine: Pick<Machine, 'settleBeforeQuit' | 'stopsOnQuit' | 'stopOnQuit'> & { controller: Pick<Machine['controller'], 'quit'> };

    /* Asks the person whether the quit may end what it ends; true when nothing needs asking. */
    ask(): Promise<boolean>;

    /* False when a recording keeps the app open, or a person who stays for edits that could not be saved. */
    settleWindows(): Promise<boolean>;

    /* Whether the person switched to no machine here. That is on disk already, so the machine a refused quit left running still ends with the next. */
    switchedOff(): boolean;

    /* Settles once the crash reports that wait are sent or `ms` passed, and at once where the app sends none. */
    sendReports(ms: number): Promise<void>;

    /* The app stays open after all. */
    calledOff(): void;

    /* Runs once after `ms`; answers how to call it off. */
    later(run: () => void, ms: number): () => void;
}

/*
 * A quit asks, closes the windows and only then ends the machine, so a page can still save to it and a
 * window that refuses to close leaves it running.
 */
export function createQuit(options: QuitOptions) {
    const { app, machine } = options;
    /* Set when a quit needs no question: it was answered, an install asked before it closed the windows, or nobody is there to ask. */
    let allowed = false;
    /* While `confirm` waits. No window closes for the quit yet, so one that is held back was closed by a person. */
    let confirming = false;
    /* Set by a restart, which starts the app again only once its quit went through. */
    let relaunch: RelaunchOptions | null = null;
    /* From the moment the last window closed; nothing calls the quit off any more. */
    let ending = false;

    const callOff = (): void => {
        allowed = false;
        relaunch = null;
        machine.stopOnQuit(options.switchedOff());
        options.calledOff();
    };

    /* Starts each step, also past the limit they share, since a stop does its work before it first waits. */
    const runWithin = async (ms: number, what: string, steps: readonly (() => Promise<void>)[]): Promise<void> => {
        let cancel: () => void = () => undefined;

        const limit = new Promise<void>((resolve) => {
            cancel = options.later(() => {
                console.error(`The app ends without waiting any longer for ${what}`);
                resolve();
            }, ms);
        });

        for (const step of steps) {
            const done = new Promise<void>((resolve) => resolve(step())).catch((e: unknown) => console.error(`The quit failed on ${what}`, e));
            await Promise.race([done, limit]);
        }

        cancel();
    };

    const end = async (): Promise<void> => {
        await runWithin(MACHINE_WAIT_MS, 'the machine', [() => machine.settleBeforeQuit(), () => machine.controller.quit(machine.stopsOnQuit())]);
        // Sentry flushes in a `will-quit` nobody held back, and there is none here. Last, so a report about the stop goes along.
        await runWithin(REPORTS_WAIT_MS, 'the crash reports', [() => options.sendReports(REPORTS_WAIT_MS)]);

        // A task of its own: Electron may still be inside the event that held the quit back.
        options.later(() => {
            if (relaunch !== null) {
                app.relaunch(relaunch);
            }

            // Not `quit`, which asks again and can be refused.
            app.exit(0);
        }, 0);
    };

    return {
        /* Whether the next quit goes ahead without a question. */
        allow(next: boolean): void {
            allowed = next;
        },

        /* Quits without a question, and starts the app again after it when given how. */
        now(again: RelaunchOptions | null = null): void {
            allowed = true;
            relaunch = again ?? relaunch;
            app.quit();
        },

        /* What the windows ask before a quit closes them. `update` is a quit an install started, after it closed them. */
        async confirm({ update }: { update: boolean }): Promise<boolean> {
            let goes = false;
            confirming = true;

            try {
                goes = update || ((allowed || (await options.ask().catch(() => true))) && (await options.settleWindows()));
            } finally {
                confirming = false;
            }

            if (goes) {
                allowed = true;
            } else {
                callOff();
            }

            return goes;
        },

        /*
         * A page that refuses to unload or a close that is held back stops the whole quit; either stops none when no quit closes
         * the windows. Call it after the listener that holds a close back.
         */
        watch(window: Pick<BrowserWindow, 'on' | 'webContents'>): void {
            window.webContents.on('will-prevent-unload', () => {
                if (allowed && !ending) {
                    callOff();
                }
            });
            window.on('close', (event) => {
                if (event.defaultPrevented && allowed && !confirming && !ending) {
                    callOff();
                }
            });
        },

        /*
         * Wraps what builds the app's windows. While the machine ends, the Dock, a second launch and the menu
         * still ask for one, and their callers need a window back. They get `blank`, hidden and without a
         * page, which goes before anything else runs.
         */
        windows<Args extends unknown[]>(create: (...args: Args) => BrowserWindow, blank: () => BrowserWindow): (...args: Args) => BrowserWindow {
            return (...args) => {
                if (!ending) {
                    return create(...args);
                }

                const window = blank();
                queueMicrotask(() => window.destroy());

                return window;
            };
        },

        /* Electron waits for no promise in `will-quit`, so that is held back and the app ends itself when the machine did. */
        attach(): void {
            app.on('will-quit', (event) => {
                event.preventDefault();

                if (!ending) {
                    ending = true;
                    void end();
                }
            });
        }
    };
}
