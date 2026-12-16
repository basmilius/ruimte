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
    /* The obstacles this route still holds against. */
    field: Field;
}

/*
 * The obstacles of one canvas as its lines were last routed. Only the lines of that canvas hold it,
 * so two canvases side by side never measure against each other's nodes, and it goes with the lines
 * of a canvas that is gone.
 */
interface Field {
    /* Counts up, so the newest one is known among lines that were last routed at different moments. */
    serial: number;
    boxes: Map<string, Box>;
}

interface Box {
    obstacle: Obstacle;
    grown: GrownObstacle;
}

interface ObstacleDiff {
    obstacles: Obstacle[];
    grown: GrownObstacle[];
    /* Where an obstacle stood before and stands now, for each one that was added, removed, moved or resized. */
    changed: readonly Rect[];
    field: Field;
}

/* By the edge a line is drawn from, and gone with it. A canvas that takes a node's title or body in keeps every line as it was. */
const kept = new WeakMap<Edge, Kept>();

let fields = 0;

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

/* What moved since `before`, so a line far from all of it keeps its route without a search. */
function diffObstacles(nodes: Record<string, CanvasNode>, hidden: Set<string>, before: Field | null): ObstacleDiff {
    const obstacles: Obstacle[] = [];
    const grown: GrownObstacle[] = [];
    const boxes = new Map<string, Box>();
    const changed: Rect[] = [];

    for (const node of Object.values(nodes)) {
        if (node.kind === 'group' || hidden.has(node.id)) {
            continue;
        }

        const earlier = before?.boxes.get(node.id);
        let box = earlier;

        if (box === undefined || box.obstacle.x !== node.x || box.obstacle.y !== node.y || box.obstacle.w !== node.w || box.obstacle.h !== node.h) {
            const obstacle: Obstacle = { id: node.id, x: node.x, y: node.y, w: node.w, h: node.h };
            box = { obstacle, grown: growObstacle(obstacle) };

            if (earlier !== undefined) {
                changed.push(earlier.obstacle);
            }

            changed.push(obstacle);
        }

        obstacles.push(box.obstacle);
        grown.push(box.grown);
        boxes.set(node.id, box);
    }

    if (before !== null) {
        for (const [id, earlier] of before.boxes) {
            if (!boxes.has(id)) {
                changed.push(earlier.obstacle);
            }
        }
    }

    // The same field while nothing moved, so every line that holds it still does.
    const field = before !== null && changed.length === 0 ? before : { serial: ++fields, boxes };

    return { obstacles, grown, changed, field };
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
        const freshLines = edgeLines(edges);
        let previous: Field | null = null;

        // A line with a hidden end is not routed and falls behind, so the newest field is the one to measure from.
        for (const fresh of freshLines) {
            const field = kept.get(fresh.edge)?.field;

            if (field !== undefined && (previous === null || field.serial > previous.serial)) {
                previous = field;
            }
        }

        const { obstacles, grown, changed, field } = diffObstacles(nodes, hidden, previous);
        const lines: EdgeLine[] = [];
        const routes = new Map<string, EdgeRoute>();

        for (const fresh of freshLines) {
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
                (self || (before.field === previous && before.influence !== null && !intersectsAny(changed, before.influence)))
            ) {
                before.line = line;
                before.field = field;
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
            kept.set(line.edge, { line, route, ends, influence, field });
        }

        return { lines, obstacles, routes, rectOf };
    }
);

function sameRoute(one: EdgeRoute, other: EdgeRoute): boolean {
    return one.d === other.d && one.fromSide === other.fromSide && one.toSide === other.toSide;
}
