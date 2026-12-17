import { providePageCapture } from '@/browser/page-capture';
import { aimOfPage } from '@/capture/aims';
import { canRecord, canTakePictures } from '@/capture/availability';
import { openCapturePicker } from '@/capture/picker-state';

/* What capture hands the lower layers, once, from `wiring`: the page menu's Take picture and Record. */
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
