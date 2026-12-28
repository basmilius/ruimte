import type { LiveStreamFrame } from '@ruimte/contracts';
import { videoFrameDecoder } from '@/devices/video-decoder';
import type { FrameDecoder } from '@/transport/live-stream';

/* H.264 High as the helper encodes it, at a level above every size a card asks for. */
const CODEC = 'avc1.640033';

/* Whether this page can play the video of a window; a browser without the codec or a secure context gets pictures. */
export async function playsWindowVideo(): Promise<boolean> {
    if (!('VideoDecoder' in window)) {
        return false;
    }

    try {
        return (await VideoDecoder.isConfigSupported({ codec: CODEC })).supported === true;
    } catch {
        return false;
    }
}

/*
 * The live video of one window, decoded once and drawn on every canvas that shows it: the card and
 * its larger view stand on the screen at the same time.
 */
export class WindowVideo {
    private readonly latest = document.createElement('canvas');
    private readonly shown = new Set<HTMLCanvasElement>();
    private readonly decoder: FrameDecoder;

    constructor(painted: (video: WindowVideo) => void, failed: (message: string) => void) {
        this.decoder = videoFrameDecoder({
            canvas: { current: this.latest },
            painted: () => {
                this.shown.forEach((canvas) => this.draw(canvas));
                painted(this);
            },
            failed,
            undrawable: () => ''
        });
    }

    push(frame: LiveStreamFrame): void {
        this.decoder.decode(frame);
    }

    /* The canvas follows the video until the result is called, starting with the picture that is there. */
    show(canvas: HTMLCanvasElement): () => void {
        this.shown.add(canvas);
        this.draw(canvas);

        return () => {
            this.shown.delete(canvas);
        };
    }

    /* Decodes nothing more. The last picture stays, for what still shows it. */
    close(): void {
        this.decoder.close();
    }

    private draw(canvas: HTMLCanvasElement): void {
        const { width, height } = this.latest;

        if (canvas.width !== width || canvas.height !== height) {
            canvas.width = width;
            canvas.height = height;
        }

        canvas.getContext('2d', { alpha: false })?.drawImage(this.latest, 0, 0);
    }
}
