/* Reading a file's first bytes, for the modules that tell a format from them. */

const latin1Decoder = new TextDecoder('latin1');

export function latin1(bytes: Uint8Array): string {
    return latin1Decoder.decode(bytes);
}

export function ascii(text: string): number[] {
    return [...text].map((character) => character.charCodeAt(0));
}

export function startsWith(bytes: Uint8Array, signature: readonly number[], at = 0): boolean {
    return signature.every((byte, index) => bytes[at + index] === byte);
}

export function uint32(bytes: Uint8Array, offset: number, littleEndian: boolean): number {
    return new DataView(bytes.buffer, bytes.byteOffset + offset, 4).getUint32(0, littleEndian);
}
