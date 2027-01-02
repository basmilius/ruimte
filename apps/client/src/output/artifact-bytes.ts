import { messageOf } from '@adecore/ui';
import { formatBytes } from '@adecore/ui/format';
import {
    blobTypeFor,
    BYTES_READ_MAX_BYTES,
    DESIGN_ASSET_MAX_BYTES,
    DESIGN_PAGE_MAX_BYTES,
    DesignPageError,
    type Artifact,
    type ArtifactFile,
    type ArtifactVersion
} from '@ruimte/contracts';
import i18next from 'i18next';
import { useEffect, useState } from 'react';
import { desktop, type SaveFileStreamBridge } from '@/desktop/bridge';
import { saveBlob } from '@/download';
import { baseNameOf, distinctNames, zipNameOf } from '@/output/file-names';
import { useToasts } from '@/state/toasts';
import { inlinedAsset, inlinedPage } from '@/surface/inline-page';
import { machineTransport } from '@/transport';
import { readPiece } from '@/transport-api/piece';
import { fireAndForget } from '@/transport-api/transport';
import { fileTooLarge, readResource, streamResource } from '@/transport/byte-transfer';

export interface ArtifactFileRef {
    artifactId: string;
    versionId: string;
    file: number;
}

export function artifactFileRef(artifact: Pick<Artifact, 'artifactId'>, version: ArtifactVersion, file: number): ArtifactFileRef {
    return { artifactId: artifact.artifactId, versionId: version.versionId, file };
}

/* A file of a version, whole: its size is known and bounded, so the read is allowed up to exactly that. */
function readArtifactFile(endpointId: string, ref: ArtifactFileRef, file: ArtifactFile): Promise<Blob> {
    const transport = machineTransport(endpointId);
    return readResource((piece) => readPiece(transport, piece), { kind: 'artifact', ...ref }, { maxBytes: Math.max(file.size, 1) });
}

export async function readArtifactText(endpointId: string, ref: ArtifactFileRef, file: ArtifactFile): Promise<string> {
    return (await readArtifactFile(endpointId, ref, file)).text();
}

/*
 * An HTML file of a version as a page that stands on its own. Beside other files of its version, what it names
 * of them is inlined as a design page is, and only from that version: a saved design draws as it was saved,
 * whatever its folder holds now. A file the version does not hold, or one past a bound, loads nothing.
 */
export async function readArtifactPage(endpointId: string, ref: ArtifactFileRef, files: readonly ArtifactFile[]): Promise<string> {
    const file = files[ref.file]!;

    if (files.length === 1) {
        return (await readArtifactFile(endpointId, ref, file)).text();
    }

    const indexOf = new Map(files.map((entry, index) => [entry.name, index]));

    const read = async (path: string, maxBytes: number): Promise<Blob> => {
        const index = indexOf.get(path);

        if (index === undefined) {
            throw new DesignPageError({ kind: 'missing', name: path });
        }

        const named = files[index]!;

        if (named.size > maxBytes) {
            throw new DesignPageError({ kind: 'too-large', name: path, size: named.size, limit: maxBytes });
        }

        return readArtifactFile(endpointId, { ...ref, file: index }, named);
    };

    return inlinedPage(
        {
            readPage: async (path) => {
                const blob = await read(path, DESIGN_PAGE_MAX_BYTES);

                return { text: await blob.text(), size: blob.size };
            },
            readAsset: async (path) => inlinedAsset(path, await read(path, DESIGN_ASSET_MAX_BYTES))
        },
        file.name
    );
}

/* Whole up to the read bound, and past it only where the shell writes a file as its pieces arrive. */
function canSave(size: number): boolean {
    return size <= BYTES_READ_MAX_BYTES || desktop()?.saveFileStream !== undefined;
}

export function canDownloadFile(file: ArtifactFile): boolean {
    return canSave(file.size);
}

export function canDownloadVersion(version: ArtifactVersion): boolean {
    return canSave(version.bytes);
}

async function downloadArtifactFile(endpointId: string, ref: ArtifactFileRef, file: ArtifactFile): Promise<void> {
    await save({
        name: baseNameOf(file.name),
        mime: file.mime,
        size: file.size,
        produce: (write, read) => streamArtifactFile(endpointId, ref, write, read)
    });
}

/* Every file of a version in one zip, each under the path it has in the version. */
async function downloadArtifactVersion(endpointId: string, artifact: Artifact, version: ArtifactVersion): Promise<void> {
    const names = distinctNames(version.files);

    await save({
        name: zipNameOf(artifact, version),
        mime: 'application/zip',
        size: version.bytes,
        produce: async (write, read) => {
            const { streamZip } = await import('@/output/zip-stream');

            const sources = version.files.map((file, index) => ({
                name: names[index]!,
                mime: file.mime,
                read: (accept: WriteBytes) => streamArtifactFile(endpointId, artifactFileRef(artifact, version, index), accept, read)
            }));

            await streamZip(sources, version.createdAt, write);
        }
    });
}

