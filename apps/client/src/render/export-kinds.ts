import { absoluteOf, notePaperOf, RENDER_PNG_MAX_WIDTH, resolveStoredPath } from '@ruimte/contracts';
import { notePaperFill } from '@/canvas-model/accents';
import { basenameOf } from '@/paths/file-path';
import { filePathOf, type ExportKindDefinition, type KindExportRequest } from '@/registry/export-kinds';
import { RENDER_IMAGE_WIDTH, RenderError, renderExport, type ImageFrame, type RenderTarget } from '@/render-port/render-port';

/*
 * The kinds drawn on the stage as a document: a file as it is saved, a note's markdown and a chat's thread. Each goes the
 * way of a file an extension renders, so a PDF, a PNG or an HTML document of a node is the same as one of its file, and a
 * PDF or a PNG needs the shell.
 */

// A PNG keeps the padding the node draws its text in: a file's markdown (`px-4 py-3`, `MarkdownFile`), a note's (`px-3 py-2.5`, `NoteNode`).
export const FILE_PADDING = { x: 16, y: 12 };
const NOTE_PADDING = { x: 12, y: 10 };

export async function staged(request: KindExportRequest, target: RenderTarget, title: string | undefined, frame: ImageFrame): Promise<Uint8Array> {
    const { format } = request;

    // A document on the stage is never a vector; `RENDER_KINDS` gives none of these kinds an SVG.
    if (format === 'svg') {
        throw new RenderError('unavailable', `A ${request.subject.from} of this kind cannot be rendered to svg`);
    }

    const nodeWidth = request.subject.from === 'node' ? Math.round(request.subject.node.w) : null;
    const width = request.width ?? nodeWidth ?? RENDER_IMAGE_WIDTH;
    const named = request.title ?? title;

    // A node is as wide as a person dragged it, past what the shell lays out; a width the call names is bound already.
    if (request.format === 'png' && width > RENDER_PNG_MAX_WIDTH) {
        throw new RenderError('limit', `The node is ${width} pixels wide, wider than the ${RENDER_PNG_MAX_WIDTH} a PNG lays out at; ask a smaller width`);
    }

    return renderExport({
        target,
        within: request.within,
        judge: request.judge,
        link: request.link,
        theme: request.theme,
        page: request.page,
        privatePaths: request.privatePaths,
        format,
        deliver: request.deliver,
        between: request.between,
        ...(format === 'png' ? { image: { width, scale: request.scale, frame } } : {}),
        // A PDF or an HTML document keeps the page's margins in place of the padding, but lies on the same ground, a note on its paper.
        ...(format !== 'png' && frame.ground !== undefined ? { ground: frame.ground } : {}),
        ...(request.css === undefined ? {} : { css: request.css }),
        ...(named === undefined ? {} : { title: named })
    });
}

export const fileExportKind: ExportKindDefinition = {
    id: 'file',
    onStage: true,
    async export(request) {
        const stored = filePathOf(request.subject);
        const path = stored === null ? null : resolveStoredPath(request.within, stored);

        if (path === null) {
            throw new RenderError('not-found', 'This file node shows no file');
        }

        return staged(request, { kind: 'file', path }, basenameOf(path), { padding: FILE_PADDING });
    }
};

export const noteExportKind: ExportKindDefinition = {
    id: 'note',
    onStage: true,
    async export(request) {
        if (request.subject.from !== 'node') {
            throw new RenderError('unavailable', 'A note is a node, never a view');
        }

        const { node } = request.subject;
        // Its links and pictures count from the project folder, where a note's markdown is written for.
        const path = absoluteOf(request.within, 'note.md');

        return staged(request, { kind: 'markdown', text: node.body ?? '', path }, node.title || undefined, {
            padding: NOTE_PADDING,
            ground: notePaperFill(notePaperOf(node))
        });
    }
};

/* A chat node or a chat view of its own, drawn as the markdown of its thread (`chat-document.ts`), loaded with the first one. */
export const chatExportKind: ExportKindDefinition = {
    id: 'chat',
    onStage: true,
    async export(request) {
        return (await import('./chat-document')).exportChat(request);
    }
};

/*
 * A canvas view, or some nodes of one, drawn whole (`canvas-export.ts`). Only this stands in the start screen's chunks:
 * the scene, its lines and its reads come with the first canvas rendered, as the stage does.
 */
export const canvasExportKind: ExportKindDefinition = {
    id: 'canvas',
    onStage: (format) => format !== 'svg',
    async export(request) {
        return (await import('./canvas-export')).exportCanvas(request);
    }
};
