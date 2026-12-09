import type { Rect } from '@/canvas-model/math';
import type { CanvasNode, Edge, TextElement } from '@/state/canvas';
import { edgeLines, fixedSides, textRect, type EdgeLine } from '@/state/edge-lines';
import { memoByIdentity } from '@/state/identity-memo';
import { growObstacle, routePreparedEdge, selfRoute, type Bounds, type EdgeRoute, type GrownObstacle, type Obstacle } from '@/surface/canvas/edge-route';

export interface LineRoutes {
    lines: EdgeLine[];
    /* Groups are left out, since a group is a frame under its nodes and a line between two of them
       would be pushed out of it. */
    obstacles: Obstacle[];
    /* By the id of the edge a line is drawn from; a line with a hidden end has none. */
    routes: Map<string, EdgeRoute>;
    rectOf(id: string): Rect | null;
}

interface Kept {
    line: EdgeLine;
    route: EdgeRoute;
    ends: string;
    /* World box of obstacles that could change this route; null for a self-loop, which ignores obstacles. */
    influence: Bounds | null;
    /* Obstacle snapshot id this route was last validated against. */
    snapshotId: number;
}

interface ObstacleDiff {
    obstacles: Obstacle[];
    grown: GrownObstacle[];
    changed: readonly Rect[];
    prevSnapshotId: number;
    snapshotId: number;
}

const EMPTY_RECTS: readonly Rect[] = [];

/* By the edge a line is drawn from, and gone with it. A canvas that takes a node's title or body in keeps every line as it was. */
const kept = new WeakMap<Edge, Kept>();

let prevNodes: Record<string, CanvasNode> | null = null;
let prevHidden: Set<string> | null = null;
let prevObstacles: Obstacle[] = [];
let prevGrown: GrownObstacle[] = [];
let prevObstacleMap = new Map<string, Obstacle>();
let prevGrownMap = new Map<string, GrownObstacle>();
let currentSnapshotId = 0;

function rectKey({ x, y, w, h }: Rect): string {
    return `${x},${y},${w},${h}`;
}

function intersectsAny(rects: readonly Rect[], bounds: Bounds): boolean {
    for (const rect of rects) {
        if (rect.x <= bounds.maxX && rect.x + rect.w >= bounds.minX && rect.y <= bounds.maxY && rect.y + rect.h >= bounds.minY) {
            return true;
        }
    }

    return false;
}

/* Diffs obstacle geometry against the previous call so untouched edges skip routing in O(1). */
function syncObstacles(nodes: Record<string, CanvasNode>, hidden: Set<string>): ObstacleDiff {
    if (nodes === prevNodes && hidden === prevHidden) {
        return {
            obstacles: prevObstacles,
            grown: prevGrown,
            changed: EMPTY_RECTS,
            prevSnapshotId: currentSnapshotId,
            snapshotId: currentSnapshotId
        };
    }

    const obstacles: Obstacle[] = [];
    const grown: GrownObstacle[] = [];
    const nextObstacleMap = new Map<string, Obstacle>();
    const nextGrownMap = new Map<string, GrownObstacle>();
    const changed: Rect[] = [];

    for (const node of Object.values(nodes)) {
        if (node.kind === 'group' || hidden.has(node.id)) {
            continue;
        }

        const prev = prevObstacleMap.get(node.id);

        if (prev !== undefined && prev.x === node.x && prev.y === node.y && prev.w === node.w && prev.h === node.h) {
            const prevBox = prevGrownMap.get(node.id)!;
            obstacles.push(prev);
            grown.push(prevBox);
            nextObstacleMap.set(node.id, prev);
            nextGrownMap.set(node.id, prevBox);
        } else {
            const obstacle: Obstacle = { id: node.id, x: node.x, y: node.y, w: node.w, h: node.h };
            const box = growObstacle(obstacle);
            obstacles.push(obstacle);
            grown.push(box);
            nextObstacleMap.set(node.id, obstacle);
            nextGrownMap.set(node.id, box);

            if (prev !== undefined) {
                changed.push(prev);
            }

            changed.push(obstacle);
        }
    }

    for (const [id, prev] of prevObstacleMap) {
        if (!nextObstacleMap.has(id)) {
            changed.push(prev);
        }
    }

    const prevSnapshotId = currentSnapshotId;

    if (changed.length > 0) {
        currentSnapshotId++;
    }

    prevNodes = nodes;
    prevHidden = hidden;
    prevObstacles = obstacles;
    prevGrown = grown;
    prevObstacleMap = nextObstacleMap;
    prevGrownMap = nextGrownMap;

    return { obstacles, grown, changed, prevSnapshotId, snapshotId: currentSnapshotId };
}

/* The same line as last time when nothing it says changed, so a row that draws it is handed what it had. */
function keptLine(line: EdgeLine, before: EdgeLine | undefined): EdgeLine {
    return before !== undefined && before.back === line.back && before.label === line.label ? before : line;
}

/*
 * A blocked route is a search over a grid, so the routes are found again only when a line or what it
 * passes changes, never for a pan or a zoom. Only edges whose endpoints changed or whose influence
 * box meets a changed obstacle are searched again; a route that comes out the same is handed back as
 * the object it was.
 */
export const lineRoutes = memoByIdentity(
    (edges: Edge[], nodes: Record<string, CanvasNode>, texts: Record<string, TextElement>, hidden: Set<string>): LineRoutes => {
        const rectOf = (id: string): Rect | null => (hidden.has(id) ? null : nodes[id] ? nodes[id] : texts[id] ? textRect(texts[id]) : null);
        const { obstacles, grown, changed, prevSnapshotId, snapshotId } = syncObstacles(nodes, hidden);
        const lines: EdgeLine[] = [];
        const routes = new Map<string, EdgeRoute>();

        for (const fresh of edgeLines(edges)) {
            const before = kept.get(fresh.edge);
            const line = keptLine(fresh, before?.line);
            lines.push(line);

            const a = rectOf(line.edge.from);
            const b = rectOf(line.edge.to);

            if (!a || !b) {
                continue;
            }

            const sides = fixedSides(line);
            const ends = `${line.edge.from}:${rectKey(a)}|${line.edge.to}:${rectKey(b)}|${sides.fromSide ?? ''}|${sides.toSide ?? ''}`;
            const self = line.edge.from === line.edge.to;

            if (
                before !== undefined &&
                before.ends === ends &&
                (self ||
                    (before.snapshotId === prevSnapshotId &&
                        (changed.length === 0 || (before.influence !== null && !intersectsAny(changed, before.influence)))))
            ) {
                before.line = line;
                before.snapshotId = snapshotId;
                routes.set(line.edge.id, before.route);
                continue;
            }

            let foundRoute: EdgeRoute;
            let influence: Bounds | null;

            if (self) {
                foundRoute = selfRoute(a);
                influence = null;
            } else {
                const routed = routePreparedEdge(a, b, grown, line.edge.from, line.edge.to, sides);
                foundRoute = routed.route;
                influence = routed.influence;
            }

            const route = before !== undefined && sameRoute(before.route, foundRoute) ? before.route : foundRoute;
            routes.set(line.edge.id, route);
            kept.set(line.edge, { line, route, ends, influence, snapshotId });
        }

        return { lines, obstacles, routes, rectOf };
    }
);

function sameRoute(one: EdgeRoute, other: EdgeRoute): boolean {
    return one.d === other.d && one.fromSide === other.fromSide && one.toSide === other.toSide;
}
