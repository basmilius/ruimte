import { toSvg, type DiagramLayout } from '@adecore/diagram';
import { absoluteOf, DIAGRAMS_DIR, PRIVATE_DIR, PROJECT_DIR, type DiagramContent } from '@ruimte/contracts';
import type { StoreApi } from 'zustand';
import { readCanvasBackground, readFontStacks, readPalette, readPaper } from '@/canvas-model/drawing-palette';
import type { DiagramState } from '@/state/diagram';
import { useDocument } from '@/state/document';
import { useProject } from '@/state/project';
import { embedSvgFonts } from '@/svg-fonts';

type DiagramSource = Pick<StoreApi<DiagramState>, 'getState'>;

const PNG_SCALE = 2;

/*
 * What a browser gets to read the fonts a picture carries. It loads the first with the picture, and the subset of a
 * letter outside it, such as a Polish or a Cyrillic one, only once that letter was drawn, with no event to wait for.
 */
const FONTS_MS = 100;

/*
 * Everything a picture of a diagram depends on, named: the graph and its layout, the element whose theme the colors are
 * read under (the window's by default) and the image pixels per diagram unit of a PNG.
 */
export interface DiagramPicture {
    content: DiagramContent;
    layout: DiagramLayout;
    scope?: Element;
    /* The color it lies on; the background of the canvas without it. */
    ground?: string;
    scale?: number;
    /* Hears the size of a PNG in pixels before a canvas of it is made, and throws for one that is too large. */
    fits?: (width: number, height: number) => void;
}

/* The diagram in the colors of the theme it is exported from, through the painter the daemon uses too. */
export function diagramSvg(store: DiagramSource): string {
    const { content, layout } = store.getState();
    return paintDiagramSvg({ content, layout });
}

export function paintDiagramSvg({ content, layout, scope, ground }: DiagramPicture): string {
    return toSvg(content, {
        layout,
        palette: readPalette(scope),
        paper: readPaper(scope),
        background: ground ?? readCanvasBackground(scope),
        font: readFontStacks(scope).sans
    });
}

/* The SVG drawn onto a canvas: one painter for both formats, so a PNG never differs from the SVG. */
export function diagramPng(store: DiagramSource): Promise<Blob | null> {
    const { content, layout } = store.getState();
    return paintDiagramPng({ content, layout });
}

export async function paintDiagramPng(picture: DiagramPicture): Promise<Blob | null> {
    const scale = picture.scale ?? PNG_SCALE;
    // An `<img>` reaches no font of the page, so the picture brings its own.
    const named = paintDiagramSvg(picture);
    const svg = await embedSvgFonts(named);
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    try {
        const image = new Image();
        image.src = url;
        await image.decode();
        const width = Math.ceil(image.naturalWidth * scale);
        const height = Math.ceil(image.naturalHeight * scale);
        picture.fits?.(width, height);
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
            return null;
        }
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        if (svg !== named) {
            await new Promise((resolve) => setTimeout(resolve, FONTS_MS));
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        }
        return await new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), 'image/png'));
    } finally {
        URL.revokeObjectURL(url);
    }
}

export function diagramJsonPath(viewId: string): string | null {
    const folder = useProject.getState().current?.folder ?? null;

    if (folder === null) {
        return null;
    }

    const home = useDocument.getState().shared.includes(viewId) ? PROJECT_DIR : `${PROJECT_DIR}/${PRIVATE_DIR}`;

    return absoluteOf(folder, `${home}/${DIAGRAMS_DIR}/${encodeURIComponent(viewId)}.json`);
}
