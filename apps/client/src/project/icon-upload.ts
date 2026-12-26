import { ICON_MAX_BYTES } from '@ruimte/contracts';
import i18next from 'i18next';

export const ICON_ACCEPT = 'image/png,image/jpeg,image/gif,image/webp,image/svg+xml,image/heic,image/heif,.heic,.heif';

/* What a picked image goes to the machine as, or why it does not: the same for a project's logo and a view's image. */
export type IconUpload = { mime: string; base64: string } | { refused: 'too-large' };

function readAsBase64(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();

        reader.onerror = () => reject(new Error(i18next.t('shell:projectSettings.unreadable')));
        reader.onload = () => {
            const result = typeof reader.result === 'string' ? reader.result : '';
            const comma = result.indexOf(',');

            resolve(comma === -1 ? '' : result.slice(comma + 1));
        };
        reader.readAsDataURL(file);
    });
}

// A browser that names no type for a HEIC or HEIF file still gives its name, which says it.
export function iconMimeOf(file: Pick<File, 'type' | 'name'>): string {
    return file.type || (/\.hei[cf]$/i.test(file.name) ? `image/${file.name.slice(-4).toLowerCase()}` : '');
}

export async function iconUploadOf(file: File): Promise<IconUpload> {
    // The machine refuses it too, so nothing larger is sent.
    if (file.size > ICON_MAX_BYTES) {
        return { refused: 'too-large' };
    }
    return { mime: iconMimeOf(file), base64: await readAsBase64(file) };
}
