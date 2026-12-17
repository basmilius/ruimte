import { canRecord, canTakePictures } from '@/capture/availability';
import { isRecording, stopCapture } from '@/capture/flow';
import { openCapturePicker } from '@/capture/picker-state';
import { defineBehaviors } from '@/commands/behavior';

export const CAPTURE_BEHAVIORS = defineBehaviors({
    'capture-record': {
        run: () => {
            if (isRecording()) {
                void stopCapture();
                return;
            }
            openCapturePicker('video');
        },
        offered: canRecord
    },
    'capture-picture': { run: () => openCapturePicker('photo'), offered: canTakePictures },
    'capture-stop': { run: () => void stopCapture(), offered: isRecording }
});
