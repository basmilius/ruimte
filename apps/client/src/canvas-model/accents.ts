import { tintStyle } from '@adecore/ui';
import { NODE_ACCENT_COLORS, NODE_ACCENT_NAMES, type NodeAccent, type NotePaper } from '@ruimte/contracts';
import i18next from 'i18next';
import type { CSSProperties } from 'react';
import { luminanceOf } from '@/canvas-model/contrast';

export type AccentId = NodeAccent;

export const NODE_ACCENTS: readonly { id: AccentId; color: string }[] = NODE_ACCENT_NAMES.map((id) => ({ id, color: NODE_ACCENT_COLORS[id] }));

/* Asked for at draw time: this module loads before i18next has words, so a name taken at import would keep the first language. */
export function accentLabel(id: AccentId): string {
    return i18next.t(`canvas:accents.${id}`);
}

/* The five a settings row shows in the open, blue (the one Ruimte carries) first and the others
   spread around the wheel. The rest sits behind the overflow beside them, which wears the accent
   itself once one is picked. */
export const FEATURED_ACCENTS: readonly AccentId[] = ['blue', 'orange', 'lime', 'indigo', 'pink'];

export function accentColor(id: string | null | undefined): string | undefined {
    return NODE_ACCENTS.find((entry) => entry.id === id)?.color;
}

/* What a line drawn on a canvas is stroked with: an accent as itself, and ink, muted and accent as the theme's. */
export function lineStroke(stroke: string): string {
    return accentColor(stroke) ?? (stroke === 'accent' ? 'var(--accent)' : stroke === 'muted' ? 'var(--text-muted)' : 'var(--text)');
}

/*
 * A line to what a node draws beside itself (`DerivedSet.tsx`): about half the weight of a line a person
 * drew. Solid, mixed into the canvas ground rather than made transparent, or the branches where the
 * lines run over one another stack up into a brighter trunk.
 */
export const QUIET_EDGE_LINE = 'color-mix(in srgb, var(--edge-line) 55%, var(--canvas-bg))';

/* The divider under a tinted header, in the plain border's weight, an alpha over the tint: any of the color stacks on it and outshines the
   frame's edge. From `--border-strong`, since the header sets `--border` itself for what stands in it (`tintStyle`). */
const HEADER_BORDER = 'color-mix(in srgb, var(--border-strong) 50%, transparent)';

/*
 * How a node wears its accent quietly (`NodeFrame.tsx`), and the cards drawn beside it with it, whatever the strength of
 * the node: a tint at the accent's own hue. A mix with the surface would gray it on a theme whose surfaces have a hue of
 * their own. `light-dark()` follows the `color-scheme` of the theme block it stands in.
 */
export function accentShades(accent: string): { frameBorder: string; header: string; headerBorder: string; hover: string; line: string } {
    const header = `light-dark(oklch(from ${accent} 0.925 min(c * 0.35, 0.05) h), oklch(from ${accent} 0.33 min(c * 0.5, 0.075) h))`;
    return {
        // A line it draws to what it owns: its color, dimmed toward the quiet neutral line so it stays quieter than the node.
        line: `color-mix(in srgb, ${accent} 20%, ${QUIET_EDGE_LINE})`,
        frameBorder: `light-dark(oklch(from ${accent} 0.76 min(c * 0.6, 0.1) h), oklch(from ${accent} 0.5 min(c * 0.6, 0.11) h))`,
        header,
        headerBorder: HEADER_BORDER,
        // A button's hover in a colored header is a deeper shade of that color, not the gray of a plain surface.
        hover: `color-mix(in oklab, ${accent} 18%, ${header})`
    };
}

/* A colored header, with its buttons' hover and its separators in a shade of the same color. */
export function accentHeaderStyle(accent: string): CSSProperties {
    const shades = accentShades(accent);
    return { backgroundColor: shades.header, borderColor: shades.headerBorder, ...tintStyle(accent), '--surface-hover': shades.hover } as CSSProperties;
}

