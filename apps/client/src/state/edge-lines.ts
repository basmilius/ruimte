import type { FixedSides } from '@/canvas-model/fixed-sides';
import type { Rect } from '@/canvas-model/math';
import type { Edge } from '@/state/canvas';

/*
 * Two agents that read each other are two edges, one each way, since the daemon reads the direction.
 * On screen they are one line with a head at both ends: two beziers on the same path read as one line
 * drawn badly.
 */
export interface EdgeLine {
    /* The edge the line is drawn from; its `from` is the tail and its `to` the head. */
    edge: Edge;
    back: Edge | null;
    /* Every edge this one line stands for: what a click selects and what a delete takes away. */
    ids: string[];
    /* What the line is called; the first name of the pair, since a person names the line and not a direction. */
    label: string | undefined;
}

function edgeLineOf(edge: Edge, back: Edge | null): EdgeLine {
    return { edge, back, ids: back === null ? [edge.id] : [edge.id, back.id], label: edge.label ?? back?.label };
}

export function edgeLines(edges: readonly Edge[]): EdgeLine[] {
    const lines: EdgeLine[] = [];
    const paired = new Set<string>();
    const directions = new Map<string, Map<string, { entries: Edge[]; next: number }>>();

    for (const edge of edges) {
        if (edge.from === edge.to) {
            continue;
        }

        let destinations = directions.get(edge.from);

        if (destinations === undefined) {
            destinations = new Map();
            directions.set(edge.from, destinations);
        }

        const queue = destinations.get(edge.to);

        if (queue === undefined) {
            destinations.set(edge.to, { entries: [edge], next: 0 });
        } else {
            queue.entries.push(edge);
        }
    }

    for (const edge of edges) {
        if (paired.has(edge.id)) {
            continue;
        }
        paired.add(edge.id);
        const reverse = directions.get(edge.to)?.get(edge.from);

        while (reverse !== undefined && reverse.next < reverse.entries.length && paired.has(reverse.entries[reverse.next]!.id)) {
            reverse.next++;
        }

        const back = reverse?.entries[reverse.next++] ?? null;
        if (back) {
            paired.add(back.id);
        }
        lines.push(edgeLineOf(edge, back));
    }
    return lines;
}

/*
 * Whether a line may still be drawn between these two: never onto itself, and never a second one the
 * same way round. The way back is a line of its own, since it is what makes the other end readable,
 * so a pair fills at two and a third line between the same two would only repeat a direction.
 */
export function canLink(edges: readonly Edge[], from: string, to: string): boolean {
    return from !== to && !edges.some((edge) => edge.from === from && edge.to === to);
}

/*
 * The ports a line is held to. Both directions of a pair are one line, and the one drawn back names
 * the same two ports the other way round.
 */
export function fixedSides(line: EdgeLine): FixedSides {
    return {
        fromSide: line.edge.fromSide ?? line.back?.toSide,
        toSide: line.edge.toSide ?? line.back?.fromSide
    };
}

/* What a glyph is estimated to take of the text's size, where there is no DOM to measure it. */
export const GLYPH_WIDTH = 0.55;

/* What a text's box adds to the width of its words. */
export const TEXT_PADDING = 8;

// Geometry outside the DOM estimates glyph widths; explicit line breaks and wrapping still count.
export function textRect(text: { x: number; y: number; size: number; text: string; maxWidth?: number }): Rect {
    const widths = text.text.split('\n').map((line) => line.length * text.size * GLYPH_WIDTH);
    const width = text.maxWidth ?? Math.max(40, ...widths.map((value) => value + TEXT_PADDING));
    const available = Math.max(1, width - TEXT_PADDING);
    const lines = widths.reduce((count, value) => count + Math.max(1, Math.ceil(value / available)), 0);
    return { x: text.x, y: text.y, w: width, h: lines * text.size * 1.25 + 4 };
}
