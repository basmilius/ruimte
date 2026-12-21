import i18next from 'i18next';
import { aimIsPage } from '@/capture/aims';
import { canCapture, canScreenshot } from '@/capture/availability';
import { useCapturePicker } from '@/capture/picker-state';
import { captureServices, type CaptureOutput } from '@/capture/ports';
import { captureErrorText, problemText } from '@/capture/problems';
import type { CaptureAim, CaptureKind, CaptureRecorder, FinishedCapture, RecordingSettings, RecordingState, SavedCapture } from '@/capture/types';
import { desktop } from '@/desktop/bridge';
import { useSettings } from '@/state/settings';
import { useToasts } from '@/state/toasts';

/*
 * What a confirmed pick does: a screenshot or the start of a recording, then what a person reads about how
 * it went. The picker closes first, so it is never in the screenshot.
 */

export function recordingSettings(): RecordingSettings {
    const settings = useSettings.getState();

    return { fps: settings.captureFps, pointer: settings.capturePointer, scale: settings.captureScale, copyAfter: settings.captureCopyAfter };
}

/* The recording last said, so a save the recorder reports and the result of its stop say one file once. */
let saidPath: string | null = null;

/* Two frames, so the window was drawn without the picker before it is captured. */
function drawnWithoutPicker(): Promise<void> {
    return new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });
}

export function isRecording(): boolean {
    const state = captureServices()?.recorder.current() ?? null;

    return state !== null && (state.phase === 'starting' || state.phase === 'recording');
}

export async function confirmCapture(kind: CaptureKind, aim: CaptureAim): Promise<void> {
    useCapturePicker.getState().close();
    const services = captureServices();

    if (services === null || !canCapture(kind)) {
        return;
    }

    useSettings.getState().update({ captureLastKind: kind });
    await drawnWithoutPicker();

    if (kind === 'screenshot') {
        await takeScreenshot(aim);
    } else {
        await startRecording(aim);
    }
}

async function takeScreenshot(aim: CaptureAim): Promise<void> {
    const services = captureServices();

    if (services === null || !canScreenshot(aim, aimIsPage(aim))) {
        return;
    }

    const label = services.sources.labelOf(aim);

    try {
        const png = await services.sources.screenshotOf(aim);
        const saved = await services.output.saveScreenshot(png, label, useSettings.getState().captureCopyAfter);
        showSaved('screenshot', saved, services.output);
    } catch (error) {
        useToasts.getState().show({ kind: 'error', title: i18next.t('shell:capture.notice.screenshotFailed'), description: captureErrorText(error) });
    }
}

async function startRecording(aim: CaptureAim): Promise<void> {
    const services = captureServices();

    if (services === null) {
        return;
    }

    const { recorder, sources } = services;
    saidPath = null;

    try {
        await recorder.start(aim, sources.labelOf(aim), sources.openerFor(aim), recordingSettings());
    } catch (error) {
        useToasts.getState().show({ kind: 'error', title: i18next.t('shell:capture.notice.recordFailed'), description: captureErrorText(error) });
    }
}

/* While our own stop or retry runs, a save the recorder reports is that one, already said by its result. */
let ownSave = 0;

export function settling(): boolean {
    return ownSave > 0;
}

export async function stopCapture(): Promise<void> {
    const services = captureServices();

    if (services === null || services.recorder.current() === null) {
        return;
    }

    await settle(services.recorder, services.output, () => services.recorder.stop());
}

/* Ends a running recording, or tries the save of one that failed again. */
export async function saveCapture(): Promise<void> {
    const services = captureServices();

    if (services?.recorder.current()?.phase === 'unsaved') {
        await settle(services.recorder, services.output, () => services.recorder.retrySave());
    } else {
        await stopCapture();
    }
}

async function settle(recorder: CaptureRecorder, output: CaptureOutput, save: () => Promise<SavedCapture | null>): Promise<void> {
    ownSave += 1;

    try {
        const saved = await save();

        if (saved !== null) {
            showSaved('video', saved, output);

            return;
        }

        showUnsaved(recorder, output);
    } catch (error) {
        if (recorder.current()?.phase === 'unsaved') {
            showUnsaved(recorder, output);
        } else {
            useToasts.getState().show({ kind: 'error', title: i18next.t('shell:capture.notice.saveFailed'), description: captureErrorText(error) });
        }
    } finally {
        ownSave -= 1;
    }
}

/*
 * Every recording that is done, as the recorder reports it: where it went, said once with why it ended
 * when it ended on its own, or why it was lost. The result of a stop names the same file and is not said again.
 */
export function finished(done: FinishedCapture): void {
    const services = captureServices();

    if (services === null) {
        return;
    }

    if (done.saved !== null) {
        showSaved('video', done.saved, services.output, done.problem);

        return;
    }

    if (done.problem !== null) {
        useToasts.getState().show({ kind: 'error', title: i18next.t('shell:capture.notice.lost'), description: problemText(done.problem) });
    }
}

/* The notices about the recording a window holds, each shown once and only as long as they are true, so neither acts on a later recording. */
let closeHeldId: string | null = null;
let closeHeldPhase: RecordingState['phase'] | null = null;
let unsavedId: string | null = null;

function isShown(id: string | null): boolean {
    return id !== null && useToasts.getState().toasts.some((toast) => toast.id === id);
}

