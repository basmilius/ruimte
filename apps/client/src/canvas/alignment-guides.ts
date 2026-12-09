import type { ProjectCanvasLine } from '@ruimte/contracts';
import { overlapSpan, unionOf, type Rect } from '@/canvas-model/math';

export type GuideGesture =
    | { kind: 'move'; moved: boolean }
    | { kind: 'resize'; nodeId: string; selection: Readonly<Record<string, Rect>> | null }
    | { kind: 'text-resize'; textId: string }
    | { kind: 'pan' | 'box' | 'gap' | 'link' | 'card-resize' };

export interface LineDraftChannel {
    get(): ProjectCanvasLine | null;
    set(line: ProjectCanvasLine | null): void;
    subscribe(listener: () => void): () => void;
}

export function createLineDraftChannel(): LineDraftChannel {
    let current: ProjectCanvasLine | null = null;
    const listeners = new Set<() => void>();

    return {
        get: () => current,
        set(line) {
            if (line === current) {
                return;
            }

            current = line;

            for (const listener of listeners) {
                listener();
            }
        },
        subscribe(listener) {
            listeners.add(listener);

            return () => {
                listeners.delete(listener);
            };
        }
    };
}

const EPSILON = 0.001;

export interface AlignmentGuide {
    axis: 'x' | 'y';
    position: number;
    start: number;
    end: number;
}

function recordGuide(guides: Map<string, AlignmentGuide>, axis: 'x' | 'y', position: number, crossStart: number, crossEnd: number): void {
    const key = `${axis}:${position.toFixed(3)}`;
    const existing = guides.get(key);

    guides.set(key, {
        axis,
        position,
        start: Math.min(crossStart, existing?.start ?? Infinity),
        end: Math.max(crossEnd, existing?.end ?? -Infinity)
    });
}

function matchesAny(position: number, a: number, b: number, c: number): boolean {
    return Math.abs(position - a) < EPSILON || Math.abs(position - b) < EPSILON || Math.abs(position - c) < EPSILON;
}

export function alignmentGuides(moving: readonly Rect[], stationary: readonly Rect[]): AlignmentGuide[] {
    const guides = new Map<string, AlignmentGuide>();

    for (const rect of moving) {
        const rx0 = rect.x;
        const rx1 = rect.x + rect.w * 0.5;
        const rx2 = rect.x + rect.w;
        const ry0 = rect.y;
        const ry1 = rect.y + rect.h * 0.5;
        const ry2 = rect.y + rect.h;

        for (const other of stationary) {
            const ox0 = other.x;
            const ox1 = other.x + other.w * 0.5;
            const ox2 = other.x + other.w;
            const oy0 = other.y;
            const oy1 = other.y + other.h * 0.5;
            const oy2 = other.y + other.h;
            const yStart = Math.min(ry0, oy0);
            const yEnd = Math.max(ry2, oy2);

            if (matchesAny(rx0, ox0, ox1, ox2)) {
                recordGuide(guides, 'x', rx0, yStart, yEnd);
            }

            if (matchesAny(rx1, ox0, ox1, ox2)) {
                recordGuide(guides, 'x', rx1, yStart, yEnd);
            }

            if (matchesAny(rx2, ox0, ox1, ox2)) {
                recordGuide(guides, 'x', rx2, yStart, yEnd);
            }

            const xStart = Math.min(rx0, ox0);
            const xEnd = Math.max(rx2, ox2);

            if (matchesAny(ry0, oy0, oy1, oy2)) {
                recordGuide(guides, 'y', ry0, xStart, xEnd);
            }

            if (matchesAny(ry1, oy0, oy1, oy2)) {
                recordGuide(guides, 'y', ry1, xStart, xEnd);
            }

            if (matchesAny(ry2, oy0, oy1, oy2)) {
                recordGuide(guides, 'y', ry2, xStart, xEnd);
            }
        }
    }

    return [...guides.values()];
}

export interface GapGuide {
    axis: 'x' | 'y';
    start: number;
    end: number;
    /* Where the line runs on the other axis: the middle of the stretch both nodes cover. */
    position: number;
    equal: boolean;
}

type Gap = Omit<GapGuide, 'equal'>;

interface IndexedGap extends Gap {
    readonly index: number;
}

