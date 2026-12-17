import { messageOf } from '@adecore/ui';
import i18next from 'i18next';
import { aimIsPage } from '@/capture/aims';
import { canCapture, canPicture } from '@/capture/availability';
import { useCapturePicker } from '@/capture/picker-state';
import { captureServices, type CaptureOutput } from '@/capture/ports';
import type { CaptureAim, CaptureKind, CaptureRecorder, RecordingSettings, SavedCapture } from '@/capture/types';
import { desktop } from '@/desktop/bridge';
import { useSettings } from '@/state/settings';
import { useToasts } from '@/state/toasts';

/*
 * What a confirmed pick does: a picture or the start of a recording, then what a person reads about how
 * it went. The picker closes first, so it is never in the picture.
 */

export function recordingSettings(): RecordingSettings {
    const settings = useSettings.getState();
    return { fps: settings.captureFps, pointer: settings.capturePointer, scale: settings.captureScale, copyAfter: settings.captureCopyAfter };
}

/* Two frames, so the window was drawn without the picker before it is photographed or recorded. */
function picked(): Promise<void> {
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
    await picked();
    if (kind === 'photo') {
        await takePicture(aim);
    } else {
        await startRecording(aim);
    }
}

async function takePicture(aim: CaptureAim): Promise<void> {
    const services = captureServices();
    if (services === null || !canPicture(aim, aimIsPage(aim))) {
        return;
    }
    const label = services.sources.labelOf(aim);
    try {
        const png = await services.sources.pictureOf(aim);
        const saved = await services.output.savePicture(png, label, useSettings.getState().captureCopyAfter);
        showSaved('photo', saved, services.output);
    } catch (error) {
        useToasts.getState().show({ kind: 'error', title: i18next.t('shell:capture.notice.pictureFailed'), description: messageOf(error) });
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
        useToasts.getState().show({ kind: 'error', title: i18next.t('shell:capture.notice.recordFailed'), description: messageOf(error) });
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

async function settle(recorder: CaptureRecorder, output: CaptureOutput, save: () => Promise<SavedCapture | null>): Promise<void> {
    ownSave += 1;
    try {
        const saved = await save();
        if (saved !== null) {
            showSaved('video', saved, output);
            return;
        }
        if (recorder.current()?.phase === 'unsaved') {
            showUnsaved(recorder, output);
        }
    } catch (error) {
        if (recorder.current()?.phase === 'unsaved') {
            showUnsaved(recorder, output);
        } else {
            useToasts.getState().show({ kind: 'error', title: i18next.t('shell:capture.notice.saveFailed'), description: messageOf(error) });
        }
    } finally {
        ownSave -= 1;
    }
}

/* A recording that ended on its own: the recorder saved it and says why it stopped. */
export function savedOnItsOwn(saved: SavedCapture, problem: string | null): void {
    const services = captureServices();
    if (ownSave > 0 || services === null) {
        return;
    }
    showSaved('video', saved, services.output, problem);
}

/* The recording last said, so a save the recorder reports and the result of its stop never say one file twice, in whichever order they come. */
let saidPath: string | null = null;

export function showUnsaved(recorder: CaptureRecorder, output: CaptureOutput): void {
    const problem = recorder.current()?.problem ?? null;
    const toasts = useToasts.getState();
    const id = toasts.show({
        kind: 'error',
        persist: true,
        title: i18next.t('shell:capture.notice.unsaved'),
        description: problem ?? i18next.t('shell:capture.notice.unsavedHint'),
        actions: [
            {
                label: i18next.t('common:action.retry'),
                run: () => {
                    useToasts.getState().dismiss(id);
                    void settle(recorder, output, () => recorder.retrySave());
                }
            },
            {
                label: i18next.t('shell:capture.notice.discard'),
                run: () => {
                    useToasts.getState().dismiss(id);
                    recorder.discard();
                }
            }
        ]
    });
}

function showSaved(kind: CaptureKind, saved: SavedCapture, output: CaptureOutput, problem: string | null = null): void {
    if (kind === 'video') {
        if (saved.path === saidPath) {
            return;
        }
        saidPath = saved.path;
    }
    const bridge = desktop();
    const words = kind === 'photo' ? 'picture' : 'recording';
    const reveal = bridge?.captureFiles?.reveal;
    const saveAs = output.saveAs;
    const actions = [
        ...(reveal === undefined
            ? []
            : [
                  {
                      label: i18next.t(bridge?.platform === 'darwin' ? 'shell:capture.notice.showInFinder' : 'shell:capture.notice.showInFolder'),
                      run: () => void reveal(saved.path)
                  }
              ]),
        ...(saveAs === undefined ? [] : [{ label: i18next.t('shell:capture.notice.saveAs'), run: () => void saveAs(saved) }])
    ];
    useToasts.getState().show({
        kind: 'success',
        // Copied only once the shell said the file is on the clipboard.
        title: i18next.t(saved.copied ? `shell:capture.notice.${words}Copied` : `shell:capture.notice.${words}Saved`),
        description: problem === null ? fileNameOf(saved.path) : i18next.t('shell:capture.notice.endedBecause', { reason: problem }),
        actions
    });
}

function fileNameOf(path: string): string {
    return path.split(/[/\\]/).at(-1) ?? path;
}
