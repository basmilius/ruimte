import type { FileHandle } from 'node:fs/promises';

/* Writes every byte from where the handle stands: one write may take fewer than it was given, as it does on a disk that is filling up. */
export async function writeWhole(handle: Pick<FileHandle, 'write'>, bytes: Uint8Array): Promise<void> {
    let offset = 0;

    while (offset < bytes.byteLength) {
        offset += (await handle.write(bytes, offset, bytes.byteLength - offset)).bytesWritten;
    }
}
