export function inflateRaw(deflated: Uint8Array<ArrayBuffer>, maxBytes: number): Promise<Uint8Array<ArrayBuffer>> {
    return decompress(deflated, 'deflate-raw', maxBytes, () => new Error('Deflated bytes grew past the limit'));
}

export function concatBytes(chunks: Uint8Array[], totalLength: number): Uint8Array<ArrayBuffer> {
    const combined = new Uint8Array(totalLength);
    let offset = 0;

    for (const chunk of chunks) {
        combined.set(chunk, offset);
        offset += chunk.byteLength;
    }

    return combined;
}

/* Compressed bytes read whole, refused once they grow past `maxBytes`, so a few bytes never fill memory. */
export async function decompress(bytes: BufferSource, format: CompressionFormat, maxBytes: number, tooLarge: () => Error): Promise<Uint8Array<ArrayBuffer>> {
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format)).getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;

    for (let read = await reader.read(); !read.done; read = await reader.read()) {
        length += read.value.byteLength;

        if (length > maxBytes) {
            await reader.cancel();

            throw tooLarge();
        }

        chunks.push(read.value);
    }

    return concatBytes(chunks, length);
}
