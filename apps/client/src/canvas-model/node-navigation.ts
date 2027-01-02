import { centerOf } from '@adecore/utils/geometry';
import type { Camera, Point, Rect } from '@/canvas-model/math';

/* Screen pixels kept free around a revealed node. */
const REVEAL_MARGIN = 24;

export type NodeDirection = 'left' | 'right' | 'up' | 'down';
interface NavigationNode extends Rect {
    id: string;
}

export function neighboringNode(nodes: readonly NavigationNode[], from: string | null, direction: NodeDirection, viewportCenter: Point): string | null {
    const origin = nodes.find((node) => node.id === from);
    if (!origin) {
        let nearest: NavigationNode | null = null;
        let distance = Infinity;

        for (const node of nodes) {
            const center = centerOf(node);
            const candidateDistance = Math.hypot(center.x - viewportCenter.x, center.y - viewportCenter.y);

            if (nearest === null || (candidateDistance - distance || node.id.localeCompare(nearest.id)) < 0) {
                nearest = node;
                distance = candidateDistance;
            }
        }

        return nearest?.id ?? null;
    }

    const horizontal = direction === 'left' || direction === 'right';
    const axis = horizontal ? 'x' : 'y';
    const cross = horizontal ? 'y' : 'x';
    const crossSize = horizontal ? 'h' : 'w';
    const sign = direction === 'left' || direction === 'up' ? -1 : 1;
    const start = centerOf(origin);
    let nearest: { id: string; band: number; distance: number; deviation: number } | null = null;

    for (const node of nodes) {
        if (node.id === origin.id) {
            continue;
        }

        const target = centerOf(node);
        const forward = (target[axis] - start[axis]) * sign;

        if (forward <= 0) {
            continue;
        }

        const overlap = Math.min(node[cross] + node[crossSize], origin[cross] + origin[crossSize]) - Math.max(node[cross], origin[cross]);

        const candidate = {
            id: node.id,
            band: overlap > 0 ? 0 : 1,
            distance: Math.hypot(target.x - start.x, target.y - start.y),
            deviation: Math.abs(target[cross] - start[cross]) / forward
        };

        if (
            nearest === null ||
            (candidate.band - nearest.band ||
                candidate.distance - nearest.distance ||
                candidate.deviation - nearest.deviation ||
                candidate.id.localeCompare(nearest.id)) < 0
        ) {
            nearest = candidate;
        }
    }

    return nearest?.id ?? null;
}

export function cameraToReveal(rect: Rect, camera: Camera, viewport: { w: number; h: number }): Camera {
    const next = { ...camera };
    for (const axis of ['x', 'y'] as const) {
        const size = axis === 'x' ? 'w' : 'h';
        const extent = rect[size] * camera.zoom;
        const start = rect[axis] * camera.zoom + camera[axis];
        const padding = Math.min(REVEAL_MARGIN, viewport[size] / 4);
        if (extent + padding * 2 > viewport[size]) {
            next[axis] = (viewport[size] - extent) / 2 - rect[axis] * camera.zoom;
        } else if (start < padding) {
            next[axis] += padding - start;
        } else if (start + extent > viewport[size] - padding) {
            next[axis] -= start + extent - viewport[size] + padding;
        }
    }
    return next;
}
