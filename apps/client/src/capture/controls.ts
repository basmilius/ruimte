import i18next from 'i18next';
import { useSyncExternalStore } from 'react';
import { dropStaleNotices, finished, settling, showCloseHeld, saveCapture, showUnsaved, stopCapture } from '@/capture/flow';
import { captureServices, subscribeCaptureServices, type CaptureServices } from '@/capture/ports';
import type { RecordingState } from '@/capture/types';
import { desktop } from '@/desktop/bridge';
import { closeWindow } from '@/desktop/close-window';

/*
 * The shell's floating controls follow the recording of this window, also on the start screen: shown from the first usable frame,
 * hidden once it ends. Their stop button stops it, and a recording that could not be written on its own
 * offers to try again.
 */
export function startCaptureControls(): () => void {
    let detach: (() => void) | null = null;

    const attach = (): void => {
        detach?.();
        detach = null;
        const services = captureServices();

        if (services !== null) {
            detach = followRecorder(services);
        }
    };

    attach();
    const unsubscribe = subscribeCaptureServices(attach);

    return () => {
        unsubscribe();
        detach?.();
    };
}

/* What the floating controls say beside the time. A warning takes the place of the name there, since anywhere in this window it could end up in the video. */
function controlsLabel(state: RecordingState): string {
    switch (state.warning) {
        case 'near-limit':
            return i18next.t('shell:capture.controls.nearLimit');
        case 'falling-behind':
            return i18next.t('shell:capture.controls.fallingBehind');
        default:
            return state.label;
    }
}

function followRecorder(services: CaptureServices): () => void {
    const bridge = desktop();
    const { recorder, output } = services;
    let shown: string | null = null;
    let phase: RecordingState['phase'] | null = null;

    const follow = (): void => {
        const state = recorder.current();
        const controls = state?.phase === 'recording' && state.startedAt !== null ? { startedAt: state.startedAt, label: controlsLabel(state) } : null;
        const next = controls === null ? null : `${controls.startedAt}\n${controls.label}`;

        if (next !== shown) {
            shown = next;
            bridge?.showCaptureControls?.(controls);
        }

        const was = phase;
        phase = state?.phase ?? null;
        dropStaleNotices(phase);

        if (phase !== was) {
            bridge?.setCaptureHold?.(phase === null ? null : phase === 'unsaved' ? 'unsaved' : 'recording');
        }

        // Our own stop says an unsaved recording itself; one that ended on its own is said here.
        if (phase === 'unsaved' && was === 'saving' && !settling()) {
            showUnsaved(recorder, output);
        }
    };

    // The recorder holds the close itself; this only says so.
    const onLeave = (): void => {
        if (recorder.current() !== null) {
            showCloseHeld(recorder, output, closeWindow);
        }
    };

    window.addEventListener('beforeunload', onLeave);

    follow();
    const unsubscribe = recorder.subscribe(follow);
    const offStop = bridge?.onCaptureControlsStop?.(() => void stopCapture());

    const offAnswer = bridge?.onCaptureHoldAnswer?.((answer) => {
        if (answer === 'discard') {
            recorder.discard();
        } else {
            void saveCapture();
        }
    });

    const offFinished = recorder.onFinished((done) => finished(done, output));

    return () => {
        unsubscribe();
        window.removeEventListener('beforeunload', onLeave);
        offStop?.();
        offAnswer?.();
        offFinished();

        if (shown !== null) {
            bridge?.showCaptureControls?.(null);
        }
    };
}

function noState(): RecordingState | null {
    return null;
}

function noSubscribe(): () => void {
    return () => undefined;
}

/* The recording of this window as it moves, for the rail and the menus; null while there is none. */
export function useRecording(): RecordingState | null {
    const services = useSyncExternalStore(subscribeCaptureServices, captureServices, captureServices);
    const recorder = services?.recorder;
    const subscribe = recorder === undefined ? noSubscribe : (listener: () => void) => recorder.subscribe(listener);
    const current = recorder === undefined ? noState : () => recorder.current();

    return useSyncExternalStore(subscribe, current, current);
}

/* Hears every change of the recording of this window, also once the services arrive, for the native menu. */
export function subscribeRecording(listener: () => void): () => void {
    let detach = captureServices()?.recorder.subscribe(listener) ?? null;

    const unsubscribe = subscribeCaptureServices(() => {
        detach?.();
        detach = captureServices()?.recorder.subscribe(listener) ?? null;
        listener();
    });

    return () => {
        unsubscribe();
        detach?.();
    };
}
