import { canCapture, canRecord, canTakeScreenshots } from '@/capture/availability';
import { isRecording, stopCapture } from '@/capture/flow';
import { openCapturePicker } from '@/capture/picker-state';
import type { CaptureKind } from '@/capture/types';
import { defineBehaviors, takeKey, type KeyPress } from '@/commands/behavior';

function record(): void {
    if (isRecording()) {
        void stopCapture();

        return;
    }

    openCapturePicker('video');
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
    'capture-record': { run: record, key: captureKey('video', record), offered: canRecord },
    'capture-screenshot': {
        run: () => openCapturePicker('screenshot'),
        key: captureKey('screenshot', () => openCapturePicker('screenshot')),
        offered: canTakeScreenshots
    },
    'capture-stop': { run: () => void stopCapture(), offered: isRecording }
});
