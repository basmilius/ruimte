import { isCompressibleMime } from '@ruimte/contracts';
import { Zip, ZipDeflate, ZipPassThrough } from 'fflate';

type Accept = (bytes: Uint8Array<ArrayBuffer>) => Promise<void>;

export interface ZipSource {
    readonly name: string;
    readonly mime: string;

    /* Hands on the whole file, piece by piece and in order. */
    read(accept: Accept): Promise<void>;
}

// What a date in a zip can say; fflate throws on one outside it.
const ZIP_FIRST_DATE = new Date(1980, 0, 2).getTime();
const ZIP_LAST_DATE = new Date(2099, 11, 30).getTime();

/* Writes the files as one zip while they are read, so a version of any size never stands in memory whole. */
export async function streamZip(sources: readonly ZipSource[], modifiedAt: number, write: Accept): Promise<void> {
    const ready: Uint8Array<ArrayBuffer>[] = [];
    let failure: Error | null = null;

    const zip = new Zip((error, bytes) => {
        if (error === null) {
            ready.push(bytes as Uint8Array<ArrayBuffer>);
        } else {
            failure = error;
        }
    });

    const flush = async (): Promise<void> => {
        if (failure !== null) {
            throw failure;
        }

        for (const bytes of ready.splice(0)) {
            if (bytes.length > 0) {
                await write(bytes);
            }
        }
    };

    for (const source of sources) {
        const entry = isCompressibleMime(source.mime) ? new ZipDeflate(source.name) : new ZipPassThrough(source.name);
        entry.mtime = Math.min(Math.max(modifiedAt, ZIP_FIRST_DATE), ZIP_LAST_DATE);
        zip.add(entry);

        await source.read(async (bytes) => {
            entry.push(bytes);
            await flush();
        });

        entry.push(new Uint8Array(0), true);
        await flush();
    }

    zip.end();
    await flush();
}
