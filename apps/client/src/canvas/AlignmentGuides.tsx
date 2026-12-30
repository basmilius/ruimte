import { formatNumber } from '@adecore/ui/format';
import type { ProjectCanvasLine } from '@ruimte/contracts';
import clsx from 'clsx';
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { lineBounds } from '@/canvas-model/line-geometry';
import { toWorld, type Rect } from '@/canvas-model/math';
import { alignmentGuides, alignmentsOf, gapGuides, stationaryGaps, type AlignmentGuide, type GapGuide, type StationaryGaps } from '@/canvas/alignment-guides';
import { carriedByGroups, useCanvas, useCanvasCamera, useCanvasStore, type CanvasNode, type CanvasState, type TextElement } from '@/state/canvas';
import { haptic } from '@/state/haptics';

const TICK = 4;

/* What the guides need of the gesture the canvas runs, so they know none of its kinds. */
export interface GuidedGesture {
    /* Whether this gesture draws guides at all: a pan or a press that has not moved yet does not. */
    readonly guides: boolean;

    /* What it moves or resizes; null for the selection. */
    readonly ids: string[] | null;

    /* Whether what the groups among them hold goes along. */
    readonly carries: boolean;
}

interface StationaryCache {
    readonly excludedKey: string;
    readonly hidden: ReadonlySet<string>;
    readonly totalNodes: number;
    readonly totalLines: number;
    readonly totalTexts: number;
    readonly nodesRef: Readonly<Record<string, CanvasNode>>;
    readonly linesRef: Readonly<Record<string, ProjectCanvasLine>>;
    readonly textsRef: Readonly<Record<string, TextElement>>;
    readonly stationaryNodes: readonly (readonly [string, CanvasNode])[];
    readonly stationaryLines: readonly (readonly [string, ProjectCanvasLine])[];
    readonly stationaryTexts: readonly (readonly [string, TextElement])[];
    readonly rects: readonly Rect[];
    readonly gaps: StationaryGaps;
}

function sameGuides(first: readonly AlignmentGuide[], second: readonly AlignmentGuide[]): boolean {
    if (first.length !== second.length) {
        return false;
    }

    for (let i = 0; i < first.length; i++) {
        const left = first[i]!;
        const right = second[i]!;

        if (left.axis !== right.axis || left.position !== right.position || left.start !== right.start || left.end !== right.end) {
            return false;
        }
    }

    return true;
}

function sameGaps(first: readonly GapGuide[], second: readonly GapGuide[]): boolean {
    return sameGuides(first, second) && first.every((gap, i) => gap.equal === second[i]!.equal);
}

function cacheValid(cache: StationaryCache, state: Pick<CanvasState, 'nodes' | 'lines' | 'texts' | 'hidden'>, excludedKey: string): boolean {
    if (cache.excludedKey !== excludedKey || cache.hidden !== state.hidden) {
        return false;
    }

    if (cache.nodesRef !== state.nodes) {
        if (Object.keys(state.nodes).length !== cache.totalNodes) {
            return false;
        }

        for (const [id, node] of cache.stationaryNodes) {
            if (state.nodes[id] !== node) {
                return false;
            }
        }
    }

    if (cache.linesRef !== state.lines) {
        if (Object.keys(state.lines).length !== cache.totalLines) {
            return false;
        }

        for (const [id, line] of cache.stationaryLines) {
            if (state.lines[id] !== line) {
                return false;
            }
        }
    }

    if (cache.textsRef !== state.texts) {
        if (Object.keys(state.texts).length !== cache.totalTexts) {
            return false;
        }

        for (const [id, text] of cache.stationaryTexts) {
            if (state.texts[id] !== text) {
                return false;
            }
        }
    }

    return true;
}

/*
 * Subscribes to geometry only while a gesture is running, so idle renders, clicks and pans never
 * compute guides or measure text elements.
 */
export function AlignmentGuides<TGesture>({
    rootRef,
    gestureRef,
    guidedBy,
    lineDraft
}: {
    rootRef: RefObject<HTMLDivElement | null>;
    gestureRef: RefObject<TGesture | null>;
    guidedBy(gesture: TGesture): GuidedGesture;
    lineDraft: ProjectCanvasLine | null;
}) {
    const gesturing = useCanvas((s) => s.gesturing && s.gapMove === null);

    if (!gesturing) {
        return null;
    }

    return <ActiveAlignmentGuides rootRef={rootRef} gestureRef={gestureRef} guidedBy={guidedBy} lineDraft={lineDraft} />;
}

