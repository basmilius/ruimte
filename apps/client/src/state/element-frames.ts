import type { GapNode } from '@/canvas-model/editable-gaps';
import { lineBounds } from '@/canvas-model/line-geometry';
import type { CanvasState } from '@/state/canvas';

export function gapFrames(state: Pick<CanvasState, 'nodes' | 'lines' | 'hidden'>): Record<string, GapNode> {
    const frames: Record<string, GapNode> = {};

    for (const node of Object.values(state.nodes)) {
        if (!state.hidden.has(node.id)) {
            putFrame(frames, node.id, node);
        }
    }

    for (const line of Object.values(state.lines)) {
        if (!state.hidden.has(line.id)) {
            putFrame(frames, line.id, { ...lineBounds(line), id: line.id, kind: 'line' });
        }
    }

    return frames;
}

function putFrame(frames: Record<string, GapNode>, id: string, frame: GapNode): void {
    // A stored id is any string, and assigning this one would set the prototype instead of a property.
    if (id === '__proto__') {
        Object.defineProperty(frames, id, { value: frame, enumerable: true, configurable: true, writable: true });
    } else {
        frames[id] = frame;
    }
}
