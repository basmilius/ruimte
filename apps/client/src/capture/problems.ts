import { messageOf } from '@adecore/ui';
import i18next from 'i18next';
import type { CaptureProblem } from '@/capture/types';

/*
 * What a person reads about a capture that failed or ended on its own. The recorder, the sources and the
 * shell fail with short codes; these are the sentences for them.
 */

const PROBLEMS: Record<CaptureProblem, string> = {
    busy: 'shell:capture.problem.busy',
    'no-video': 'shell:capture.problem.noVideo',
    'no-frames': 'shell:capture.problem.noFrames',
    unsupported: 'shell:capture.problem.unsupported',
    'encoder-failed': 'shell:capture.problem.encoderFailed',
    'time-limit': 'shell:capture.problem.timeLimit',
    'memory-limit': 'shell:capture.problem.memoryLimit',
    'source-ended': 'shell:capture.problem.sourceEnded',
    'source-gone': 'shell:capture.problem.sourceGone',
    'source-hidden': 'shell:capture.problem.sourceHidden',
    'save-failed': 'shell:capture.problem.saveFailed'
};

/* The codes the sources, the output and the shell throw with, by what a person can do about them. */
const ERRORS: Record<string, string> = {
    'page-gone': 'shell:capture.problem.notOnScreen',
    'page-hidden': 'shell:capture.problem.notOnScreen',
    'page-not-drawn': 'shell:capture.problem.notOnScreen',
    'capture-target-hidden': 'shell:capture.problem.notOnScreen',
    'capture-refused': 'shell:capture.problem.refused',
    'capture-unsupported': 'shell:capture.problem.unsupported',
    'capture-cut-unsupported': 'shell:capture.problem.unsupported',
    'screenshot-unsupported': 'shell:capture.problem.unsupported',
    'capture-no-track': 'shell:capture.problem.noVideo',
    'screenshot-failed': 'shell:capture.problem.notDrawn',
    'screenshot-not-kept': 'shell:capture.problem.notKept',
    'capture-not-held': 'shell:capture.problem.notHeld',
    'capture-file-gone': 'shell:capture.problem.fileGone'
};

function isProblem(value: string): value is CaptureProblem {
    return Object.hasOwn(PROBLEMS, value);
}

export function problemText(problem: string): string {
    return isProblem(problem) ? i18next.t(PROBLEMS[problem]) : problem;
}

export function captureErrorText(error: unknown): string {
    // A `CaptureError` of the recorder carries its problem.
    if (error instanceof Error && 'problem' in error && typeof error.problem === 'string') {
        return problemText(error.problem);
    }

    const message = messageOf(error);

    // macOS draws no window that is hidden, minimized or on another space, and Chromium then fails the screenshot with this.
    if (message.includes('UnknownVizError')) {
        return i18next.t('shell:capture.problem.notDrawn');
    }

    // The shell's errors reach the page with a prefix of Electron's before the code.
    const known = Object.entries(ERRORS).find(([code]) => message === code || message.endsWith(` ${code}`));

    return known === undefined ? message : i18next.t(known[1]);
}