/* The two inks a filled accent is read in. A little off black, and as far as sky allows with 4.5:1 left. */
const LIGHT_INK = '#ffffff';
const DARK_INK = '#0f0f12';

/* Which ink reads best on an accent as a fill, so it is the same in every theme. */
export function accentInk(accent: string): string {
    return luminanceOf(accent) < 0.2 ? LIGHT_INK : DARK_INK;
}

/* The color of the frame of a bold node, which `.node-bold` in `styles.css` draws. */
export function boldFrameStyle(accent: string): CSSProperties {
    return { '--node-accent': accent } as CSSProperties;
}

/*
 * The header of a bold node, filled with the accent. It is a small theme of its own, since whatever a feature or an
 * extension stands in it draws in the tokens: text and marks take the ink, and every ground is a step of the accent away
 * from the ink, so a hover or a field never costs contrast. A sign in a color of its own stands on a plate instead
 * (`HeaderPlate`), which sets the tokens of the theme again.
 */
export function boldHeaderStyle(accent: string): CSSProperties {
    const ink = accentInk(accent);
    const away = ink === LIGHT_INK ? '#000000' : '#ffffff';
    const inked = (share: number): string => `color-mix(in srgb, ${ink} ${share}%, ${accent})`;
    const ground = (share: number): string => `color-mix(in srgb, ${away} ${share}%, ${accent})`;
    return {
        backgroundColor: accent,
        borderColor: accent,
        '--text': ink,
        '--text-muted': inked(80),
        '--text-faint': inked(60),
        '--surface': accent,
        '--surface-raised': ground(28),
        '--surface-sunken': ground(12),
        '--surface-idle': ground(12),
        '--surface-hover': ground(18),
        '--surface-active': ground(28),
        '--field': ground(28),
        '--field-border': inked(40),
        '--border': inked(30),
        '--border-strong': inked(40),
        '--accent-on-surface': ink,
        '--status-running': ink,
        '--status-needs-you': ink,
        '--status-idle': ink,
        '--status-error': ink
    } as CSSProperties;
}

/* Spelled out whole so Tailwind sees every class; each is a token in styles.css with a light and a dark value. */
const PAPER_CLASSES: Record<NotePaper, string> = {
    red: 'bg-paper-red',
    orange: 'bg-paper-orange',
    amber: 'bg-paper-amber',
    yellow: 'bg-paper-yellow',
    lime: 'bg-paper-lime',
    green: 'bg-paper-green',
    emerald: 'bg-paper-emerald',
    teal: 'bg-paper-teal',
    cyan: 'bg-paper-cyan',
    sky: 'bg-paper-sky',
    blue: 'bg-paper-blue',
    indigo: 'bg-paper-indigo',
    violet: 'bg-paper-violet',
    purple: 'bg-paper-purple',
    fuchsia: 'bg-paper-fuchsia',
    pink: 'bg-paper-pink',
    rose: 'bg-paper-rose',
    neutral: 'bg-paper-neutral'
};

/*
 * What a note is painted with, in the theme it stands in: a colored paper is its color over the raised surface, and the
 * neutral one a sheet of its own. A PNG of a note wears the same.
 */
export function notePaperFill(paper: NotePaper | null): string {
    const color = accentColor(paper ?? 'yellow');

    return color === undefined ? 'var(--paper-neutral)' : `color-mix(in srgb, ${color} 20%, var(--surface-raised))`;
}

/* The edge of a colored note, a step deeper into the color than its paper. */
export function notePaperBorder(color: string): string {
    return `color-mix(in srgb, ${color} 45%, var(--border))`;
}

/* The header of a colored note: the note is its color all over, so a hover is a shade of it over the paper rather than over a surface. */
export function noteHeaderStyle(color: string): CSSProperties {
    return { borderColor: HEADER_BORDER, ...tintStyle(color, 'transparent') };
}

export function notePaperClass(paper: NotePaper | null): string {
    return PAPER_CLASSES[paper ?? 'yellow'];
}
