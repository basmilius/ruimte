/* Raw deflate inflated whole, refused once it grows past `maxBytes`, so a few bytes off the wire never fill memory. */
export async function inflateRaw(deflated: Uint8Array<ArrayBuffer>, maxBytes: number): Promise<Uint8Array<ArrayBuffer>> {
    const reader = new Blob([deflated]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;

    for (let read = await reader.read(); !read.done; read = await reader.read()) {
        length += read.value.byteLength;

        if (length > maxBytes) {
            await reader.cancel();

            throw new Error('Deflated bytes grew past the limit');
        }

        chunks.push(read.value);
    }

    const inflated = new Uint8Array(length);
    let offset = 0;

    for (const chunk of chunks) {
        inflated.set(chunk, offset);
        offset += chunk.byteLength;
    }

    return inflated;
}