export interface StationaryGaps {
    readonly x: ReadonlyMap<number, readonly IndexedGap[]>;
    readonly y: ReadonlyMap<number, readonly IndexedGap[]>;
}

/* What the label shows, so two gaps are equal exactly when they read the same. */
function measure(gap: Gap): number {
    return Math.round(gap.end - gap.start);
}

/* A neighbor that touches still stands in the way, so it answers with no gap rather than letting a node further out through. */
function nearestGap(rect: Rect, others: readonly Rect[], axis: 'x' | 'y', direction: 1 | -1): Gap | null {
    const size = axis === 'x' ? 'w' : 'h';
    const cross = axis === 'x' ? 'y' : 'x';
    const crossSize = axis === 'x' ? 'h' : 'w';
    let best: Gap | null = null;

    for (const other of others) {
        if (other === rect) {
            continue;
        }

        const overlap = overlapSpan(rect[cross], rect[crossSize], other[cross], other[crossSize]);

        if (!overlap) {
            continue;
        }

        const start = direction > 0 ? rect[axis] + rect[size] : other[axis] + other[size];
        const end = direction > 0 ? other[axis] : rect[axis];

        if (end - start < -EPSILON || (best && end - start >= best.end - best.start)) {
            continue;
        }

        best = { axis, start, end, position: (overlap.low + overlap.high) / 2 };
    }

    return best && measure(best) > 0 ? best : null;
}

/** Precomputes stationary-to-stationary gap intervals indexed by axis and rounded distance. */
export function stationaryGaps(stationary: readonly Rect[]): StationaryGaps {
    const x = new Map<number, IndexedGap[]>();
    const y = new Map<number, IndexedGap[]>();
    let index = 0;

    for (const rect of stationary) {
        for (const axis of ['x', 'y'] as const) {
            const gap = nearestGap(rect, stationary, axis, 1);

            if (!gap) {
                continue;
            }

            const size = measure(gap);
            const bucket = axis === 'x' ? x : y;
            const list = bucket.get(size);
            const entry: IndexedGap = { ...gap, index: index++ };

            if (list) {
                list.push(entry);
            } else {
                bucket.set(size, [entry]);
            }
        }
    }

    return { x, y };
}

/*
 * What moves counts as one block. A gap that reads the same as another on its axis lights up with
 * it: the block's opposite gap, or a gap between two stationary neighbors, which is then drawn too.
 */
export function gapGuides(moving: readonly Rect[], stationary: readonly Rect[], cached?: StationaryGaps): GapGuide[] {
    const block = unionOf(moving);

    if (!block) {
        return [];
    }

    const own: Gap[] = [];

    for (const axis of ['x', 'y'] as const) {
        for (const direction of [-1, 1] as const) {
            const gap = nearestGap(block, stationary, axis, direction);

            if (gap) {
                own.push(gap);
            }
        }
    }

    if (own.length === 0) {
        return [];
    }

    const between = cached ?? stationaryGaps(stationary);
    const result: GapGuide[] = [];
    const matchedX = new Set<number>();
    const matchedY = new Set<number>();

    for (let i = 0; i < own.length; i++) {
        const gap = own[i]!;
        const size = measure(gap);
        const byAxis = gap.axis === 'x' ? between.x : between.y;
        const hitsBetween = byAxis.has(size);
        let hitsOwn = false;

        for (let j = 0; j < own.length; j++) {
            if (j !== i && own[j]!.axis === gap.axis && measure(own[j]!) === size) {
                hitsOwn = true;
                break;
            }
        }

        if (hitsBetween) {
            if (gap.axis === 'x') {
                matchedX.add(size);
            } else {
                matchedY.add(size);
            }
        }

        result.push({ ...gap, equal: hitsOwn || hitsBetween });
    }

    if (matchedX.size === 0 && matchedY.size === 0) {
        return result;
    }

    const matched: IndexedGap[] = [];

    for (const size of matchedX) {
        const list = between.x.get(size);

        if (list) {
            matched.push(...list);
        }
    }

    for (const size of matchedY) {
        const list = between.y.get(size);

        if (list) {
            matched.push(...list);
        }
    }

    if (matched.length > 1) {
        matched.sort((first, second) => first.index - second.index);
    }

    for (const { axis, start, end, position } of matched) {
        result.push({ axis, start, end, position, equal: true });
    }

    return result;
}
