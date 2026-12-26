import { createWriteStream } from 'node:fs';
import { chmod, copyFile, mkdir } from 'node:fs/promises';
import { dirname, join, win32 } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { ARCHIVE_EXTRACT_MAX_BYTES, ARCHIVE_SCAN_MAX_ENTRIES, ArchiveError, InflateMeter } from './archive-limits.ts';
import { ChunkReader, withFile, type RandomAccess } from './archive-streams.ts';
import { gunzipChunks } from './gzip.ts';
import { tarEntries } from './tar.ts';
import { readZipDirectory, zipEntryChunks } from './zip.ts';

export type ArchiveFormat = 'tar.gz' | 'zip';

/* A release that is the program itself, as it is (`raw`) or gzipped (`gz`), with no archive of files around it. */
export type SingleFileFormat = 'raw' | 'gz';

/* A file of an archive; folders, links and anything else are left out. */
interface ArchiveFile {
    /* POSIX, as the archive names it. */
    path: string;
    mode: number;
    /* Only valid until the next file is asked for. */
    chunks(): AsyncIterable<Uint8Array>;
}

interface ExtractOptions {
    /* Leading folders to drop from every path, such as the one GitHub wraps a commit in. */
    strip?: number;
    keep?: (path: string) => boolean;
}

function meter(): InflateMeter {
    return new InflateMeter(ARCHIVE_EXTRACT_MAX_BYTES, () => new ArchiveError('too-large', 'The archive unpacks to more than this machine extracts'));
}

async function* tarFiles(file: string): AsyncGenerator<ArchiveFile> {
    const reader = new ChunkReader(gunzipChunks(file, meter()));

    try {
        for await (const { header, body } of tarEntries(reader)) {
            if (header.kind === 'file' && header.readable) {
                yield { path: header.name, mode: header.mode, chunks: body };
            }
        }
    } finally {
        await reader.close();
    }
}

async function* zipFiles(file: RandomAccess): AsyncGenerator<ArchiveFile> {
    const { entries, truncated } = await readZipDirectory(file);

    if (truncated) {
        throw new ArchiveError('too-many-entries', `This archive holds more than ${ARCHIVE_SCAN_MAX_ENTRIES} entries`);
    }

    for (const entry of entries) {
        if (!entry.directory && !entry.symlink) {
            yield { path: entry.name, mode: entry.mode ?? 0o644, chunks: () => zipEntryChunks(file, entry, meter()) };
        }
    }
}

/*
 * The path of an entry after the strip, or null for one that must not be written: absolute, climbing out with `..`, or not kept.
 * A backslash and a drive count everywhere, since Windows would follow them out of the folder.
 */
function safeRelative(path: string, options: ExtractOptions): string | null {
    const parts = path.split(/[/\\]/).filter((part) => part !== '' && part !== '.');
    const relative = parts.slice(options.strip ?? 0).join('/');
    if (relative === '' || relative.includes('\0') || win32.isAbsolute(path) || parts.includes('..') || options.keep?.(relative) === false) {
        return null;
    }
    return relative;
}

async function writeFiles(files: AsyncIterable<ArchiveFile>, destination: string, options: ExtractOptions): Promise<string[]> {
    const written: string[] = [];

    for await (const file of files) {
        const relative = safeRelative(file.path, options);

        if (relative === null) {
            continue;
        }

        const target = join(destination, relative);
        await mkdir(dirname(target), { recursive: true });
        await pipeline(file.chunks(), createWriteStream(target));
        await chmod(target, file.mode & 0o111 ? 0o755 : 0o644);
        written.push(relative);
    }

    return written;
}

/*
 * Writes the files of an archive under a folder and answers their paths after the strip. A path that is
 * absolute or climbs out with `..` is skipped, so an archive can never write outside the folder it was
 * given. Every file is streamed out, so an archive of hundreds of megabytes never sits in memory whole.
 */
export async function extractArchive(file: string, format: ArchiveFormat, destination: string, options: ExtractOptions = {}): Promise<string[]> {
    return format === 'zip'
        ? await withFile(file, (source) => writeFiles(zipFiles(source), destination, options))
        : await writeFiles(tarFiles(file), destination, options);
}

export function isSingleFileFormat(format: string): format is SingleFileFormat {
    return format === 'raw' || format === 'gz';
}

/* Writes a release that is the program itself to `target`, runnable. */
export async function extractSingleFile(file: string, format: SingleFileFormat, target: string): Promise<void> {
    await mkdir(dirname(target), { recursive: true });
    await (format === 'gz' ? pipeline(gunzipChunks(file, meter()), createWriteStream(target)) : copyFile(file, target));
    await chmod(target, 0o755);
}