function ActiveAlignmentGuides<TGesture>({
    rootRef,
    gestureRef,
    guidedBy,
    lineDraft: draft
}: {
    rootRef: RefObject<HTMLDivElement | null>;
    gestureRef: RefObject<TGesture | null>;
    guidedBy(gesture: TGesture): GuidedGesture;
    lineDraft: ProjectCanvasLine | null;
}) {
    const canvasStore = useCanvasStore();
    const nodes = useCanvas((s) => s.nodes);
    const texts = useCanvas((s) => s.texts);
    const lines = useCanvas((s) => s.lines);
    const selection = useCanvas((s) => s.selection);
    const hidden = useCanvas((s) => s.hidden);
    const cacheRef = useRef<StationaryCache | null>(null);
    // Null until the gesture was measured once, since what already lined up when it began is nothing to feel.
    const alignedRef = useRef<ReadonlySet<string> | null>(null);
    const [guides, setGuides] = useState<AlignmentGuide[]>([]);
    const [gaps, setGaps] = useState<GapGuide[]>([]);

    useLayoutEffect(() => {
        const gesture = gestureRef.current === null ? null : guidedBy(gestureRef.current);
        const state = canvasStore.getState();
        const native = gesture?.guides === true;
        const lineMove = gesture === null && state.gesturing && selection.some((id) => state.lines[id] !== undefined);

        if (!native && !lineMove && draft === null) {
            cacheRef.current = null;
            alignedRef.current = null;
            setGuides((before) => (before.length === 0 ? before : []));
            setGaps((before) => (before.length === 0 ? before : []));

            return;
        }

        const root = rootRef.current;

        if (!root) {
            return;
        }

        const movingGroups = gesture?.carries === true || lineMove;
        const ids = gesture?.ids ?? selection;
        const active = new Set(ids);
        const excluded = new Set([...ids, ...(movingGroups ? carriedByGroups(nodes, texts, ids, lines) : [])]);
        const excludedKey = [...excluded].sort().join('\n');
        let rootBounds: DOMRect | null = null;

        const measureText = (element: HTMLElement): Rect => {
            rootBounds ??= root.getBoundingClientRect();
            const rect = element.getBoundingClientRect();
            const origin = toWorld(state.camera, { x: rect.x - rootBounds.x, y: rect.y - rootBounds.y });

            return { ...origin, w: rect.width / state.camera.zoom, h: rect.height / state.camera.zoom };
        };

        let cache = cacheRef.current;

        if (cache === null || !cacheValid(cache, { nodes, lines, texts, hidden }, excludedKey)) {
            const stationaryNodes: [string, CanvasNode][] = [];
            const stationaryLines: [string, ProjectCanvasLine][] = [];
            const stationaryTexts: [string, TextElement][] = [];
            const rects: Rect[] = [];
            let totalNodes = 0;
            let totalLines = 0;
            let totalTexts = 0;

            for (const id in nodes) {
                if (!Object.hasOwn(nodes, id)) {
                    continue;
                }

                totalNodes++;

                if (!hidden.has(id) && !excluded.has(id)) {
                    const node = nodes[id]!;
                    stationaryNodes.push([id, node]);
                    rects.push(node);
                }
            }

            for (const id in lines) {
                if (!Object.hasOwn(lines, id)) {
                    continue;
                }

                totalLines++;

                if (!hidden.has(id) && !excluded.has(id)) {
                    const line = lines[id]!;
                    stationaryLines.push([id, line]);
                    rects.push(lineBounds(line));
                }
            }

            for (const id in texts) {
                if (!Object.hasOwn(texts, id)) {
                    continue;
                }

                totalTexts++;

                if (!hidden.has(id) && !excluded.has(id)) {
                    stationaryTexts.push([id, texts[id]!]);
                }
            }

            if (stationaryTexts.length > 0) {
                for (const element of root.querySelectorAll<HTMLElement>('[data-text-id]')) {
                    const id = element.dataset.textId!;

                    if (!excluded.has(id)) {
                        rects.push(measureText(element));
                    }
                }
            }

            cache = {
                excludedKey,
                hidden,
                totalNodes,
                totalLines,
                totalTexts,
                nodesRef: nodes,
                linesRef: lines,
                textsRef: texts,
                stationaryNodes,
                stationaryLines,
                stationaryTexts,
                rects,
                gaps: stationaryGaps(rects)
            };
            cacheRef.current = cache;
        }

        const moving: Rect[] = [];
        let hasActiveText = false;

        for (const id of active) {
            if (hidden.has(id)) {
                continue;
            }

            const node = nodes[id];

            if (node !== undefined) {
                moving.push(node);
                continue;
            }

            const line = lines[id];

            if (line !== undefined) {
                moving.push(lineBounds(line));
                continue;
            }

            if (texts[id] !== undefined) {
                hasActiveText = true;
            }
        }

        if (hasActiveText) {
            for (const element of root.querySelectorAll<HTMLElement>('[data-text-id]')) {
                if (active.has(element.dataset.textId!)) {
                    moving.push(measureText(element));
                }
            }
        }

        if (draft !== null) {
            moving.push(lineBounds(draft));
        }

        const nextGuides = alignmentGuides(moving, cache.rects);
        const nextGaps = gapGuides(moving, cache.rects, cache.gaps);
        const alignedBefore = alignedRef.current;
        const aligned = alignmentsOf(nextGuides, nextGaps);
        alignedRef.current = aligned;

        if (alignedBefore !== null && [...aligned].some((key) => !alignedBefore.has(key))) {
            haptic('alignment');
        }

        setGuides((before) => (sameGuides(before, nextGuides) ? before : nextGuides));
        setGaps((before) => (sameGaps(before, nextGaps) ? before : nextGaps));
    }, [canvasStore, draft, gestureRef, guidedBy, hidden, lines, nodes, rootRef, selection, texts]);

    return <AlignmentGuidesOverlay guides={guides} gaps={gaps} />;
}

