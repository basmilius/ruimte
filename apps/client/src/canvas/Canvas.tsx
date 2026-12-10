import { isInFloatingLayer, ContextMenu } from '@adecore/ui';
import type { ProjectCanvasLine } from '@ruimte/contracts';
import type { NodeSide } from '@ruimte/contracts';
import {
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
    useSyncExternalStore,
    type MouseEvent as ReactMouseEvent,
    type PointerEvent as ReactPointerEvent,
    type RefObject
} from 'react';
import { useShallow } from 'zustand/react/shallow';
import { createTextAction } from '@/action-port/person-actions';
import { editableGaps, gapOffsets, type EditableGap } from '@/canvas-model/editable-gaps';
import { lineBounds } from '@/canvas-model/line-geometry';
import { groundPlacement, snapToGrid, toWorld, type Camera, type Point, type Rect } from '@/canvas-model/math';
import { resizedSelection } from '@/canvas-model/selection-resize';
import { alignmentGuides, gapGuides, type AlignmentGuide, type GapGuide } from '@/canvas/alignment-guides';
import { AlignmentGuides } from '@/canvas/AlignmentGuides';
import { boxScreenRect, boxWorldRect, startBoxSelection, type BoxSelection } from '@/canvas/box-selection';
import { CanvasLineLayer, CanvasLineTool, CanvasLineToolbar } from '@/canvas/CanvasLines';
import { CanvasMenuPopup } from '@/canvas/CanvasMenu';
import { farNodeKey } from '@/canvas/culling';
import { DerivedCards } from '@/canvas/DerivedCards';
import { EdgeLayer } from '@/canvas/EdgeLayer';
import { EmptyCanvas } from '@/canvas/EmptyCanvas';
import { framePressHandsKeyboard } from '@/canvas/frame-press';
import { GapHandles } from '@/canvas/GapHandles';
import { registerGestureCancellation } from '@/canvas/gesture-cancel';
import { GroupHover } from '@/canvas/GroupHover';
import { Minimap } from '@/canvas/Minimap';
import { carrySelection } from '@/canvas/move-drop';
import { NodeFrame } from '@/canvas/NodeFrame';
import { notePointer } from '@/canvas/pointer';
import { PortHints } from '@/canvas/PortHints';
import { resizedRect } from '@/canvas/resize';
import { ResizeHandles } from '@/canvas/ResizeHandles';
import { resizedText } from '@/canvas/text-resize';
import { TextElementView } from '@/canvas/TextElementView';
import { TextToolbar } from '@/canvas/TextToolbar';
import { CanvasLayers, NodeLayers } from '@/extensions/ContributedSlots';
import { SelectionBar } from '@/extensions/SlotSurfaces';
import { pinScroll } from '@/layout/pin-scroll';
import { showFileOnCanvas } from '@/project/views';
import { carriedByGroups, isNodeActive, maximizedNodeOf, useCanvas, useCanvasCamera, useCanvasStore, type CanvasState } from '@/state/canvas';
import { useEndpointId } from '@/state/current-endpoint';
import { canLink } from '@/state/edge-lines';
import { gapFrames } from '@/state/element-frames';
import { defaultNodeSize } from '@/state/node-size';
import { carriesFiles, carriesPaths, dropEffectFor, dropPoints, droppedPaths } from '@/surface/canvas/drop';
import { finderPaths } from '@/surface/canvas/finder-drop';
import { isGapModifierDown, subscribeGapModifier } from '@/surface/canvas/gap-modifier';
import { cardHolds, derivedCardOf, derivedOwnerOf } from '@/surface/canvas/node-body';
import { isSpaceDown, subscribeSpacePan } from '@/surface/canvas/space-pan';
import { stackingOrder } from '@/surface/canvas/stacking';
import { useWheelCamera } from '@/surface/canvas/use-wheel-camera';
import { CellOverlay } from '@/surface/CellOverlay';
import { gridTakesPath } from '@/surface/view-drag';

type Gesture =
    | { kind: 'pan'; last: Point }
    | ({ kind: 'box' } & BoxSelection)
    /* `future` is the redo history as the first move found it, which that move emptied and a drag that leaves the canvas puts back. */
    | { kind: 'move'; start: Point; applied: Point; moved: boolean; future: CanvasState['future'] }
    | { kind: 'gap'; gap: EditableGap; start: Point; moved: boolean }
    | { kind: 'text-resize'; textId: string; start: Point; x: number; width: number; side: 'left' | 'right'; moved: boolean }
    | { kind: 'link'; from: string; fromSide?: NodeSide }
    | {
          kind: 'resize';
          nodeId: string;
          edge: string;
          start: Point;
          rect: Rect;
          /* The selected nodes as they stood when the handle went down, the dragged one included; null when it resizes alone. */
          selection: Record<string, Rect> | null;
      }
    /* A card beside a node (`derivedCards`): its size goes back to the card, never into the nodes. */
    | { kind: 'card-resize'; cardId: string; edge: string; start: Point; rect: Rect };

/*
 * The nodes one handle resizes together, as they stand now: every selected node when the handle is on
 * one of them and at least two remain. Groups, texts and lines in the selection stay out. So does
 * everything while moving is locked, since keeping the room between nodes moves them.
 */
function resizedTogether(state: Pick<CanvasState, 'nodes' | 'selection' | 'locks'>, nodeId: string): Record<string, Rect> | null {
    if (state.locks.move || state.nodes[nodeId]?.kind === 'group' || !state.selection.includes(nodeId)) {
        return null;
    }

    const rects = Object.fromEntries(
        state.selection.flatMap((id) => {
            const node = state.nodes[id];

            return node === undefined || node.kind === 'group' ? [] : [[id, { x: node.x, y: node.y, w: node.w, h: node.h }] as const];
        })
    );

    return Object.keys(rects).length < 2 ? null : rects;
}

