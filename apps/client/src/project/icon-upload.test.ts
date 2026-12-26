import { describe, expect, test } from 'bun:test';
import { ICON_MAX_BYTES } from '@ruimte/contracts';
import { iconMimeOf, iconUploadOf } from './icon-upload';

describe('an image picked for a logo', () => {
    test('one byte over the limit is refused before a byte is read', async () => {
        const file = new File([new Uint8Array(ICON_MAX_BYTES + 1)], 'big.png', { type: 'image/png' });

        expect(await iconUploadOf(file)).toEqual({ refused: 'too-large' });
    });

    test('takes the type the browser names', () => {
        expect(iconMimeOf({ type: 'image/svg+xml', name: 'mark.svg' })).toBe('image/svg+xml');
    });

    test('reads HEIC and HEIF off the name where the browser names no type', () => {
        expect(iconMimeOf({ type: '', name: 'Photo.HEIC' })).toBe('image/heic');
        expect(iconMimeOf({ type: '', name: 'photo.heif' })).toBe('image/heif');
        expect(iconMimeOf({ type: '', name: 'notes.txt' })).toBe('');
    });
});
