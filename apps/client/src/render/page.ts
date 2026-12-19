import type { ExtensionRenderPage, RenderMargins, RenderOrientation, RenderPaperSize } from '@ruimte/contracts';

/*
 * The measures of a rendered page: the stage lays its content out at the width this gives and the snapshot writes its
 * `@page` rule, which wins over the paper the shell's `printToPDF` is named, so the two never disagree on where a page
 * ends.
 */

export type PageOptions = ExtensionRenderPage;

const MM_PER_INCH = 25.4;

// CSS pixels per inch, which is what a browser lays out in and what `printToPDF` assumes.
const CSS_PX_PER_INCH = 96;

// Portrait, in millimeters: ISO 216 for the A sizes, and the US sizes from their inches.
const PAPER_MM: Readonly<Record<RenderPaperSize, { width: number; height: number }>> = {
    A4: { width: 210, height: 297 },
    A3: { width: 297, height: 420 },
    Letter: { width: 8.5 * MM_PER_INCH, height: 11 * MM_PER_INCH },
    Legal: { width: 8.5 * MM_PER_INCH, height: 14 * MM_PER_INCH }
};

// The same margin on every side, wide enough for a printer's unprintable edge.
export const DEFAULT_MARGIN_MM = 15;

export interface PageLayout {
    size: RenderPaperSize;
    orientation: RenderOrientation;
    margins: RenderMargins;
    widthMm: number;
    heightMm: number;
    marginMm: number;
    widthPx: number;
    heightPx: number;
    // Whole pixels, rounded down, so content laid out at this width never runs past the margin.
    contentWidthPx: number;
    contentHeightPx: number;
    // `@page` with the size and margin, and the content height as a custom property the print stylesheet scales a tall picture to.
    css: string;
}

function pxOf(mm: number): number {
    return (mm / MM_PER_INCH) * CSS_PX_PER_INCH;
}

function round(value: number): number {
    return Math.round(value * 1000) / 1000;
}

/* A4 portrait with the default margin unless the options say otherwise. */
export function pageLayout(options: PageOptions = {}): PageLayout {
    const size = options.size ?? 'A4';
    const orientation = options.orientation ?? 'portrait';
    const margins = options.margins ?? 'default';
    const portrait = PAPER_MM[size];
    const widthMm = orientation === 'portrait' ? portrait.width : portrait.height;
    const heightMm = orientation === 'portrait' ? portrait.height : portrait.width;
    const marginMm = margins === 'default' ? DEFAULT_MARGIN_MM : 0;
    const contentWidthPx = Math.floor(pxOf(widthMm - 2 * marginMm));
    const contentHeightPx = Math.floor(pxOf(heightMm - 2 * marginMm));

    return {
        size,
        orientation,
        margins,
        widthMm: round(widthMm),
        heightMm: round(heightMm),
        marginMm,
        widthPx: round(pxOf(widthMm)),
        heightPx: round(pxOf(heightMm)),
        contentWidthPx,
        contentHeightPx,
        css: `@page { size: ${round(widthMm)}mm ${round(heightMm)}mm; margin: ${marginMm}mm; }\n:root { --render-page-content-width: ${contentWidthPx}px; --render-page-content-height: ${contentHeightPx}px; }`
    };
}

/*
 * The table rows of a laid-out container that are taller than the content box of a page: a row never breaks and does not
 * shrink, so one of these would be cut off. A render reports them instead of printing a page that loses part of one.
 */
export function rowsTallerThanPage(container: Element, layout: Pick<PageLayout, 'contentHeightPx'>): Element[] {
    return [...container.querySelectorAll('tr')].filter((row) => row.getBoundingClientRect().height > layout.contentHeightPx);
}

/* Below this a table is too small to read, so its words break as well. */
const TABLE_MIN_SCALE = 0.5;

/*
 * A table wider than the text around it scrolls on screen, which a document cannot, so its last columns would fall off.
 * It is drawn smaller as a whole, never with its words broken, which would squeeze a short column beside a long one. A
 * table on a canvas stays as the frame around it shows it.
 */
export function fitTables(container: HTMLElement): void {
    for (const table of container.querySelectorAll('table')) {
        const room = table.parentElement?.clientWidth ?? 0;
        const width = table.scrollWidth;

        if (room === 0 || width <= room || table.closest('[data-scene]') !== null) {
            continue;
        }

        const scale = Math.max(TABLE_MIN_SCALE, Math.floor((room / width) * 100) / 100);

        table.style.setProperty('zoom', String(scale));

        if (room / width < TABLE_MIN_SCALE) {
            table.style.overflowWrap = 'anywhere';
        }
    }
}
