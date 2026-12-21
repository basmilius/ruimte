import { providePageCapture } from '@/browser/page-capture';
import { aimOfPage } from '@/capture/aims';
import { canRecord, canTakePictures } from '@/capture/availability';
import { captureOutput } from '@/capture/capture-output';
import { recordingSettings } from '@/capture/flow';
import { openCapturePicker } from '@/capture/picker-state';
import { provideCaptureServices, type CaptureSources } from '@/capture/ports';
import { captureRecorder } from '@/capture/recorder';
import { aimAtPoint, aimRect, labelOf, openerFor, pictureOf } from '@/capture/sources/sources';
import { desktop } from '@/desktop/bridge';
import { IS_STATION } from '@/station';

/* The sources of this window, each opened with the settings a person has at the moment they start. */
const liveSources: CaptureSources = {
    openerFor: (aim) => openerFor(aim, recordingSettings()),
    pictureOf: (aim) => pictureOf(aim),
    labelOf: (aim) => labelOf(aim),
    aimAtPoint: (x, y) => aimAtPoint(x, y),
    aimRect: (aim) => aimRect(aim)
};

/* The page menu's Take picture and Record, handed to the browser once from `wiring`. */
export function installCapture(): void {
    providePageCapture({
        ability: () => ({ photo: canTakePictures(), video: canRecord() }),
        open: (kind, pageId) => {
            const aim = aimOfPage(pageId);

            if (aim !== null) {
                openCapturePicker(kind, aim);
            }
        }
    });
}

/*
 * The recorder, the sources and where a picture goes, for a window with a shell; `wiring` calls it once
 * at boot. A window without one (Station, a browser tab) gets none, so nothing offers a capture there.
 */
export function installCaptureServices(): void {
    if (IS_STATION || desktop() === null) {
        return;
    }

    provideCaptureServices({ recorder: captureRecorder(), sources: liveSources, output: captureOutput() });
}
