import type { App } from 'electron';

/* Far above what a stop takes, so it only ends one that hangs. */
const STEP_LIMIT_MS = 60_000;

interface QuitStepsOptions {
    /* Run in order, once every window closed. One that fails or hangs never keeps the next one from running. */
    steps: readonly (() => Promise<void>)[];

    /* Runs once after `ms`; answers how to call it off. */
    later(run: () => void, ms: number): () => void;
}

/*
 * What a quit ends beside its windows. Electron does not wait for a promise in `will-quit`, so the first
 * one is held back and the app quits again when the steps are done. It has no window left to refuse that.
 */
export function installQuitSteps(app: Pick<App, 'on' | 'quit'>, options: QuitStepsOptions): void {
    let progress: 'waiting' | 'running' | 'done' = 'waiting';

    const runStep = (step: () => Promise<void>): Promise<void> =>
        new Promise((resolve) => {
            const cancel = options.later(() => {
                console.error('A step of the quit took too long and was left behind');
                resolve();
            }, STEP_LIMIT_MS);

            void new Promise<void>((settle) => settle(step()))
                .catch((e: unknown) => console.error('A step of the quit failed', e))
                .then(() => {
                    cancel();
                    resolve();
                });
        });

    const run = async (): Promise<void> => {
        for (const step of options.steps) {
            await runStep(step);
        }

        progress = 'done';
        // Electron ignores a quit asked from inside the event that held the first one back, so this one gets a task of its own.
        options.later(() => app.quit(), 0);
    };

    app.on('will-quit', (event) => {
        if (progress === 'done') {
            return;
        }

        event.preventDefault();

        if (progress === 'waiting') {
            progress = 'running';
            void run();
        }
    });
}