/* World units between two files dropped at once: a node's own width and a gutter, so the second one
   stands beside the first instead of over it. */
function dropStep(): number {
    return defaultNodeSize('file').w + 24;
}

/*
 * What a line being drawn would land on: whatever the canvas shows under the pointer. The pointer is
 * captured by the canvas during a drag, so the element under it is looked up rather than read off
 * the event.
 */
function linkTargetUnder(clientX: number, clientY: number): { id: string; side?: NodeSide } | null {
    /* Everything under the pointer, not only the top one: a line drawn across another line must not
       lose the node it is over to the line's own hit area. */
    for (const element of document.elementsFromPoint(clientX, clientY)) {
        const port = element.closest<HTMLElement>('[data-port]');
        if (port?.dataset.port) {
            return { id: port.dataset.port, side: port.dataset.portSide as NodeSide | undefined };
        }
        const node = element.closest<HTMLElement>('[data-node-id]')?.dataset.nodeId;
        if (node) {
            return { id: node };
        }
    }
    return null;
}

function linkTargetAt(state: CanvasState, from: string, clientX: number, clientY: number): string | null {
    const id = linkTargetUnder(clientX, clientY)?.id ?? null;
    // A target that would take no line says nothing either.
    return id !== null && state.nodes[id]?.collapsed !== true && canLink(state.edges, from, id) ? id : null;
}

function blurActive(): void {
    return (document.activeElement as HTMLElement | null)?.blur();
}

type PointerCapture = { element: HTMLElement; pointerId: number };

/* Where a press began and whether its node had the keyboard then, read again by the double-click it may start. */
type Press = { nodeId: string | null; active: boolean; group: boolean; header: boolean };

/* Parts of a node that keep their own double-click: a control or a port answers its own press, and a drawing or diagram opens its view. */
const OWN_DOUBLE_CLICK = 'button, input, select, [data-port], [data-opens-view]';

/*
 * A double-click whose first press found the header of a node without the keyboard zooms to that node, wherever
 * on the header but `OWN_DOUBLE_CLICK`, its title too: that press hands the keyboard to the body, which would take it from a
 * rename field. The body keeps its own double-click, so a word in a terminal or an editor still selects. The first press is
 * the one that counts, since by the second the node has the keyboard already.
 */
function zoomPressOf(presses: [Press | null, Press | null], target: HTMLElement): string | null {
    const [first, second] = presses;
    // A group never takes the keyboard, so it would always zoom: its title renames on a double-click instead.
    if (
        first === null ||
        first.nodeId === null ||
        !first.header ||
        first.active ||
        first.group ||
        second?.nodeId !== first.nodeId ||
        target.closest(OWN_DOUBLE_CLICK)
    ) {
        return null;
    }
    return first.nodeId;
}

function releaseCapture(captureRef: RefObject<PointerCapture | null>): void {
    const capture = captureRef.current;
    captureRef.current = null;
    if (capture?.element.hasPointerCapture(capture.pointerId)) {
        capture.element.releasePointerCapture(capture.pointerId);
    }
}

/* Shift on an item already selected takes it out again, which ends the press there. */
function selectPressed(s: CanvasState, id: string, additive: boolean): boolean {
    if (!s.selection.includes(id)) {
        s.select([id], additive);
        return false;
    }
    if (additive) {
        s.select(s.selection.filter((selected) => selected !== id));
        return true;
    }
    return false;
}

