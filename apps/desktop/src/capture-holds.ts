import type { CaptureHold, CaptureHoldAnswer } from '@ruimte/desktop-bridge';
import type { DialogQuestion } from './dialog-question';
import { isDutch } from './is-dutch';

/* How long a quit waits for a window to save its recording. */
const CAPTURE_SAVE_MS = 30_000;

interface CaptureHoldsOptions {
    /* Asks the person; null keeps the app open. `recording` is false when the only thing left is a recording that could not be saved. */
    ask(recording: boolean): Promise<CaptureHoldAnswer | null>;

    tell(windowId: number, answer: CaptureHoldAnswer): void;

    /* Runs once after `ms`; answers how to call it off. */
    later(run: () => void, ms: number): () => void;
}

/*
 * The windows that hold a recording. A window with one refuses to close, and Electron reaches that only
 * after a quit stopped the machine and closed other windows, so a quit settles them here first.
 */
export class CaptureHolds {
    private readonly holds = new Map<number, CaptureHold>();
    private readonly options: CaptureHoldsOptions;
    private changed: (() => void) | null = null;
    private settling: Promise<boolean> | null = null;
    /* The windows whose save failed since the person answered. */
    private readonly failed = new Set<number>();

    constructor(options: CaptureHoldsOptions) {
        this.options = options;
    }

    /* Null once the window holds nothing, or went. */
    set(windowId: number, hold: CaptureHold | null): void {
        if (hold === null) {
            this.holds.delete(windowId);
        } else {
            this.holds.set(windowId, hold);
        }

        if (hold === 'unsaved') {
            this.failed.add(windowId);
        }

        this.changed?.();
    }

    /* Whether the app may quit: nothing is held, or the person chose what happens to it and it happened. */
    settle(): Promise<boolean> {
        this.settling ??= this.run().finally(() => {
            this.settling = null;
        });

        return this.settling;
    }

    private async run(): Promise<boolean> {
        if (this.holds.size === 0) {
            return true;
        }

        const answer = await this.options.ask(this.isRecording());

        if (answer === null) {
            return false;
        }

        this.failed.clear();
        const released = this.released(answer);

        for (const windowId of [...this.holds.keys()]) {
            this.options.tell(windowId, answer);
        }

        return released;
    }

    private isRecording(): boolean {
        return [...this.holds.values()].includes('recording');
    }

    /*
     * A save that fails keeps the app open, and its window offers to try again. A window that does not
     * answer a discard hangs, and has nothing left the person wants.
     */
    private released(answer: CaptureHoldAnswer): Promise<boolean> {
        return new Promise((resolve) => {
            const finish = (free: boolean): void => {
                this.changed = null;
                cancel();
                resolve(free);
            };

            const check = (): void => {
                if (this.holds.size === 0) {
                    finish(true);
                } else if (answer === 'save' && [...this.holds.keys()].every((windowId) => this.failed.has(windowId))) {
                    finish(false);
                }
            };

            const cancel = this.options.later(() => {
                if (answer === 'discard') {
                    // Let go, or the next step of the same quit asks about it again.
                    this.holds.clear();
                }

                finish(answer === 'discard');
            }, CAPTURE_SAVE_MS);
            this.changed = check;
            check();
        });
    }
}

interface CaptureQuestion extends Omit<DialogQuestion, 'detail'> {
    /* What each button answers, in their order. */
    answers: readonly (CaptureHoldAnswer | null)[];
}

export function captureQuestion(recording: boolean, language: string | undefined): CaptureQuestion {
    const dutch = isDutch(language);
    const discard = dutch ? 'Weggooien en afsluiten' : 'Discard and quit';
    const cancel = dutch ? 'Annuleren' : 'Cancel';

    if (!recording) {
        return {
            type: 'question',
            buttons: [cancel, discard],
            defaultId: 0,
            cancelId: 0,
            message: dutch ? 'Een opname is nog niet opgeslagen.' : 'A recording is not saved yet.',
            answers: [null, 'discard']
        };
    }

    return {
        type: 'question',
        buttons: [dutch ? 'Opslaan en afsluiten' : 'Save and quit', discard, cancel],
        defaultId: 0,
        cancelId: 2,
        message: dutch ? 'Er loopt nog een opname.' : 'A recording is still running.',
        answers: ['save', 'discard', null]
    };
}