export function dropStaleNotices(phase: RecordingState['phase'] | null): void {
    // Its actions are those of a running recording, so one that turns unsaved gets the notice of its own.
    if (closeHeldId !== null && (phase === null || phase === 'unsaved') && phase !== closeHeldPhase) {
        useToasts.getState().dismiss(closeHeldId);
        closeHeldId = null;
    }

    if (unsavedId !== null && phase !== 'unsaved') {
        useToasts.getState().dismiss(unsavedId);
        unsavedId = null;
    }
}

/*
 * A close or quit the recording held back. Electron drops a held close without a word, so this says why
 * and offers the ways out.
 */
export function showCloseHeld(recorder: CaptureRecorder, output: CaptureOutput, closeWindow: () => void): void {
    const toasts = useToasts.getState();

    if (isShown(closeHeldId)) {
        return;
    }

    closeHeldPhase = recorder.current()?.phase ?? null;
    const unsaved = closeHeldPhase === 'unsaved';

    const done = (): void => {
        if (closeHeldId !== null) {
            useToasts.getState().dismiss(closeHeldId);
            closeHeldId = null;
        }
    };

    closeHeldId = toasts.show({
        kind: 'error',
        persist: true,
        title: i18next.t(unsaved ? 'shell:capture.notice.closeHeldUnsaved' : 'shell:capture.notice.closeHeld'),
        description: i18next.t('shell:capture.notice.closeHeldHint'),
        actions: [
            ...(unsaved
                ? [
                      {
                          label: i18next.t('common:action.retry'),
                          run: () => {
                              done();
                              void settle(recorder, output, () => recorder.retrySave());
                          }
                      }
                  ]
                : [
                      {
                          label: i18next.t('shell:capture.notice.stopAndClose'),
                          run: () => {
                              done();

                              void stopCapture().then(() => {
                                  if (recorder.current() === null) {
                                      closeWindow();
                                  }
                              });
                          }
                      }
                  ]),
            {
                label: i18next.t('shell:capture.notice.discardAndClose'),
                run: () => {
                    done();
                    recorder.discard();
                    closeWindow();
                }
            }
        ]
    });
}

export function showUnsaved(recorder: CaptureRecorder, output: CaptureOutput): void {
    if (recorder.current()?.phase !== 'unsaved' || isShown(unsavedId)) {
        return;
    }

    unsavedId = useToasts.getState().show({
        kind: 'error',
        persist: true,
        title: i18next.t('shell:capture.notice.unsaved'),
        description: i18next.t('shell:capture.notice.unsavedHint'),
        actions: [
            {
                label: i18next.t('common:action.retry'),
                run: () => void settle(recorder, output, () => recorder.retrySave())
            },
            {
                label: i18next.t('shell:capture.notice.discard'),
                run: () => recorder.discard()
            }
        ]
    });
}

async function showInFolder(reveal: (path: string) => Promise<boolean>, path: string): Promise<void> {
    try {
        if (!(await reveal(path))) {
            throw new Error('capture-file-gone');
        }
    } catch (error) {
        useToasts.getState().show({ kind: 'error', title: i18next.t('shell:capture.notice.showFailed'), description: captureErrorText(error) });
    }
}

async function saveCopy(saveAs: (saved: SavedCapture) => Promise<void>, saved: SavedCapture): Promise<void> {
    try {
        await saveAs(saved);
    } catch (error) {
        useToasts.getState().show({ kind: 'error', title: i18next.t('shell:capture.notice.saveAsFailed'), description: captureErrorText(error) });
    }
}

function showSaved(kind: CaptureKind, saved: SavedCapture, output: CaptureOutput, problem: string | null = null): void {
    if (kind === 'video') {
        if (saved.path === saidPath) {
            return;
        }

        saidPath = saved.path;
    }

    const bridge = desktop();
    const words = kind === 'screenshot' ? 'screenshot' : 'recording';
    const reveal = bridge?.captureFiles?.reveal;
    const saveAs = output.saveAs;

    const actions = [
        ...(reveal === undefined || saved.saveFailed === true
            ? []
            : [
                  {
                      label: i18next.t(bridge?.platform === 'darwin' ? 'shell:capture.notice.showInFinder' : 'shell:capture.notice.showInFolder'),
                      run: () => void showInFolder(reveal, saved.path)
                  }
              ]),
        ...(saveAs === undefined ? [] : [{ label: i18next.t('shell:capture.notice.saveAs'), run: () => void saveCopy(saveAs, saved) }])
    ];

    if (saved.saveFailed === true) {
        useToasts.getState().show({
            kind: 'error',
            title: i18next.t('shell:capture.notice.onlyCopied'),
            description: i18next.t('shell:capture.notice.onlyCopiedHint'),
            actions
        });

        return;
    }

    useToasts.getState().show({
        kind: 'success',
        // Copied only once the shell said the file is on the clipboard.
        title: i18next.t(saved.copied ? `shell:capture.notice.${words}Copied` : `shell:capture.notice.${words}Saved`),
        description: problem === null ? fileNameOf(saved.path) : i18next.t('shell:capture.notice.endedBecause', { reason: problemText(problem) }),
        actions
    });
}

function fileNameOf(path: string): string {
    return path.split(/[/\\]/).at(-1) ?? path;
}
