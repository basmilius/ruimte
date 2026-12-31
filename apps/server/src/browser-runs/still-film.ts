import type { LiveStreamFrame } from '@ruimte/contracts';
import type { PageSize } from './page-driver.ts';

/* At most four pictures a second, and fewer when one takes long. */
const STILL_INTERVAL_MS = 250;
const JPEG_QUALITY = 70;

/*
 * Films a page of a browser that sends no pictures by itself: it takes one, sends it when it differs from the
 * last, and only then takes the next. A page between two documents gives none, and is asked again.
 */
export function filmStills(
    take: () => Promise<Uint8Array>,
    { width, height }: PageSize,
    maxWidth: number,
    publish: (frame: LiveStreamFrame) => void
): () => Promise<void> {
    const across = Math.min(width, maxWidth);
    const size = { width: across, height: Math.round((height * across) / width) };
    let last: Uint8Array | null = null;
    let sequence = 0;
    let rolling = true;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const picture = async (): Promise<void> => {
        try {
            const taken = await take();
            if (rolling && (last === null || Buffer.compare(last, taken) !== 0)) {
                last = taken;
                const data = await new Bun.Image(taken).resize(size.width, size.height).jpeg({ quality: JPEG_QUALITY }).bytes();
                if (rolling) {
                    sequence += 1;
                    publish({ sequence, ...size, data });
                }
            }
        } catch {
            // The next picture is of the page that comes, and a browser that went ends the film itself.
        }
        if (rolling) {
            timer = setTimeout(() => void picture(), STILL_INTERVAL_MS);
        }
    };

    void picture();
    return async () => {
        rolling = false;
        clearTimeout(timer);
    };
}
