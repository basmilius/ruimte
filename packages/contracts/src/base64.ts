// `String.fromCharCode` takes its characters as arguments, and a call holds only so many.
const CHUNK = 0x8000;

/*
 * Bytes as base64 and back, for what crosses in JSON. The engine's own encoder and decoder where it has them: `btoa` and
 * `atob` need a string of every byte in between, and a page that is not a browser may run them in plain JavaScript.
 */
export function base64Of(bytes: Uint8Array): string {
    const { toBase64 } = bytes as { toBase64?: () => string };

    if (typeof toBase64 === 'function') {
        return toBase64.call(bytes);
    }

    let binary = '';

    for (let at = 0; at < bytes.length; at += CHUNK) {
        binary += String.fromCharCode(...bytes.subarray(at, at + CHUNK));
    }

    return btoa(binary);
}

/* Throws for text that is no base64. */
export function bytesOfBase64(base64: string): Uint8Array<ArrayBuffer> {
    const { fromBase64 } = Uint8Array as { fromBase64?: (base64: string) => Uint8Array<ArrayBuffer> };

    if (typeof fromBase64 === 'function') {
        return fromBase64.call(Uint8Array, base64);
    }

    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);

    for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
    }

    return bytes;
}