export function Canvas() {
    /* The editor of this cell. Everything below a render (an effect, a gesture, a menu) goes through
       it, because the cell this canvas is drawn in is not always the cell that has the focus. */
    const canvasStore = useCanvasStore();
    const rootRef = useRef<HTMLDivElement>(null);
    const worldRef = useRef<HTMLDivElement>(null);
    const gestureRef = useRef<Gesture | null>(null);
    const captureRef = useRef<PointerCapture | null>(null);
    // The last two presses, so a double-click knows where its first one began.
    const pressesRef = useRef<[Press | null, Press | null]>([null, null]);
    const wheelPanning = useRef(false);
    const spaceDown = useSyncExternalStore(subscribeSpacePan, isSpaceDown, () => false);
    const altDown = useSyncExternalStore(subscribeGapModifier, isGapModifierDown, () => false);
    const [gapEdit, setGapEdit] = useState<EditableGap[] | null>(null);
    const [guides, setGuides] = useState<AlignmentGuide[]>([]);
    const [gaps, setGaps] = useState<GapGuide[]>([]);
    const [lineDraft, setLineDraft] = useState<ProjectCanvasLine | null>(null);
    const [box, setBox] = useState<Rect | null>(null);
    const [activeGesture, setActiveGesture] = useState<Gesture['kind'] | null>(null);
    /* A drag carrying files is hanging over the canvas, which the border says so nobody has to
       guess whether letting go here does anything. */
    const [dropping, setDropping] = useState(false);
    const endpointId = useEndpointId();
    // Where the last right-click landed, in world units, so the menu's "add here" knows where.
    const menuPoint = useRef<Point>({ x: 0, y: 0 });

    const { order, texts, locks, aiming } = useCanvas(
        useShallow((s) => ({
            order: s.order,
            texts: s.texts,
            locks: s.locks,
            aiming: s.linkDraft?.aiming === true
        }))
    );
    const textIds = Object.keys(texts);
    const lineTool = useCanvas((s) => s.lineTool);
    const lines = useCanvas((s) => s.lines);
    const nodes = useCanvas((s) => s.nodes);
    const selection = useCanvas((s) => s.selection);
    const hidden = useCanvas((s) => s.hidden);
    const gesturing = useCanvas((s) => s.gesturing);
    const frames = gapFrames({ nodes, lines, hidden });
    const editable = gapEdit ?? (!altDown || activeGesture !== null || gesturing ? [] : editableGaps(Object.values(frames), selection));
    /* A fixed DOM order with a z-index, since moving an element takes the keyboard from a body a click
       just landed in. A note or a file far from sight is not drawn at all (`farNodeKey`). */
    const far = useCanvasCamera(farNodeKey);
    const farIds = new Set(far === '' ? [] : far.split('\n'));
    const drawIds = order.filter((id) => !farIds.has(id)).sort();
    const stacking = stackingOrder(nodes, order);
    const groupCount = order.filter((id) => nodes[id]?.kind === 'group').length;
    const maximizedId = useCanvas(maximizedNodeOf);

    useLayoutEffect(() => {
        const gesture = gestureRef.current;
        const state = canvasStore.getState();
        const native = gesture && ((gesture.kind === 'move' && gesture.moved) || gesture.kind === 'resize' || gesture.kind === 'text-resize');
        const lineMove = !gesture && gesturing && selection.some((id) => state.lines[id] !== undefined);
        if (!native && !lineMove && lineDraft === null) {
            // The same empty list when there was nothing, since a new one renders the canvas once more.
            setGuides((before) => (before.length === 0 ? before : []));
            setGaps((before) => (before.length === 0 ? before : []));
            return;
        }
        const movingGroups = gesture?.kind === 'move' || lineMove;
        const ids =
            gesture?.kind === 'resize'
                ? gesture.selection === null
                    ? [gesture.nodeId]
                    : Object.keys(gesture.selection)
                : gesture?.kind === 'text-resize'
                  ? [gesture.textId]
                  : selection;
        const active = new Set(ids);
        const excluded = new Set([...ids, ...(movingGroups ? carriedByGroups(state.nodes, state.texts, ids, state.lines) : [])]);
        const moving: Rect[] = [];
        const stationary: Rect[] = [];
        for (const [id, frame] of Object.entries(gapFrames(state))) {
            if (active.has(id)) {
                moving.push(frame);
            } else if (!excluded.has(id)) {
                stationary.push(frame);
            }
        }
        if (lineDraft !== null) {
            moving.push(lineBounds(lineDraft));
        }
        const root = rootRef.current!;
        const bounds = root.getBoundingClientRect();
        for (const element of root.querySelectorAll<HTMLElement>('[data-text-id]')) {
            const id = element.dataset.textId!;
            if (excluded.has(id) && !active.has(id)) {
                continue;
            }
            const rect = element.getBoundingClientRect();
            const origin = toWorld(state.camera, { x: rect.x - bounds.x, y: rect.y - bounds.y });
            const measured = { ...origin, w: rect.width / state.camera.zoom, h: rect.height / state.camera.zoom };
            if (active.has(id)) {
                moving.push(measured);
            } else {
                stationary.push(measured);
            }
        }
        setGuides(alignmentGuides(moving, stationary));
        setGaps(gapGuides(moving, stationary));
    }, [activeGesture, nodes, texts, lines, gesturing, selection, lineDraft, canvasStore]);

    // The pages park outside this transform and may not swallow the pointer mid-gesture.
    useEffect(() => {
        canvasStore.getState().setGesturing(activeGesture !== null);
    }, [activeGesture, canvasStore]);

    /* A pan moves the world and the grid by hand, so the canvas and its nodes do not render once per frame for it. */
    useLayoutEffect(() => {
        let lifted: { animation: Animation; effect: KeyframeEffect } | null = null;
        const follow = (camera: Camera): void => {
            const root = rootRef.current;
            const world = worldRef.current;
            if (!root || !world) {
                return;
            }
            Object.assign(root.style, groundPlacement(camera));
            const transform = `translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom})`;
            world.style.transform = transform;
            lifted?.effect.setKeyframes([{ transform }, { transform }]);
            const gesture = gestureRef.current;
            if (gesture?.kind === 'box') {
                setBox(boxScreenRect(gesture, camera));
            }
        };
        /* While a pan runs the world is a layer of its own, so a frame moves pixels already drawn
           instead of drawing every node again. Only then: a layer kept through a zoom stays drawn at
           the scale it had, and its text goes soft. An animation that never moves on its own holds
           the layer, not `will-change`: Chromium hands an animated transform straight to the
           compositor, where a changed inline one has it layerize the whole world again every frame,
           a few ms once a zoomed-out canvas shows a hundred nodes. */
        const lift = (panning: boolean): void => {
            const world = worldRef.current;
            if (!panning || !world) {
                // Finished, not cancelled: a cancel rejects `finished`, which nothing here waits on.
                lifted?.animation.finish();
                lifted = null;
                return;
            }
            if (lifted !== null) {
                return;
            }
            const { transform } = world.style;
            // A day, as no pan lasts one; an effect that ran out would only leave the inline transform it mirrors.
            const effect = new KeyframeEffect(world, [{ transform }, { transform }], { duration: 86_400_000 });
            const animation = new Animation(effect, document.timeline);
            animation.play();
            lifted = { animation, effect };
        };
        follow(canvasStore.getState().camera);
        lift(canvasStore.getState().panning);
        const unsubscribe = canvasStore.subscribe((state, previous) => {
            if (state.camera !== previous.camera) {
                follow(state.camera);
            }
            if (state.panning !== previous.panning) {
                lift(state.panning);
            }
        });
        return () => {
            unsubscribe();
            lift(false);
        };
    }, [canvasStore]);

    useEffect(() => {
        const cancel = (): void => {
            const gesture = gestureRef.current;
            gestureRef.current = null;
            if (gesture?.kind === 'box') {
                canvasStore.getState().select(gesture.previous);
            } else if (gesture?.kind === 'gap') {
                canvasStore.getState().endGapMove(true);
            } else if (gesture?.kind === 'move' && gesture.moved) {
                canvasStore.getState().settleMove();
            } else if (gesture?.kind === 'resize' || gesture?.kind === 'card-resize') {
                canvasStore.getState().setResizing(null);
            } else if (gesture?.kind === 'link') {
                canvasStore.getState().setLinkDraft(null);
            }
            releaseCapture(captureRef);
            canvasStore.getState().setGesturing(false);
            canvasStore.getState().setPanning(false);
            setActiveGesture(null);
            setBox(null);
            setGuides([]);
            setGaps([]);
            setGapEdit(null);
        };
        const offCancel = registerGestureCancellation(canvasStore, () => {
            if (gestureRef.current?.kind === 'box' || gestureRef.current?.kind === 'gap') {
                cancel();
                return true;
            }
            return false;
        });
        const lostCapture = (event: PointerEvent): void => {
            if (captureRef.current?.pointerId === event.pointerId && captureRef.current.element === event.target) {
                cancel();
            }
        };
        window.addEventListener('blur', cancel);
        window.addEventListener('lostpointercapture', lostCapture, true);
        return () => {
            offCancel();
            window.removeEventListener('blur', cancel);
            window.removeEventListener('lostpointercapture', lostCapture, true);
            cancel();
        };
    }, [canvasStore]);

    useLayoutEffect(() => {
        const el = rootRef.current;
        if (!el) {
            return;
        }
        // A camera move waiting for the size runs in the store once it has one.
        const observer = new ResizeObserver(([entry]) => {
            canvasStore.getState().setViewport({
                w: entry.contentRect.width,
                h: entry.contentRect.height
            });
        });
        observer.observe(el);
        const unpin = pinScroll(el);
        return () => {
            observer.disconnect();
            unpin();
        };
    }, [canvasStore]);

    const flushWheel = useWheelCamera(rootRef, canvasStore, {
        // The maximized node stays where it is, so a camera moving behind it would only be lost.
        locks: () => {
            const s = canvasStore.getState();
            return maximizedNodeOf(s) === null ? s.locks : { pan: true, zoom: true };
        },
        ownsWheel: () => isSpaceDown() || gestureRef.current?.kind === 'pan' || gestureRef.current?.kind === 'box',
        onPan: (active) => {
            wheelPanning.current = active;
            canvasStore.getState().setPanning(active || gestureRef.current?.kind === 'pan');
        },
        /* The active node owns the wheel inside its body, and a pinch that reaches the canvas is the
           camera's. A pinch over a page that owns the pointer goes nowhere: Chromium applies the page
           scale only in the top-most widget, never in a `<webview>` guest, and the canvas never sees
           the event. Two fingers over a node nobody is working in pan the canvas. */
        defer: (e, zooming) => {
            // A card beside a node takes the wheel only while it is the one holding its node's focus.
            const cardId = derivedCardOf(e.target);
            if (cardId !== null) {
                return !zooming && cardHolds(canvasStore.getState(), cardId);
            }
            const ownerId =
                derivedOwnerOf(e.target) ?? (e.target as HTMLElement).closest('[data-node-body]')?.closest('[data-node-id]')?.getAttribute('data-node-id');
            const s = canvasStore.getState();
            return !zooming && ownerId !== null && ownerId !== undefined && (isNodeActive(s.bodyFocusId, ownerId) || maximizedNodeOf(s) === ownerId);
        }
    });

    const screenPoint = (e: { clientX: number; clientY: number }): Point => {
        const rect = rootRef.current!.getBoundingClientRect();
        return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };

    // Capture on text itself so a click still targets it when the browser builds a double-click.
    const capturePointer = (target: EventTarget, pointerId: number): void => {
        const capture = (target as HTMLElement).closest<HTMLElement>('[data-text-resize], [data-text-id]') ?? rootRef.current!;
        captureRef.current = { element: capture, pointerId };
        capture.setPointerCapture(pointerId);
    };

    /* A move only counts as a gesture once the pointer has moved: a plain click must not light the grid,
       and must not be captured either. Chromium sends the click and the double-click of a captured
       press to the canvas, so a double-click on a node's header would land on the empty canvas. */
    const startGesture = (g: Gesture, e: ReactPointerEvent): void => {
        gestureRef.current = g;
        if (g.kind !== 'move') {
            setActiveGesture(g.kind);
            canvasStore.getState().setGesturing(true);
            capturePointer(e.target, e.pointerId);
        }
    };

    const startMove = (point: Point, e: ReactPointerEvent): void => {
        startGesture({ kind: 'move', start: point, applied: { x: 0, y: 0 }, moved: false, future: [] }, e);
    };

    /*
     * The pointer left the canvas with a move under way, so from here the drag is about another canvas
     * and `surface/node-drag.ts` owns it. The selection goes back where the drag started and the step the
     * move made is dropped, as if the move never began; a release back over this canvas is a move again.
     */
    const carryOff = (g: Extract<Gesture, { kind: 'move' }>, e: ReactPointerEvent): void => {
        const s = canvasStore.getState();
        const before = s.past.at(-1);
        gestureRef.current = null;
        setActiveGesture(null);
        setGuides([]);
        setGaps([]);
        releaseCapture(captureRef);
        s.setGesturing(false);
        if (before !== undefined) {
            canvasStore.setState({ nodes: before.nodes, texts: before.texts, lines: before.lines ?? {}, past: s.past.slice(0, -1), future: g.future });
        }
        carrySelection(canvasStore, toWorld(s.camera, g.start), { pointerId: e.pointerId, clientX: e.clientX, clientY: e.clientY });
    };

    const onPointerDownCapture = (e: ReactPointerEvent): void => {
        if (e.button === 0 && !isInFloatingLayer(e.target)) {
            const target = e.target as HTMLElement;
            const nodeId = target.closest<HTMLElement>('[data-node-id]')?.dataset.nodeId ?? null;
            const state = canvasStore.getState();
            const press = {
                nodeId,
                active: nodeId !== null && isNodeActive(state.bodyFocusId, nodeId),
                group: nodeId !== null && state.nodes[nodeId]?.kind === 'group',
                header: target.closest('[data-node-header]') !== null
            };
            pressesRef.current = [pressesRef.current[1], press];
        }
        if (isInFloatingLayer(e.target) || (e.button !== 1 && (e.button !== 0 || !isSpaceDown()))) {
            return;
        }
        const state = canvasStore.getState();
        e.preventDefault();
        e.stopPropagation();
        if (!state.locks.pan && maximizedNodeOf(state) === null && gestureRef.current === null) {
            flushWheel();
            state.setPanning(true);
            startGesture({ kind: 'pan', last: screenPoint(e) }, e);
        }
    };

    const startGap = (gap: EditableGap, event: ReactPointerEvent): void => {
        if (event.button !== 0 || gestureRef.current !== null || maximizedNodeOf(canvasStore.getState()) !== null) {
            return;
        }
        event.preventDefault();
        event.stopPropagation();
        flushWheel();
        const moving = gap.moves.map((move) => move.id);
        if (canvasStore.getState().beginGapMove(moving, gap.fixed)) {
            setGapEdit(editable);
            startGesture({ kind: 'gap', gap, start: toWorld(canvasStore.getState().camera, screenPoint(event)), moved: false }, event);
        }
    };

    /*
     * A press on a node's header puts the keyboard in its body (below); the browser would focus the
     * frame on mousedown right after and take it off again. The default is stopped here and not on the pointer
     * event, which would cost the header its click and the double-click that renames a node.
     */
    const onMouseDown = (e: ReactMouseEvent): void => {
        const target = e.target as HTMLElement;
        if (e.button === 1 || (e.button === 0 && isSpaceDown())) {
            e.preventDefault();
            return;
        }
        if (e.button !== 0 || target.closest('button, input') || target.closest('[data-node-body]')) {
            return;
        }
        const nodeId = target.closest<HTMLElement>('[data-node-id]')?.dataset.nodeId ?? null;
        if (nodeId !== null && nodeId === canvasStore.getState().bodyFocusId) {
            e.preventDefault();
        }
    };

    const onPointerDown = (e: ReactPointerEvent): void => {
        const target = e.target as HTMLElement;
        /* A popup portals out of its node but keeps bubbling here, so the checks below would read it
           as empty canvas. The press belongs to the popup. */
        if (isInFloatingLayer(target)) {
            return;
        }
        const s = canvasStore.getState();
        const point = screenPoint(e);
        const nodeId = target.closest<HTMLElement>('[data-node-id]')?.dataset.nodeId ?? null;
        const textId = target.closest<HTMLElement>('[data-text-id]')?.dataset.textId ?? null;

        if (e.button !== 0) {
            return;
        }

        // "Connect to…" is waiting for this click; on empty canvas it is a cancel.
        if (s.linkDraft?.aiming) {
            e.preventDefault();
            if (nodeId) {
                s.addEdge(s.linkDraft.from, nodeId);
            }
            s.setLinkDraft(null);
            return;
        }

        const portElement = target.closest<HTMLElement>('[data-port]');
        const port = portElement?.dataset.port;
        if (port) {
            e.preventDefault();
            e.stopPropagation();
            // The port it starts on is the side the line keeps, until the other node lies wholly behind it.
            const fromSide = portElement?.dataset.portSide as NodeSide | undefined;
            s.setLinkDraft({ from: port, to: toWorld(s.camera, point), fromSide });
            startGesture({ kind: 'link', from: port, fromSide }, e);
            return;
        }

        const textResize = target.closest<HTMLElement>('[data-text-resize]')?.dataset.textResize;
        if (textId && (textResize === 'left' || textResize === 'right')) {
            e.preventDefault();
            if (!s.locks.resize) {
                const element = target.closest<HTMLElement>('[data-text-id]')!;
                s.select([textId]);
                startGesture(
                    {
                        kind: 'text-resize',
                        textId,
                        start: point,
                        x: s.texts[textId]!.x,
                        width: element.getBoundingClientRect().width / s.camera.zoom,
                        side: textResize,
                        moved: false
                    },
                    e
                );
            }
            return;
        }

        const resizeElement = target.closest<Element>('[data-resize]');
        const resizeEdge = resizeElement?.getAttribute('data-resize');
        const resizeNode = resizeElement?.getAttribute('data-resize-node');
        if (resizeEdge && resizeNode && s.nodes[resizeNode] && !s.locks.resize) {
            e.preventDefault();
            const selected = resizedTogether(s, resizeNode);
            s.setResizing(resizeNode, selected === null ? [] : Object.keys(selected).filter((id) => id !== resizeNode));
            startGesture(
                {
                    kind: 'resize',
                    nodeId: resizeNode,
                    edge: resizeEdge,
                    start: point,
                    rect: { ...s.nodes[resizeNode] },
                    selection: selected
                },
                e
            );
            return;
        }
        const resizeCard = resizeNode ? s.derivedCards[resizeNode] : undefined;
        if (resizeEdge && resizeNode && resizeCard?.resize && !s.locks.resize) {
            e.preventDefault();
            s.setResizing(resizeNode);
            startGesture({ kind: 'card-resize', cardId: resizeNode, edge: resizeEdge, start: point, rect: { ...resizeCard.rect } }, e);
            return;
        }

        const derivedOf = derivedOwnerOf(target);
        if (derivedOf !== null) {
            const cardId = derivedCardOf(target);
            if (cardId !== null && s.derivedCards[cardId] !== undefined) {
                if (s.navigationId !== cardId || !isNodeActive(s.bodyFocusId, derivedOf)) {
                    s.focusCard(cardId);
                }
            } else if (!isNodeActive(s.bodyFocusId, derivedOf)) {
                s.setBodyFocus(derivedOf);
            }
            return;
        }

        if (nodeId) {
            if (target.closest('[data-node-body]')) {
                /* The press goes on into the body untouched: a click in a terminal, a thread or a page
                   is the person's. The canvas only notes that the keyboard is in this node now, and no
                   longer in a card beside it. */
                if (!isNodeActive(s.bodyFocusId, nodeId) || s.navigationId !== nodeId) {
                    s.activateNode(nodeId);
                }
                return;
            }
            /* The header and the frame around the body: this press picks the node up and hands the
               keyboard to its content, the way a title bar does. */
            if (s.bodyFocusId !== nodeId) {
                blurActive();
                s.setBodyFocus(framePressHandsKeyboard(s.nodes[nodeId]?.kind, e.shiftKey) ? nodeId : null);
            }
            if (selectPressed(s, nodeId, e.shiftKey)) {
                return;
            }
            s.bringToFront(nodeId);
            if (target.closest('button') || maximizedNodeOf(s) === nodeId) {
                return;
            }
            startMove(point, e);
            return;
        }

        if (textId) {
            if (s.editingTextId === textId) {
                return;
            }
            s.setBodyFocus(null);
            blurActive();
            if (!selectPressed(s, textId, e.shiftKey)) {
                startMove(point, e);
            }
            return;
        }

        /* A button floating over the empty canvas (its "Add a terminal" action) must not lose its
           click to a box-select gesture that captures the pointer before the click fires. */
        if (target.closest('button')) {
            return;
        }
        if (s.editingTextId) {
            s.setEditingText(null);
        }
        s.setBodyFocus(null);
        blurActive();
        const previous = s.selection;
        if (!e.shiftKey) {
            s.clearSelection();
        }
        startGesture(
            {
                kind: 'box',
                ...startBoxSelection(s.camera, point, previous, e.shiftKey)
            },
            e
        );
    };

    const onPointerMove = (e: ReactPointerEvent): void => {
        const g = gestureRef.current;
        const s = canvasStore.getState();
        const point = screenPoint(e);
        notePointer(canvasStore, point);
        if (!g) {
            if (s.linkDraft?.aiming) {
                s.setLinkDraft({
                    ...s.linkDraft,
                    to: toWorld(s.camera, point),
                    over: linkTargetAt(s, s.linkDraft.from, e.clientX, e.clientY) ?? undefined
                });
            }
            return;
        }
        switch (g.kind) {
            case 'pan':
                s.panBy(point.x - g.last.x, point.y - g.last.y);
                g.last = point;
                break;
            case 'move': {
                if (s.locks.move) {
                    break;
                }
                // The pointer is captured once the move began, so the canvas still hears it past its own edge.
                const root = rootRef.current!;
                if (g.moved && (point.x < 0 || point.y < 0 || point.x > root.clientWidth || point.y > root.clientHeight)) {
                    carryOff(g, e);
                    break;
                }
                /* Snap the total offset, not each delta: positions stay on the grid throughout the drag. */
                const wanted = {
                    x: snapToGrid((point.x - g.start.x) / s.camera.zoom),
                    y: snapToGrid((point.y - g.start.y) / s.camera.zoom)
                };
                const dx = wanted.x - g.applied.x;
                const dy = wanted.y - g.applied.y;
                if (dx !== 0 || dy !== 0) {
                    const first = !g.moved;
                    if (first) {
                        g.moved = true;
                        g.future = s.future;
                        setActiveGesture('move');
                        capturePointer(e.target, e.pointerId);
                    }
                    g.applied = wanted;
                    s.moveSelected(dx, dy, first);
                }
                break;
            }
            case 'box':
                g.current = point;
                setBox(boxScreenRect(g, s.camera));
                break;
            case 'gap': {
                const world = toWorld(s.camera, point);
                const delta = world[g.gap.axis] - g.start[g.gap.axis];
                if (g.moved || Math.abs(delta * s.camera.zoom) > 2) {
                    g.moved = true;
                    s.moveGapNodes(gapOffsets(g.gap, delta, e.shiftKey));
                }
                break;
            }
            case 'text-resize': {
                const { x, maxWidth } = resizedText(g.x, g.width, g.side, (point.x - g.start.x) / s.camera.zoom, e.altKey);
                if ((maxWidth !== s.texts[g.textId]?.maxWidth || x !== s.texts[g.textId]?.x) && (g.moved || Math.abs(point.x - g.start.x) > 2)) {
                    s.resizeText(g.textId, x, maxWidth, !g.moved);
                    g.moved = true;
                }
                break;
            }
            case 'resize': {
                const folded = s.nodes[g.nodeId]?.collapsed === true;
                const rect = resizedRect(g.rect, g.edge, (point.x - g.start.x) / s.camera.zoom, (point.y - g.start.y) / s.camera.zoom, {
                    centered: e.altKey,
                    proportional: e.shiftKey && !folded
                });
                // A folded node is only its header, below the least height a node takes: it changes its width alone.
                const dragged = folded ? { ...rect, y: g.rect.y, h: g.rect.h } : rect;
                if (g.selection === null) {
                    s.resizeNode(g.nodeId, dragged);
                    break;
                }
                const sizes = Object.fromEntries(
                    Object.entries(g.selection).map(([id, before]) => [
                        id,
                        { w: dragged.w, h: folded || s.nodes[id]?.collapsed === true ? before.h : dragged.h }
                    ])
                );
                s.resizeNodes(resizedSelection(g.selection, sizes, g.nodeId, dragged));
                break;
            }
            case 'card-resize': {
                const card = s.derivedCards[g.cardId];
                if (card === undefined || card.resize === null || s.locks.resize) {
                    break;
                }
                // Its corner is placed by its layout, so a resize from the middle or to a ratio would move it.
                const rect = resizedRect(g.rect, g.edge, (point.x - g.start.x) / s.camera.zoom, (point.y - g.start.y) / s.camera.zoom, {}, card.resize.minimum);
                if (rect.w !== card.rect.w || rect.h !== card.rect.h) {
                    card.resize.apply(rect);
                }
                break;
            }
            case 'link':
                s.setLinkDraft({
                    from: g.from,
                    to: toWorld(s.camera, point),
                    fromSide: g.fromSide,
                    over: linkTargetAt(s, g.from, e.clientX, e.clientY) ?? undefined
                });
                break;
        }
    };

    const onPointerUp = (e: ReactPointerEvent): void => {
        flushWheel();
        const g = gestureRef.current;
        gestureRef.current = null;
        setActiveGesture(null);
        setGuides([]);
        setGaps([]);
        if (!g) {
            return;
        }
        const s = canvasStore.getState();
        releaseCapture(captureRef);
        s.setGesturing(false);
        s.setPanning(wheelPanning.current);
        if (g.kind === 'box') {
            setBox(null);
            g.current = screenPoint(e);
            const bounds = boxScreenRect(g, s.camera);
            if (e.type === 'pointercancel') {
                s.select(g.previous);
            } else if (bounds.w > 3 || bounds.h > 3) {
                s.selectInRect(boxWorldRect(g, s.camera), g.additive);
            }
        } else if (g.kind === 'move' && g.moved) {
            s.settleMove();
        } else if (g.kind === 'gap') {
            if (g.moved && e.type !== 'pointercancel') {
                const world = toWorld(s.camera, screenPoint(e));
                s.moveGapNodes(gapOffsets(g.gap, world[g.gap.axis] - g.start[g.gap.axis], e.shiftKey));
            }
            s.endGapMove(e.type === 'pointercancel');
            setGapEdit(null);
        } else if (g.kind === 'resize' || g.kind === 'card-resize') {
            s.setResizing(null);
        } else if (g.kind === 'link') {
            s.setLinkDraft(null);
            const target = linkTargetUnder(e.clientX, e.clientY);
            if (target) {
                s.addEdge(g.from, target.id, { fromSide: g.fromSide, toSide: target.side });
            }
        }
    };

    /* The canvas takes a file dragged out of the files panel or off a preview tab. The browser
       marks a drop as refused unless both handlers say otherwise, hence the preventDefault on the
       drag as well as on the drop. */
    const onDragOver = (e: React.DragEvent): void => {
        /* A node under the pointer that took the drag (a terminal types a Finder file's path) keeps it. */
        if (e.defaultPrevented) {
            setDropping(false);
            return;
        }
        /* Along the edge of the cell the grid takes the file as a view of its own, so the canvas
           neither lights up nor makes a node of it (`shell/SplitGrid.tsx`). */
        if (gridTakesPath()) {
            setDropping(false);
            return;
        }
        if (!carriesPaths(e.dataTransfer.types) && !carriesFiles(e.dataTransfer.types)) {
            return;
        }
        e.preventDefault();
        e.dataTransfer.dropEffect = dropEffectFor(e.dataTransfer.effectAllowed);
        setDropping(true);
    };

    const onDragLeave = (e: React.DragEvent): void => {
        // Moving over a node inside the canvas is a leave of the canvas as far as the event goes.
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setDropping(false);
        }
    };

    const onDrop = (e: React.DragEvent): void => {
        setDropping(false);
        if (e.defaultPrevented || gridTakesPath() || (!carriesPaths(e.dataTransfer.types) && !carriesFiles(e.dataTransfer.types))) {
            return;
        }
        e.preventDefault();
        /* A drag out of the file manager is read here and not in `droppedPaths`: naming its files
           takes the desktop shell and the machine this project runs on, and it has to happen before
           the event is over. */
        const paths = carriesPaths(e.dataTransfer.types) ? droppedPaths(e.dataTransfer) : finderPaths(e.dataTransfer, endpointId);
        if (paths.length === 0) {
            return;
        }
        const points = dropPoints(toWorld(canvasStore.getState().camera, screenPoint(e)), paths.length, dropStep());
        for (const [index, path] of paths.entries()) {
            void showFileOnCanvas(path, points[index]!);
        }
    };

    /* The second press of a double-click that will zoom: a terminal or an editor would select a word
       on it, so it goes no further than the canvas. */
    const onMouseDownCapture = (e: ReactMouseEvent): void => {
        if (e.button === 0 && e.detail >= 2 && zoomPressOf(pressesRef.current, e.target as HTMLElement) !== null) {
            e.preventDefault();
            e.stopPropagation();
        }
    };

    const onDoubleClickCapture = (e: ReactMouseEvent): void => {
        const nodeId = zoomPressOf(pressesRef.current, e.target as HTMLElement);
        const s = canvasStore.getState();
        if (nodeId === null || s.nodes[nodeId] === undefined || maximizedNodeOf(s) !== null) {
            return;
        }
        e.stopPropagation();
        s.goToNode(nodeId, { fit: true });
    };

    const onDoubleClick = (e: React.MouseEvent): void => {
        const target = e.target as HTMLElement;
        if (
            // A double-click that began on a node never places a text behind it, wherever the browser sent it.
            (pressesRef.current[0]?.nodeId ?? null) !== null ||
            target.closest('[data-node-id]') ||
            derivedOwnerOf(target) !== null ||
            target.closest('[data-text-id]') ||
            target.closest('[data-canvas-line]') ||
            lineTool !== null ||
            isInFloatingLayer(target)
        ) {
            return;
        }
        createTextAction(toWorld(canvasStore.getState().camera, screenPoint(e)));
    };

    return (
        <ContextMenu.Root>
            <ContextMenu.Trigger
                render={<div />}
                ref={rootRef}
                data-surface="canvas"
                className="canvas-ground relative h-full w-full touch-none overflow-hidden"
                style={{
                    cursor: aiming ? 'crosshair' : activeGesture === 'pan' ? 'grabbing' : locks.pan ? undefined : spaceDown ? 'grab' : undefined
                }}
                data-gesture={activeGesture ?? undefined}
                data-canvas-surface
                tabIndex={-1}
                /* A file dropped here becomes a node, so the grid keeps the strip along the edge
                   and leaves the rest of the canvas to it (`shell/SplitGrid.tsx`). */
                data-takes-drop="middle"
                onMouseDown={onMouseDown}
                onMouseDownCapture={onMouseDownCapture}
                onPointerDownCapture={onPointerDownCapture}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerLeave={() => notePointer(canvasStore, null)}
                onPointerCancel={onPointerUp}
                onDoubleClickCapture={onDoubleClickCapture}
                onDoubleClick={onDoubleClick}
                onDragOver={onDragOver}
                onDragLeave={onDragLeave}
                onDrop={onDrop}
                onContextMenu={(e) => {
                    const s = canvasStore.getState();
                    menuPoint.current = toWorld(s.camera, screenPoint(e));
                }}
            >
                <div ref={worldRef} className="absolute left-0 top-0 origin-top-left">
                    {drawIds.map((id) => (
                        <NodeFrame key={id} id={id} z={id === maximizedId ? order.length + 1 : (stacking[id] ?? 1)} />
                    ))}
                    {maximizedId === null && <DerivedCards stacking={stacking} />}
                    {/* For every node a group does not hide, also far from sight, so what an extension draws there keeps its state on a pan. */}
                    {maximizedId === null && order.filter((id) => !hidden.has(id)).map((id) => <NodeLayers key={id} id={id} z={stacking[id] ?? 1} />)}
                    {/* Over every group and under every other node: groups take the lowest z-indexes and this comes
                        later in the DOM. A press on a line, a text or a port in a group would otherwise land on the
                        group's frame and move the group, and a port beside a node stays covered by the node standing there. */}
                    <div className="absolute left-0 top-0" style={{ zIndex: groupCount }}>
                        {maximizedId === null && <EdgeLayer />}
                        {maximizedId === null && <CanvasLineLayer />}
                        {textIds.map((id) => (
                            <TextElementView key={id} id={id} />
                        ))}
                        {maximizedId === null && <PortHints rootRef={rootRef} />}
                    </div>
                    {maximizedId === null && <GroupHover rootRef={rootRef} />}
                    {/* Over every node, as the handles are, and before them, so a handle near one still takes the press. */}
                    {maximizedId === null && <CanvasLayers place="canvas" z={order.length + 1} />}
                    {/* Over every node, or a press on the handle of a node in a group lands on the group's frame and moves the group. */}
                    {maximizedId === null && (
                        <div className="absolute left-0 top-0" style={{ zIndex: order.length + 1 }}>
                            <ResizeHandles rootRef={rootRef} />
                        </div>
                    )}
                </div>
                <EmptyCanvas empty={order.length === 0 && textIds.length === 0 && Object.keys(lines).length === 0} />
                {lineTool !== null && maximizedId === null && <CanvasLineTool key={lineTool} onDraftChange={setLineDraft} />}
                {/* Over the pages, which the canvas itself cannot draw over. */}
                <CellOverlay slot="view">
                    <AlignmentGuides guides={guides} gaps={gaps} />
                    {maximizedId === null && !locks.move && (activeGesture === 'gap' || (!spaceDown && altDown && activeGesture === null)) && (
                        <GapHandles gaps={editable} nodes={frames} onStart={startGap} />
                    )}
                    <TextToolbar />
                    {maximizedId === null && <CanvasLineToolbar />}
                    {maximizedId === null && <CanvasLayers place="screen" z={0} />}
                    {maximizedId === null && <SelectionBar />}
                    <Minimap />
                    {dropping && <div className="pointer-events-none absolute inset-0 rounded-lg ring-2 ring-accent ring-inset" aria-hidden />}
                    {box && (
                        <div
                            className="pointer-events-none absolute rounded-sm border border-accent bg-accent/10"
                            style={{
                                left: box.x,
                                top: box.y,
                                width: box.w,
                                height: box.h
                            }}
                        />
                    )}
                </CellOverlay>
            </ContextMenu.Trigger>
            <CanvasMenuPopup at={() => menuPoint.current} />
        </ContextMenu.Root>
    );
}
