import type { CloseAnswer, DesktopBridge } from '@ruimte/desktop-bridge';
import { WindowClosing } from '../../desktop/src/window-closing';

const OWN = 1;
const OTHER = 2;

interface ClosingShell {
    bridge: Partial<DesktopBridge>;

    /* What the page of this window answered, in order. */
    answers: CloseAnswer[];
    questions: { files: string[]; answer: (closes: boolean) => void }[];

    /* How often this window went. */
    closed: number;

    /* A recording holds every close back once the page let it go. */
    recording: boolean;

    /* The close button of this window. */
    close(): void;

    /* Asks this window and then another one, whose page answers through `answerOther`. */
    quit(): Promise<boolean>;
    answerOther(answer: CloseAnswer): void;
    expire(): void;
}

/* The shell's own closing around one page, so a test meets the order in which the shell asks, closes and calls off. */
export function closingShell(): ClosingShell {
    let tell: () => void = () => undefined;
    let limit: () => void = () => undefined;

    const closing = new WindowClosing({
        tell: (windowId) => windowId === OWN && tell(),
        show: () => undefined,
        later: (run) => {
            limit = run;

            return () => undefined;
        }
    });

    closing.take(OTHER, 'ready');

    const shell: ClosingShell = {
        bridge: {
            askToLoseText: (files) => new Promise((answer) => void shell.questions.push({ files, answer })),
            onWindowClosing: (listener) => {
                tell = listener;

                return () => undefined;
            },
            answerWindowClosing: (answer) => {
                shell.answers.push(answer);
                closing.take(OWN, answer);
            },
            closeWindow: () => shell.close(),
            hasOtherWindows: async () => true,
            // The reply reaches the page before its window is asked, as in `createCloseIfOthers`.
            closeWindowIfOthers: async () => {
                queueMicrotask(() => queueMicrotask(shell.close));

                return true;
            }
        },
        answers: [],
        questions: [],
        closed: 0,
        recording: false,
        close: () => {
            if (!closing.mayClose(OWN, shell.close)) {
                return;
            }

            // Not every test has a page to unload.
            window.dispatchEvent?.(new Event('beforeunload', { cancelable: true }));

            if (shell.recording) {
                closing.calledOff(OWN);
            } else {
                shell.closed += 1;
            }
        },
        quit: () => closing.settle(() => [OWN, OTHER]),
        answerOther: (answer) => closing.take(OTHER, answer),
        expire: () => limit()
    };

    return shell;
}
