import { CodeBlock, FileLinkContext, Markdown } from '@adecore/agents-react/chat/ui';
import { useContext, useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { DocumentImageContext, type DocumentImageProps } from '@/files/document-image';
import { DocumentImage } from '@/files/FileMarkdown';
import { MarkdownDocument } from '@/files/MarkdownDocument';
import { basenameOf } from '@/paths/file-path';
import type { DocumentFileReader, FileDocumentProps, MarkdownTextProps } from '@/render-port/render-port';
import { drawsImageMime, extensionOf, isHtmlName, isMarkdownName } from '@/surface/panels/file-kind';
import { StageImage } from './images';
import { useMemberOmits } from './member-failure';
import { RENDER_ERROR, RENDER_ERROR_CODE, RENDER_PENDING } from './ready';
import { failureOf, FRAME_HEAD_LINES, readStageFile, StageSourcesContext, type Failure } from './sources';

/*
 * A file drawn as a document: markdown as the files panel reads it, code as a code block and an image as itself, and any
 * other kind of file is unavailable. The stage draws a `{ file }` with it, and an extension's `<FileDocument>` draws the
 * same, on the stage and in a surface of its own alike, so what it shows is what it renders.
 */

function drawStageImage(props: DocumentImageProps) {
    return <StageImage {...props} />;
}

/*
 * The pictures of a document an extension draws in a surface: read with its own reader, so inside the project and under
 * its `files.read`, never with the person's reach across the machine. A picture outside the project or on the web is a
 * placeholder that names it, so one such picture never fails the whole surface.
 */
function useSurfaceImages(read: DocumentFileReader): (props: DocumentImageProps) => ReactNode {
    const [draw] = useState(() => (props: DocumentImageProps) => <StageImage {...props} read={read} foreign="placeholder" />);

    return draw;
}

const TEXT_COMPONENTS = { img: DocumentImage };

/*
 * `<Markdown>` of an extension: a text of its own as a message in a chat is drawn, so HTML in it is no element and a link
 * goes where one in a chat goes. Its pictures are those of the project alone, on the stage and in a surface alike, and any
 * other one is a placeholder: a text may come from anywhere, and one picture never fails what stands around it.
 */
export function MarkdownTextView({ text, folder, read }: MarkdownTextProps) {
    const sources = useContext(StageSourcesContext);
    const [draw] = useState(
        () => (props: DocumentImageProps) => (sources === null ? <StageImage {...props} read={read} foreign="any" /> : <StageImage {...props} foreign="any" />)
    );

    return (
        <FileLinkContext.Provider value={folder}>
            <DocumentImageContext.Provider value={draw}>
                <Markdown text={text} componentOverrides={TEXT_COMPONENTS} />
            </DocumentImageContext.Provider>
        </FileLinkContext.Provider>
    );
}

/*
 * Why a part of the stage failed, which ends the render under its code and message, the words an extension reads;
 * elsewhere, `shown` says it to the person in their language.
 */
export function Failed({ failure, staged = true, shown }: { failure: Failure; staged?: boolean; shown?: string }) {
    const omitted = useMemberOmits(failure.code);

    if (omitted) {
        return null;
    }

    if (!staged) {
        return <p className="px-3 py-2 text-xs text-status-error">{shown ?? failure.message}</p>;
    }

    return <div {...{ [RENDER_ERROR]: failure.message, [RENDER_ERROR_CODE]: failure.code }} />;
}

export function Pending({ what }: { what: string }) {
    return <span {...{ [RENDER_PENDING]: what }} />;
}

type FileState = { status: 'reading' } | { status: 'read'; bytes: Uint8Array; mime: string } | ({ status: 'failed' } & Failure);

function FileImage({ bytes, mime, name }: { bytes: Uint8Array; mime: string; name: string }) {
    const [url] = useState(() => URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime })));

    useEffect(() => () => URL.revokeObjectURL(url), [url]);

    return <img src={url} alt={name} decoding="sync" className="block max-w-full" />;
}

/*
 * Text that is UTF-8, or null for bytes that are not, which no code block can show. The beginning of a file may end
 * inside a character, which `stream` leaves out, and only its first `FRAME_HEAD_LINES` lines are kept.
 */
function textOf(bytes: Uint8Array, head: boolean): string | null {
    try {
        const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: head });

        return head ? text.split('\n').slice(0, FRAME_HEAD_LINES).join('\n') : text;
    } catch {
        return null;
    }
}

interface FileReadProps {
    path: string;
    read: DocumentFileReader;
    staged: boolean;
    /* The bytes are the beginning of the file alone, as a frame on a canvas shows it. */
    head?: boolean;
}

function FileBody({ path, bytes, mime, read, staged, head = false }: FileReadProps & { bytes: Uint8Array; mime: string }) {
    const { t } = useTranslation('panels');
    const name = basenameOf(path);
    const surfaceImages = useSurfaceImages(read);

    if (drawsImageMime(mime)) {
        return <FileImage bytes={bytes} mime={mime} name={name} />;
    }

    const text = isHtmlName(name) ? null : textOf(bytes, head);

    if (text === null) {
        return (
            <Failed
                staged={staged}
                failure={{ code: 'unavailable', message: `${name} is no document, code or image that can be rendered` }}
                shown={t('file.document.notDrawable', { name })}
            />
        );
    }

    if (isMarkdownName(name)) {
        return (
            <DocumentImageContext.Provider value={staged ? drawStageImage : surfaceImages}>
                <MarkdownDocument path={path} text={text} />
            </DocumentImageContext.Provider>
        );
    }

    return <CodeBlock code={text.replace(/\n$/, '')} lang={extensionOf(name) || 'text'} />;
}

const READING: FileState = { status: 'reading' };

/*
 * The file as the machine holds it now, read once with `read`, so an edit not saved yet is not drawn. What was read is
 * kept under its path, so another path reads as `reading` until its own bytes are in, never as the file before it.
 */
export function FileRead({ path, read, staged, head = false }: FileReadProps) {
    const { t } = useTranslation('panels');
    const [held, setHeld] = useState<{ path: string; state: FileState } | null>(null);
    const state = held?.path === path ? held.state : READING;

    useEffect(() => {
        let live = true;

        read(path).then(
            ({ bytes, mime }) => live && setHeld({ path, state: { status: 'read', bytes, mime } }),
            (e: unknown) => live && setHeld({ path, state: { status: 'failed', ...failureOf(e) } })
        );

        return () => {
            live = false;
        };
    }, [read, path]);

    if (state.status === 'failed') {
        return <Failed staged={staged} failure={state} shown={t('file.document.failed', { name: basenameOf(path), reason: state.message })} />;
    }

    if (state.status === 'reading') {
        return <Pending what={`the file ${path}`} />;
    }

    return <FileBody path={path} bytes={state.bytes} mime={state.mime} read={read} staged={staged} head={head} />;
}

/*
 * `<FileDocument>` of an extension. On the stage it reads within the project the render began in, as a `{ file }` does,
 * so `render` and `print` wait on it and fail with what it fails with; in a surface it reads with the extension's own
 * reader. Without `files.read` it fails the render with `permission-denied`, and throws in a surface, as a hook does.
 */
export function FileDocumentView({ path, read, denied }: FileDocumentProps) {
    const sources = useContext(StageSourcesContext);
    const [staged] = useState(() => (sources === null ? null : (file: string) => readStageFile(sources, file)));

    if (denied !== null) {
        if (staged === null) {
            throw new Error(denied);
        }

        return <Failed failure={{ code: 'permission-denied', message: denied }} />;
    }

    return <FileRead path={path} read={staged ?? read} staged={staged !== null} />;
}
