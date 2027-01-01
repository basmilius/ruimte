import { imageForDisplay } from '@adecore/agents-react/images';
import { messageOf } from '@adecore/ui';
import i18next from 'i18next';
import { writeClipboardItem } from '@/clipboard';
import { useToasts } from '@/state/toasts';

const PNG = 'image/png';

// A vector picture has no pixels of its own, so it is drawn sharp enough for a high-density screen.
const VECTOR_SCALE = 2;

async function drawnAsPng(url: string, mime: string): Promise<Blob> {
    const scale = mime.startsWith('image/svg+xml') ? VECTOR_SCALE : 1;
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(image.naturalWidth * scale);
    canvas.height = Math.round(image.naturalHeight * scale);
    canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height);

    return new Promise((resolve, reject) => {
        canvas.toBlob((blob) => (blob === null ? reject(new Error(i18next.t('panels:file.image.notDrawn'))) : resolve(blob)), PNG);
    });
}

/* Every browser writes PNG to the clipboard and no other picture format. */
export async function pngOf(url: string): Promise<Blob> {
    // The client's policy refuses to fetch a data URL, and an image element reads it without.
    if (url.startsWith('data:')) {
        return drawnAsPng(url, url.slice('data:'.length));
    }
    // The cached answer may be the one an `<img>` got, without the headers a cross-origin read needs.
    const response = await fetch(url, { cache: 'no-store', referrerPolicy: 'no-referrer' });
    if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
    }
    const image = await imageForDisplay(await response.blob());
    if (image.type === PNG) {
        return image;
    }
    const drawable = URL.createObjectURL(image);
    try {
        return await drawnAsPng(drawable, image.type);
    } finally {
        URL.revokeObjectURL(drawable);
    }
}

/* Copies the picture at `url`, and says why when it could not. */
export async function copyImage(url: string): Promise<boolean> {
    const png = pngOf(url);
    try {
        // The clipboard takes the promise, so the press that asked still counts once the bytes are here.
        await writeClipboardItem({ [PNG]: png });
        return true;
    } catch (error) {
        // The clipboard only says that the write failed; a picture that could not be read says why.
        const reason = await png.then(
            () => error,
            (failure: unknown) => failure
        );
        useToasts.getState().show({ kind: 'error', title: i18next.t('panels:file.image.copyFailed'), description: messageOf(reason) });
        return false;
    }
}