/* Reads the camera itself, so a pan redraws the guides and not the canvas that places them. */
function AlignmentGuidesOverlay({ guides, gaps }: { guides: readonly AlignmentGuide[]; gaps: readonly GapGuide[] }) {
    const shown = guides.length > 0 || gaps.length > 0;
    const camera = useCanvasCamera((s) => (shown ? s.camera : null));

    if (camera === null) {
        return null;
    }

    const toScreen = (value: number, axis: 'x' | 'y'): number => value * camera.zoom + (axis === 'x' ? camera.x : camera.y);

    return (
        <div aria-hidden className="pointer-events-none absolute inset-0 z-10 overflow-hidden" data-alignment-guides>
            <svg className="absolute inset-0 h-full w-full">
                {guides.map((guide) => {
                    const vertical = guide.axis === 'x';
                    const cross = vertical ? 'y' : 'x';
                    const position = toScreen(guide.position, guide.axis);
                    const start = toScreen(guide.start, cross) - 8;
                    const end = toScreen(guide.end, cross) + 8;

                    return (
                        <line
                            key={`${guide.axis}:${guide.position}`}
                            className="text-accent"
                            x1={vertical ? position : start}
                            y1={vertical ? start : position}
                            x2={vertical ? position : end}
                            y2={vertical ? end : position}
                            stroke="currentColor"
                            strokeWidth={1}
                        />
                    );
                })}
                {gaps.map((gap) => {
                    const along = gap.axis === 'x';
                    const cross = along ? 'y' : 'x';
                    const position = toScreen(gap.position, cross);
                    const start = toScreen(gap.start, gap.axis);
                    const end = toScreen(gap.end, gap.axis);

                    return (
                        <g
                            key={`${gap.axis}:${gap.start}:${gap.end}:${gap.position}`}
                            className={gap.equal ? 'text-accent' : 'text-text-muted'}
                            fill="none"
                            stroke="currentColor"
                            strokeWidth={1}
                        >
                            <path d={along ? `M${start} ${position}H${end}` : `M${position} ${start}V${end}`} strokeDasharray="4 3" />
                            <path
                                d={
                                    along
                                        ? `M${start} ${position - TICK}V${position + TICK}M${end} ${position - TICK}V${position + TICK}`
                                        : `M${position - TICK} ${start}H${position + TICK}M${position - TICK} ${end}H${position + TICK}`
                                }
                            />
                        </g>
                    );
                })}
            </svg>
            {gaps.map((gap) => {
                const along = gap.axis === 'x';
                const middle = Math.round(toScreen((gap.start + gap.end) / 2, gap.axis));
                const position = Math.round(toScreen(gap.position, along ? 'y' : 'x'));

                return (
                    <span
                        key={`${gap.axis}:${gap.start}:${gap.end}:${gap.position}`}
                        className={clsx(
                            'absolute -translate-x-1/2 -translate-y-1/2 rounded-md px-1.5 font-mono text-xs tabular-nums shadow-float',
                            gap.equal ? 'bg-accent text-accent-text' : 'bg-surface-raised text-text-muted'
                        )}
                        style={{ left: along ? middle : position, top: along ? position : middle }}
                    >
                        {formatNumber(gap.end - gap.start)}
                    </span>
                );
            })}
        </div>
    );
}