function showFailure(error: unknown): void {
    useToasts.getState().show({ kind: 'error', title: i18next.t('output:view.downloadFailed'), description: messageOf(error) });
}

export function downloadFile(endpointId: string, artifact: Artifact, version: ArtifactVersion, file: number): void {
    downloadArtifactFile(endpointId, artifactFileRef(artifact, version, file), version.files[file]!).catch(showFailure);
}

export function downloadVersion(endpointId: string, artifact: Artifact, version: ArtifactVersion): void {
    downloadArtifactVersion(endpointId, artifact, version).catch(showFailure);
}

type WriteBytes = (bytes: Uint8Array<ArrayBuffer>) => Promise<void>;

interface Download {
    readonly name: string;
    readonly mime: string;

    /* What the machine hands over, which a zip of it may be smaller than. */
    readonly size: number;

    /* Writes the download in order, and reports every piece the machine handed over. */
    produce(write: WriteBytes, read: (bytes: number) => void): Promise<void>;
}

function streamArtifactFile(endpointId: string, ref: ArtifactFileRef, write: WriteBytes, read: (bytes: number) => void): Promise<void> {
    const transport = machineTransport(endpointId);

    return streamResource(
        (piece) => readPiece(transport, piece),
        { kind: 'artifact', ...ref },
        async (bytes) => {
            read(bytes.length);
            await write(bytes);
        }
    );
}

async function save(download: Download): Promise<void> {
    const stream = desktop()?.saveFileStream;

    if (download.size > BYTES_READ_MAX_BYTES && stream !== undefined) {
        await saveInPieces(stream, download);

        return;
    }

    const parts: Uint8Array<ArrayBuffer>[] = [];
    let held = 0;

    await download.produce(
        async (bytes) => void parts.push(bytes),
        (bytes) => {
            held += bytes;

            // It is held whole here, so a machine that sends more than it said fills the window's memory.
            if (held > download.size) {
                throw fileTooLarge(held, download.size);
            }
        }
    );
    await saveBlob(new Blob(parts, { type: blobTypeFor(download.mime) }), download.name, download.mime);
}

class Cancelled extends Error {}

async function saveInPieces(stream: SaveFileStreamBridge, { name, mime, size, produce }: Download): Promise<void> {
    const id = await stream.begin(name, mime);
    if (id === null) {
        return;
    }
    const toasts = useToasts.getState();
    const total = formatBytes(size);
    let cancelled = false;
    let done = 0;
    const toastId = toasts.show({
        kind: 'progress',
        title: i18next.t('output:view.downloading', { name }),
        description: i18next.t('output:view.downloadProgress', { done: formatBytes(0), total }),
        action: {
            label: i18next.t('common:action.cancel'),
            run: () => {
                cancelled = true;
            }
        }
    });
    try {
        await produce(
            async (bytes) => {
                if (cancelled) {
                    throw new Cancelled();
                }
                await stream.write(id, bytes);
            },
            (bytes) => {
                done += bytes;
                toasts.update(toastId, { description: i18next.t('output:view.downloadProgress', { done: formatBytes(done), total }) });
            }
        );
        if (cancelled) {
            throw new Cancelled();
        }
        const path = await stream.end(id);
        toasts.update(toastId, { kind: 'success', title: i18next.t('output:view.downloaded', { name }), description: path, action: undefined });
    } catch (error: unknown) {
        await fireAndForget('stream.abort', stream.abort(id));
        toasts.dismiss(toastId);
        if (!(error instanceof Cancelled)) {
            throw error;
        }
    }
}

type TextState = { status: 'loading' } | { status: 'ready'; text: string } | { status: 'failed' };

/* The text of a file of a version. A version never changes, so what was read once stays right. */
export function useArtifactText(endpointId: string, ref: ArtifactFileRef | null, file: ArtifactFile | null): TextState {
    const key = ref === null ? null : `${endpointId}\n${ref.artifactId}\n${ref.versionId}\n${ref.file}`;
    const [held, setHeld] = useState<{ key: string; state: TextState } | null>(null);
    const artifactId = ref?.artifactId;
    const versionId = ref?.versionId;
    const index = ref?.file;
    const read = held !== null && held.key === key && held.state.status === 'ready';
    useEffect(() => {
        if (read || key === null || file === null || artifactId === undefined || versionId === undefined || index === undefined) {
            return;
        }
        let live = true;
        readArtifactText(endpointId, { artifactId, versionId, file: index }, file).then(
            (text) => live && setHeld({ key, state: { status: 'ready', text } }),
            () => live && setHeld({ key, state: { status: 'failed' } })
        );
        return () => {
            live = false;
        };
    }, [endpointId, key, artifactId, versionId, index, file, read]);
    return held !== null && held.key === key ? held.state : LOADING;
}

const LOADING: TextState = { status: 'loading' };
