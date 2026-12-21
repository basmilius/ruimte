/*
 * The name of a recording or a screenshot. The page makes it and the shell checks it, so both sides hold
 * it against the one rule here: a bare, visible file name that every platform takes.
 */

const CAPTURE_MIMES: Readonly<Record<string, string>> = { mp4: 'video/mp4', png: 'image/png' };

/* The file systems stop at 255 bytes; the rest is room for a number after the name. */
const NAME_MAX_BYTES = 240;

const REFUSED = new Set('/\\:*?"<>|');

function isRefused(character: string): boolean {
    const code = character.charCodeAt(0);

    return code < 0x20 || code === 0x7f || REFUSED.has(character);
}

function bytesOf(text: string): number {
    return new TextEncoder().encode(text).byteLength;
}

export function isCaptureName(name: string, mime: string): boolean {
    const dot = name.lastIndexOf('.');

    return (
        dot > 0 &&
        CAPTURE_MIMES[name.slice(dot + 1)] === mime &&
        name === name.trim() &&
        !name.startsWith('.') &&
        ![...name].some(isRefused) &&
        bytesOf(name) <= NAME_MAX_BYTES
    );
}

/* A title as the start of a capture's name, with `suffix` after it: refused characters out, cut to fit, never empty. */
export function captureName(title: string, suffix: string): string {
    const clean = [...title]
        .map((character) => (character === '/' || character === '\\' || character === ':' || character === '|' ? '-' : isRefused(character) ? ' ' : character))
        .join('')
        .replace(/\s+/g, ' ')
        .replace(/^[\s.]+/, '');

    let kept = '';
    let room = NAME_MAX_BYTES - bytesOf(suffix);

    for (const character of clean) {
        room -= bytesOf(character);

        if (room < 0) {
            break;
        }

        kept += character;
    }

    return `${kept.trim() || 'Ruimte'}${suffix}`;
}
