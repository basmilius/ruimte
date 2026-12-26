import { canCapture, canRecord, canTakeScreenshots } from '@/capture/availability';
import { isRecording, stopCapture } from '@/capture/flow';
import { openCapturePicker } from '@/capture/picker-state';
import { captureServices } from '@/capture/ports';
import type { CaptureKind } from '@/capture/types';
import { defineBehaviors, takeKey, type KeyPress } from '@/commands/behavior';

/* The key the rail button shows, so it opens the picker on the same kind as that button. */
function captureOrStop(): void {
    // An unsaved recording comes first: stopping it again offers to save it once more.
    if (captureServices()?.recorder.current() != null) {
        void stopCapture();

        return;
    }

    openCapturePicker();
}

/* A window that cannot capture leaves the key to whatever has the focus. */
function captureKey(kind: CaptureKind, run: () => void): (press: KeyPress) => boolean {
    return (press) => {
        if (!canCapture(kind) && !(kind === 'video' && isRecording())) {
            return false;
        }

        return takeKey(press, run);
    };
}

export const CAPTURE_BEHAVIORS = defineBehaviors({
    'capture-record': { run: captureOrStop, key: captureKey('video', captureOrStop), offered: canRecord },
    'capture-screenshot': {
        run: () => openCapturePicker('screenshot'),
        key: captureKey('screenshot', () => openCapturePicker('screenshot')),
        offered: canTakeScreenshots
    },
    'capture-stop': { run: () => void stopCapture(), offered: isRecording }
});
