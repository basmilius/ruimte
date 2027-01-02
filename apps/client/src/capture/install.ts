import { providePageCapture } from '@/browser/page-capture';
import { aimOfPage } from '@/capture/aims';
import { canRecord, canTakeScreenshots } from '@/capture/availability';
import { captureOutput } from '@/capture/capture-output';
import { recordingSettings } from '@/capture/flow';
import { openCapturePicker } from '@/capture/picker-state';
import { provideCaptureServices, type CaptureSources } from '@/capture/ports';
import { captureRecorder } from '@/capture/recorder';
import { aimAtPoint, aimRect, labelOf, openerFor, screenshotOf } from '@/capture/sources/sources';

/* The sources of this window, each opened with the settings a person has at the moment they start. */
const liveSources: CaptureSources = {
    openerFor: (aim) => openerFor(aim, recordingSettings()),
    screenshotOf: (aim) => screenshotOf(aim),
    labelOf: (aim) => labelOf(aim),
    aimAtPoint: (x, y) => aimAtPoint(x, y),
    aimRect: (aim) => aimRect(aim)
};

/* The page menu's Take screenshot and Record, handed to the browser once from `wiring`. */
export function installCapture(): void {
    providePageCapture({
        ability: () => ({ screenshot: canTakeScreenshots(), video: canRecord() }),
        open: (kind, pageId) => {
            const aim = aimOfPage(pageId);

            if (aim !== null) {
                openCapturePicker(kind, aim);
            }
        }
    });
}

/*
 * The recorder, the sources and where a screenshot goes. `wiring` calls it once at boot, and only in a
 * window with a shell: without one (Station, a browser tab) nothing offers a capture.
 */
export function installCaptureServices(): void {
    provideCaptureServices({ recorder: captureRecorder(), sources: liveSources, output: captureOutput() });
}
