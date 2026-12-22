import { centerOf } from '@adecore/utils/geometry';
import type { NodeSide } from '@ruimte/contracts';
import type { FixedSides } from '@/canvas-model/fixed-sides';
import { containsPoint, type Point, type Rect } from '@/canvas-model/math';

/* The edge of a node a connector leaves from or lands on. */
export type Side = NodeSide;

/* Air between a node and the connector that touches it: the line stops short of the border and its
   dot sits in the gap, so a port reads as something beside the node instead of drawn onto it. */
export const NODE_GAP = 9;

/*
 * The straight piece a line keeps at either end, so it always leaves square to the side it is on.
 * It is the smallest step a route makes as well: a turn any nearer to a port reads as a kink in the
 * line rather than as a way around something.
 */
const STUB = 24;

const CORNER = 15;

/* How far a route stands off a node it passes, on top of the gap it keeps at its own ends. */
const OBSTACLE_MARGIN = 12;

/* What a turn costs the search, in world units of line it has to save to be worth taking. */
const BEND_COST = 60;

/* A leg passing a node it does not belong to closer than this threads a gap rather than going round. */
const TIGHT = 40;

/* What threading such a gap costs, weighed against going round: more than a bend, less than a detour. */
const TIGHT_COST = 300;

/* How far past the two ends a route may wander to get around something. */
const DETOUR_ROOM = 240;

/* Pairs of sides the search takes on, the nearest first: every pair costs a search of its own. */
const SEARCHED_PAIRS = 4;

/* Lanes per axis the search takes on. A canvas past this has more to lose from a slow drag than from
   a line that runs behind a node, which it is drawn under anyway. */
const LANE_LIMIT = 48;

/* A node a route has to stay clear of, by the id of the node it stands for. */
export interface Obstacle extends Rect {
    id: string;
}

export interface EdgeRoute {
    d: string;
    /* Where the dots go: a gap out from the sides the line leaves and lands on. */
    from: Point;
    to: Point;
    /* The sides it settled on, which is what tells a node which of its ports is spoken for. */
    fromSide: Side;
    toSide: Side;
    /* Halfway along the route, which is what a label and the button that removes it ride on. */
    mid: Point;
}

/* Margin around a route within which an obstacle can block or crowd it. */
const INFLUENCE_MARGIN = OBSTACLE_MARGIN + TIGHT;

/* Margin around endpoints within which an obstacle can affect their stubs or direct legs. */
const END_INFLUENCE_MARGIN = NODE_GAP + STUB + INFLUENCE_MARGIN;

/* A node as the route sees it: the box it may not enter, margin included. */
export interface Bounds {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
}

/* A pre-grown obstacle cached across edges routed on the same canvas snapshot. */
export interface GrownObstacle extends Bounds {
    id: string;
}

/* A routed edge together with the world box of obstacles that could affect its outcome. */
export interface RoutedEdge {
    route: EdgeRoute;
    influence: Bounds;
}

/* Which way a side faces, away from the node: what pushes a port out of it and what a marker there points along. */
export const SIDE_NORMAL: Record<Side, Point> = {
    top: { x: 0, y: -1 },
    right: { x: 1, y: 0 },
    bottom: { x: 0, y: 1 },
    left: { x: -1, y: 0 }
};

function isVertical(side: Side): boolean {
    return side === 'top' || side === 'bottom';
}

function push(point: Point, side: Side, distance: number): Point {
    return {
        x: point.x + SIDE_NORMAL[side].x * distance,
        y: point.y + SIDE_NORMAL[side].y * distance
    };
}

function grow(rect: Rect, margin: number): Bounds {
    return {
        minX: rect.x - margin,
        minY: rect.y - margin,
        maxX: rect.x + rect.w + margin,
        maxY: rect.y + rect.h + margin
    };
}

export function growObstacle(obstacle: Obstacle): GrownObstacle {
    return {
        id: obstacle.id,
        minX: obstacle.x - OBSTACLE_MARGIN,
        minY: obstacle.y - OBSTACLE_MARGIN,
        maxX: obstacle.x + obstacle.w + OBSTACLE_MARGIN,
        maxY: obstacle.y + obstacle.h + OBSTACLE_MARGIN
    };
}

function expandBounds(bounds: Bounds, minX: number, minY: number, maxX: number, maxY: number, margin: number): void {
    if (minX - margin < bounds.minX) {
        bounds.minX = minX - margin;
    }

    if (minY - margin < bounds.minY) {
        bounds.minY = minY - margin;
    }

    if (maxX + margin > bounds.maxX) {
        bounds.maxX = maxX + margin;
    }

    if (maxY + margin > bounds.maxY) {
        bounds.maxY = maxY + margin;
    }
}

function expandPoints(bounds: Bounds, points: readonly Point[], margin: number): void {
    for (const point of points) {
        expandBounds(bounds, point.x, point.y, point.x, point.y, margin);
    }
}

export function sidePoint(rect: Rect, side: Side): Point {
    return isVertical(side)
        ? { x: rect.x + rect.w / 2, y: side === 'top' ? rect.y : rect.y + rect.h }
        : { x: side === 'left' ? rect.x : rect.x + rect.w, y: rect.y + rect.h / 2 };
}

export function portPoint(rect: Rect, side: Side): Point {
    return push(sidePoint(rect, side), side, NODE_GAP);
}

/*
 * The route between two nodes: out of a side, around whatever lies between, into the facing one.
 *
 * The facing sides come first and are kept the moment they work, since that is the line a person
 * would draw. Only when something is in the way do the other sides of the two nodes get a turn: a
 * line that has to go around a node reads better leaving over the top than squeezing past its side.
 */
export function routeEdge(a: Rect, b: Rect, obstacles: readonly Obstacle[] = [], fixed: FixedSides & HeldHeights = {}): EdgeRoute {
    return route({ rect: a, gap: NODE_GAP, down: fixed.fromDown }, { rect: b, gap: NODE_GAP, down: fixed.toDown }, obstacles, fixed);
}

/*
 * Routes between two nodes against pre-grown obstacles (skipping the two endpoints by id) and
 * returns the world box of obstacles that could change the route if added, removed or moved.
 */
export function routePreparedEdge(
    a: Rect,
    b: Rect,
    obstacles: readonly GrownObstacle[],
    excludeFrom: string,
    excludeTo: string,
    fixed: FixedSides & HeldHeights = {}
): RoutedEdge {
    const blocked: Bounds[] = [];

    for (const obstacle of obstacles) {
        if (obstacle.id !== excludeFrom && obstacle.id !== excludeTo) {
            blocked.push(obstacle);
        }
    }

    const influence: Bounds = {
        minX: Math.min(a.x, b.x) - END_INFLUENCE_MARGIN,
        minY: Math.min(a.y, b.y) - END_INFLUENCE_MARGIN,
        maxX: Math.max(a.x + a.w, b.x + b.w) + END_INFLUENCE_MARGIN,
        maxY: Math.max(a.y + a.h, b.y + b.h) + END_INFLUENCE_MARGIN
    };

    const found = routeWithBlocked({ rect: a, gap: NODE_GAP, down: fixed.fromDown }, { rect: b, gap: NODE_GAP, down: fixed.toDown }, blocked, fixed, influence);

    return { route: found, influence };
}

/* How far down a left or right side a line meets the box, in world units from its top; the middle when absent. */
interface HeldHeights {
    fromDown?: number;
    toDown?: number;
}

/*
 * A line being drawn: it leaves its node the way a finished one does and ends under the pointer,
 * which is the one endpoint that keeps no gap. A node under the pointer is where the line is about
 * to land, so it is no longer in the way.
 */
export function routeDraft(a: Rect, point: Point, obstacles: readonly Obstacle[] = [], fixed: FixedSides = {}): EdgeRoute {
    const end = outsideOf(grow(a, NODE_GAP), point);
    return route(
        { rect: a, gap: NODE_GAP },
        { rect: { x: end.x, y: end.y, w: 0, h: 0 }, gap: 0 },
        obstacles.filter((obstacle) => !containsPoint(obstacle, end)),
        fixed
    );
}

/* The point itself, or where it leaves the box the nearest way: a line has no way to a pointer over its own node. */
function outsideOf(box: Bounds, point: Point): Point {
    if (point.x <= box.minX || point.x >= box.maxX || point.y <= box.minY || point.y >= box.maxY) {
        return point;
    }
    const exits: Point[] = [
        { x: box.minX, y: point.y },
        { x: box.maxX, y: point.y },
        { x: point.x, y: box.minY },
        { x: point.x, y: box.maxY }
    ];
    return exits.reduce((nearest, exit) =>
        Math.hypot(exit.x - point.x, exit.y - point.y) < Math.hypot(nearest.x - point.x, nearest.y - point.y) ? exit : nearest
    );
}

/* One end of a route: the box it belongs to, and how far out from its border the line stops. */
interface End {
    rect: Rect;
    gap: number;
    down?: number;
}

function endPoint(end: End, side: Side): Point {
    const point = sidePoint(end.rect, side);
    const held = end.down === undefined || isVertical(side) ? point : { x: point.x, y: end.rect.y + end.down };
    return push(held, side, end.gap);
}

function route(a: End, b: End, obstacles: readonly Obstacle[], fixed: FixedSides): EdgeRoute {
    const blocked = obstacles.map((obstacle) => grow(obstacle, OBSTACLE_MARGIN));

    return routeWithBlocked(a, b, blocked, fixed, null);
}

function routeWithBlocked(a: End, b: End, blocked: readonly Bounds[], fixed: FixedSides, influence: Bounds | null): EdgeRoute {
    /* The two nodes the line belongs to are in the way as much as any other: a route that leaves one
       side and comes back over the node it just left is no route. They keep the gap as their margin,
       so a leg may still run right beside the node it starts from. */
    const own = [grow(a.rect, a.gap), grow(b.rect, b.gap)];
    const candidates = sideCandidates(a.rect, b.rect, fixed);
    /* A canvas with no way through the others still gets a line that stays out from under its own
       two nodes; it tucks in behind the rest, which it is drawn under anyway. */
    const best = search(a, b, candidates, blocked, own, influence) ?? search(a, b, candidates, [], own, null);
    if (best !== null) {
        return pathThrough(best.points, best.sides);
    }
    // Nothing works, not even around the two nodes themselves: the line it would have drawn anyway.
    return pathThrough(plainRoute(a, b, candidates[0]!, blocked, influence), candidates[0]!);
}

function search(a: End, b: End, candidates: readonly SidePair[], blocked: readonly Bounds[], own: readonly Bounds[], influence: Bounds | null): Attempt | null {
    const closed = [...blocked, ...own];
    const facing = candidates[0]!;
    const direct = plainRoute(a, b, facing, closed, influence);
    // The plain line between the sides the two nodes face, which nothing has to beat when it is clear.
    if (fits(direct, facing, closed) && !detours(direct, blocked)) {
        return { points: direct, sides: facing, cost: 0 };
    }

    let best: Attempt | null = null;
    for (const sides of candidates) {
        const points = plainRoute(a, b, sides, closed, influence);
        if (fits(points, sides, closed)) {
            best = cheaper(best, points, sides, blocked);
        }
    }
    if (best === null || detours(best.points, blocked)) {
        /* The search gets a turn now: a line that has to go round reads better leaving over the top
           than coming back down to squeeze into the side it faces. Only the pairs whose ports lie
           nearest, since each one costs a search of its own. */
        for (const sides of nearestPairs(a, b, candidates)) {
            const points = routeAround(endPoint(a, sides[0]), sides[0], endPoint(b, sides[1]), sides[1], closed, influence);
            if (points !== null) {
                best = cheaper(best, points, sides, blocked);
            }
        }
    }
    return best;
}

/* A plain route that keeps clear of every node, and turns nowhere inside the piece either end keeps straight. */
function fits(points: readonly Point[], [fromSide, toSide]: SidePair, closed: readonly Bounds[]): boolean {
    if (!isClear(points, closed)) {
        return false;
    }
    const from = points[0]!;
    const to = points.at(-1)!;
    // Ends on the same axis meet in a channel, whose rail may sit in a gap narrower than two stubs but never behind a port.
    if (isVertical(fromSide) === isVertical(toSide)) {
        return outFrom(from, fromSide, points[1]!) > 0 && outFrom(to, toSide, points.at(-2)!) > 0;
    }
    return outFrom(from, fromSide, points[1]!) >= STUB && outFrom(to, toSide, points[1]!) >= STUB;
}

/* How far a point lies out from a port, along the way its side faces: negative is behind it. */
function outFrom(port: Point, side: Side, point: Point): number {
    return (point.x - port.x) * SIDE_NORMAL[side].x + (point.y - port.y) * SIDE_NORMAL[side].y;
}

/* Whether a route had to work for it: it turns more than a channel does, or it passes a node close by. */
function detours(points: readonly Point[], blocked: readonly Bounds[]): boolean {
    const straightened = straighten(points);
    return straightened.length > 4 || tight(straightened, blocked) > 0;
}

/* A route under consideration, by what it costs to read: the line itself plus every turn in it. */
interface Attempt {
    points: Point[];
    sides: SidePair;
    cost: number;
}

type SidePair = readonly [Side, Side];

function cheaper(best: Attempt | null, points: Point[], sides: SidePair, blocked: readonly Bounds[]): Attempt {
    const straightened = straighten(points);
    const legs = straightened.slice(1).map((point, index) => Math.hypot(point.x - straightened[index]!.x, point.y - straightened[index]!.y));
    const cost = legs.reduce((total, length) => total + length, 0) + (straightened.length - 2) * BEND_COST + tight(straightened, blocked) * TIGHT_COST;
    return best !== null && best.cost <= cost ? best : { points, sides, cost };
}

/*
 * The legs that pass a node they do not belong to closer than a gap a person would call room. A line
 * threading between two nodes reads worse than one going round them, however much shorter it is.
 */
function tight(points: readonly Point[], blocked: readonly Bounds[]): number {
    let count = 0;
    for (let index = 1; index < points.length; index++) {
        const from = points[index - 1]!;
        const to = points[index]!;
        const vertical = Math.abs(to.x - from.x) < Math.abs(to.y - from.y);
        const low = vertical ? Math.min(from.y, to.y) : Math.min(from.x, to.x);
        const high = vertical ? Math.max(from.y, to.y) : Math.max(from.x, to.x);
        const beside = vertical ? from.x : from.y;
        for (const box of blocked) {
            if ((vertical ? box.maxY : box.maxX) <= low || (vertical ? box.minY : box.minX) >= high) {
                continue;
            }
            const besideMin = vertical ? box.minX : box.minY;
            const besideMax = vertical ? box.maxX : box.maxY;
            const room = beside < besideMin ? besideMin - beside : beside > besideMax ? beside - besideMax : 0;
            if (room > 0 && room < TIGHT) {
                count++;
                break;
            }
        }
    }
    return count;
}

const OPPOSITE: Record<Side, Side> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };

/*
 * The pairs of sides a line may run between, the pair the two boxes face first. Each node offers the
 * side it faces the other with and both sides of the other axis: a line that has to go round a row of
 * nodes leaves over the top of it, whichever way the two happen to lie.
 */
function sideCandidates(a: Rect, b: Rect, fixed: FixedSides = {}): readonly SidePair[] {
    const from = centerOf(a);
    const to = centerOf(b);
    const across: SidePair = to.x >= from.x ? ['right', 'left'] : ['left', 'right'];
    const down: SidePair = to.y >= from.y ? ['bottom', 'top'] : ['top', 'bottom'];
    const [facing, other] = Math.abs(to.x - from.x) >= Math.abs(to.y - from.y) ? [across, down] : [down, across];
    // A port a person drew from is the only side that end gets, until the other node lies wholly behind it.
    const fromSides: readonly Side[] = holds(a, fixed.fromSide, b) ? [fixed.fromSide] : [facing[0], other[0], OPPOSITE[other[0]]];
    const toSides: readonly Side[] = holds(b, fixed.toSide, a) ? [fixed.toSide] : [facing[1], other[1], OPPOSITE[other[1]]];
    return fromSides.flatMap((fromSide) => toSides.map((toSide): SidePair => [fromSide, toSide]));
}

/*
 * Whether a side a person drew from still holds: not once the other node lies wholly behind it, where
 * the line could only wrap around both. The side stays stored, so it holds again once the nodes move back.
 */
function holds(rect: Rect, side: Side | undefined, other: Rect): side is Side {
    switch (side) {
        case undefined:
            return false;
        case 'top':
            return other.y < rect.y + rect.h;
        case 'bottom':
            return other.y + other.h > rect.y;
        case 'left':
            return other.x < rect.x + rect.w;
        case 'right':
            return other.x + other.w > rect.x;
    }
}

/* The pairs whose two ports lie closest, which is as much of the list as the search can pay for. */
function nearestPairs(a: End, b: End, candidates: readonly SidePair[]): readonly SidePair[] {
    return [...candidates].sort((one, other) => reach(a, b, one) - reach(a, b, other)).slice(0, SEARCHED_PAIRS);
}

function reach(a: End, b: End, [fromSide, toSide]: SidePair): number {
    const from = endPoint(a, fromSide);
    const to = endPoint(b, toSide);
    return Math.abs(to.x - from.x) + Math.abs(to.y - from.y);
}

function plainRoute(a: End, b: End, [fromSide, toSide]: SidePair, blocked: readonly Bounds[], influence: Bounds | null): Point[] {
    const from = endPoint(a, fromSide);
    const to = endPoint(b, toSide);
    const points = [from, ...between(from, fromSide, to, toSide, blocked, influence), to];

    if (influence !== null) {
        expandPoints(influence, points, INFLUENCE_MARGIN);
    }

    return points;
}

/* The turns between two endpoints: a channel when they face the same axis, one corner when they do not. */
function between(from: Point, fromSide: Side, to: Point, toSide: Side, blocked: readonly Bounds[], influence: Bounds | null): Point[] {
    const fromStub = push(from, fromSide, STUB);
    const toStub = push(to, toSide, STUB);
    // Two ports straight across from each other: the line between them is the route, however short.
    const lined = isVertical(fromSide) ? Math.abs(from.x - to.x) < 1 : Math.abs(from.y - to.y) < 1;
    if (lined && toSide === OPPOSITE[fromSide] && outFrom(from, fromSide, to) > 0 && !blocked.some((box) => crosses(from, to, box))) {
        return [];
    }
    if (isVertical(fromSide) === isVertical(toSide)) {
        return channel(fromStub, toStub, blocked, isVertical(fromSide), railWindow([fromStub, fromSide], [toStub, toSide]), influence);
    }
    return [isVertical(fromSide) ? { x: fromStub.x, y: toStub.y } : { x: toStub.x, y: fromStub.y }];
}

/*
 * Where the rail of a channel may run: past the stub of either end, never between a port and its
 * stub. Two ends leaving the same way have their window on the far side of both, which is what makes
 * a line over a row of nodes step clear of them instead of grazing their tops.
 */
function railWindow(...ends: readonly (readonly [Point, Side])[]): Window {
    let min = -Infinity;
    let max = Infinity;
    for (const [stub, side] of ends) {
        const rail = isVertical(side) ? stub.y : stub.x;
        if (side === 'bottom' || side === 'right') {
            min = Math.max(min, rail);
        } else {
            max = Math.min(max, rail);
        }
    }
    return { min, max };
}

/* The rails a channel may pick from, which is empty for two nodes with no room between them. */
interface Window {
    min: number;
    max: number;
}

/*
 * A connector onto its own node leaves the right side low and comes back in high, so the loop reads
 * as a run back into the node rather than as a line doubling over itself.
 */
export function selfRoute(rect: Rect): EdgeRoute {
    const x = rect.x + rect.w + NODE_GAP;
    const from = { x, y: rect.y + (rect.h / 4) * 3 };
    const to = { x, y: rect.y + rect.h / 4 };
    const out = x + STUB * 2;
    return pathThrough([from, { x: out, y: from.y }, { x: out, y: to.y }, to], ['right', 'right']);
}

function pathThrough(raw: readonly Point[], [fromSide, toSide]: SidePair): EdgeRoute {
    const points = straighten(raw);
    return {
        d: roundedPath(points, CORNER),
        from: points[0]!,
        to: points.at(-1)!,
        fromSide,
        toSide,
        mid: halfway(points)
    };
}

/*
 * The two turns of a route whose ends face the same axis: out to a rail between them, along it, and
 * back in. The rail slides off the middle when a node sits in the way. Ends that already line up
 * have no rail to slide, so that run only steps aside for what blocks the straight shot.
 */
function channel(from: Point, to: Point, blocked: readonly Bounds[], vertical: boolean, window: Window, influence: Bounds | null): Point[] {
    // The lane is the coordinate a leg keeps as it travels; the rail is the one the turns share.
    const laneOf = (point: Point): number => (vertical ? point.x : point.y);
    const railOf = (point: Point): number => (vertical ? point.y : point.x);
    const at = (lane: number, rail: number): Point => (vertical ? { x: lane, y: rail } : { x: rail, y: lane });

    if (Math.abs(laneOf(from) - laneOf(to)) < 1) {
        const blocking = blocked.filter((box) => crosses(from, to, box));
        if (blocking.length === 0) {
            return [];
        }
        /* The stubs are turns of their own here: the way around leaves the lane the ends share, so
           without them the first leg would cut across from the port to the corner. */
        const lane = sidestep(laneOf(from), blocking, vertical);
        return [from, at(lane, railOf(from)), at(lane, railOf(to)), to];
    }

    const rail = clearRail((railOf(from) + railOf(to)) / 2, from, to, blocked, vertical, window, influence);
    return [at(laneOf(from), rail), at(laneOf(to), rail)];
}

/* The rail nearest the middle that keeps all three legs clear, trying the far side of every node in the way. */
function clearRail(middle: number, from: Point, to: Point, blocked: readonly Bounds[], vertical: boolean, window: Window, influence: Bounds | null): number {
    const minLane = vertical ? Math.min(from.x, to.x) : Math.min(from.y, to.y);
    const maxLane = vertical ? Math.max(from.x, to.x) : Math.max(from.y, to.y);
    const corridor = blocked.filter((box) => (vertical ? box.minX < maxLane && box.maxX > minLane : box.minY < maxLane && box.maxY > minLane));
    // How far the leg out of either end runs before a node stops it; the rail has to lie within both.
    const open: Window = { min: -Infinity, max: Infinity };
    narrowToOpen(open, from, corridor, vertical);
    narrowToOpen(open, to, corridor, vertical);
    const clear = (rail: number): boolean => {
        if (rail < open.min || rail > open.max) {
            return false;
        }
        for (const box of corridor) {
            if ((vertical ? rail > box.minY && rail < box.maxY : rail > box.minX && rail < box.maxX) && hasRoom(box)) {
                return false;
            }
        }
        return true;
    };
    const free = window.min > window.max;
    // The middle of the two ends, kept out of the piece either one keeps straight.
    const preferred = free ? middle : Math.min(Math.max(middle, window.min), window.max);
    if (clear(preferred)) {
        return preferred;
    }
    let chosen: number | undefined;
    let lowest = preferred;
    let highest = preferred;
    const consider = (rail: number): void => {
        if (!free && (rail < window.min || rail > window.max)) {
            return;
        }
        lowest = Math.min(lowest, rail);
        highest = Math.max(highest, rail);
        // Two rails as far from the middle go to the lower one, so the order of the nodes never picks the route.
        const nearer = chosen === undefined ? 1 : Math.abs(chosen - preferred) - Math.abs(rail - preferred) || chosen - rail;
        if (nearer > 0 && clear(rail)) {
            chosen = rail;
        }
    };
    for (const box of corridor) {
        consider(vertical ? box.minY : box.minX);
        consider(vertical ? box.maxY : box.maxX);
    }
    for (const edge of [window.min, window.max]) {
        if (Number.isFinite(edge)) {
            consider(edge);
        }
    }

    if (influence !== null) {
        let lowRail = preferred;
        let highRail = preferred;

        if (chosen !== undefined) {
            const spread = Math.abs(chosen - preferred);
            lowRail = window.min > window.max ? preferred - spread : Math.max(window.min, preferred - spread);
            highRail = window.min > window.max ? preferred + spread : Math.min(window.max, preferred + spread);
        } else {
            lowRail = lowest;
            highRail = highest;
        }

        const minRail = Math.min(lowRail, vertical ? from.y : from.x, vertical ? to.y : to.x);
        const maxRail = Math.max(highRail, vertical ? from.y : from.x, vertical ? to.y : to.x);

        if (vertical) {
            expandBounds(influence, minLane, minRail, maxLane, maxRail, INFLUENCE_MARGIN);
        } else {
            expandBounds(influence, minRail, minLane, maxRail, maxLane, INFLUENCE_MARGIN);
        }
    }

    return chosen ?? preferred;
}

function hasRoom(box: Bounds): boolean {
    return box.maxX > box.minX && box.maxY > box.minY;
}

/* Keeps `open` to the rails a straight leg out of `end` reaches without running through a node. */
function narrowToOpen(open: Window, end: Point, corridor: readonly Bounds[], vertical: boolean): void {
    const lane = vertical ? end.x : end.y;
    const rail = vertical ? end.y : end.x;

    for (const box of corridor) {
        if ((vertical ? lane <= box.minX || lane >= box.maxX : lane <= box.minY || lane >= box.maxY) || !hasRoom(box)) {
            continue;
        }

        const low = vertical ? box.minY : box.minX;
        const high = vertical ? box.maxY : box.maxX;

        // An end inside a node satisfies both, which leaves no rail at all.
        if (rail > low) {
            open.min = Math.max(open.min, high);
        }

        if (rail < high) {
            open.max = Math.min(open.max, low);
        }
    }
}

/* The nearer side to pass a bundle of blocking nodes on, a step clear of the lane the two ends share. */
function sidestep(lane: number, blocking: readonly Bounds[], vertical: boolean): number {
    const near = Math.min(...blocking.map((box) => (vertical ? box.minX : box.minY)));
    const far = Math.max(...blocking.map((box) => (vertical ? box.maxX : box.maxY)));
    const step = lane - near <= far - lane ? near : far;
    return Math.abs(step - lane) >= STUB ? step : lane + (step < lane ? -STUB : STUB);
}

/*
 * The way around every node, found on the lanes the nodes themselves draw: the edges of each box and
 * the coordinates of the two ends. Every turn costs, so the route it settles on is the one with the
 * fewest bends among the short ones. `null` when there is no way through, or when the canvas is too
 * busy to look for one.
 */
function routeAround(from: Point, fromSide: Side, to: Point, toSide: Side, blocked: readonly Bounds[], influence: Bounds | null): Point[] | null {
    const start = push(from, fromSide, STUB);
    const goal = push(to, toSide, STUB);
    /* The room the route gets. What lies further out than this is not worth going round, and leaving
       it out of the lanes is what keeps a busy canvas from searching a lattice of everything. */
    const area: Bounds = {
        minX: Math.min(from.x, to.x) - DETOUR_ROOM,
        minY: Math.min(from.y, to.y) - DETOUR_ROOM,
        maxX: Math.max(from.x, to.x) + DETOUR_ROOM,
        maxY: Math.max(from.y, to.y) + DETOUR_ROOM
    };

    if (influence !== null) {
        expandBounds(influence, area.minX, area.minY, area.maxX, area.maxY, INFLUENCE_MARGIN);
    }
    const near = blocked.filter((box) => box.minX < area.maxX && box.maxX > area.minX && box.minY < area.maxY && box.maxY > area.minY);
    /* No turn inside a stub: the piece a line keeps straight out of a port is not a place to bend,
       or a route leaves the port and doubles back on itself a few units later. */
    const stubs = [
        [isVertical(fromSide), from, start],
        [isVertical(toSide), to, goal]
    ] as const;
    const outside = (lane: number, horizontal: boolean): boolean =>
        stubs.every(([vertical, port, stub]) => {
            if (vertical === horizontal) {
                return true;
            }
            const [low, high] = vertical ? [port.y, stub.y] : [port.x, stub.x];
            return lane <= Math.min(low, high) || lane >= Math.max(low, high);
        });
    const xs = lanes([from.x, start.x, goal.x, to.x, area.minX, area.maxX], near, true, area.minX, area.maxX).filter((lane) => outside(lane, true));
    const ys = lanes([from.y, start.y, goal.y, to.y, area.minY, area.maxY], near, false, area.minY, area.maxY).filter((lane) => outside(lane, false));
    if (xs.length > LANE_LIMIT || ys.length > LANE_LIMIT) {
        return null;
    }

    const width = xs.length;
    const height = ys.length;
    const startColumn = xs.indexOf(start.x);
    const startRow = ys.indexOf(start.y);
    const goalColumn = xs.indexOf(goal.x);
    const goalRow = ys.indexOf(goal.y);
    // A stub that ends inside the other one has no lane to start or finish on.
    if (startColumn === -1 || startRow === -1 || goalColumn === -1 || goalRow === -1) {
        return null;
    }
    const startVertex = startColumn * height + startRow;
    const goalVertex = goalColumn * height + goalRow;
    const fromNormal = SIDE_NORMAL[fromSide];
    const toNormal = SIDE_NORMAL[toSide];
    const shut = closedSteps(xs, ys, near);

    /* A state is a vertex reached along an axis, so a route that has to turn to carry on pays for it
       here and not once for the whole vertex. */
    const total = width * height * 2;
    const cost = new Float64Array(total).fill(Infinity);
    const cameFrom = new Int32Array(total).fill(-1);
    const done = new Uint8Array(total);

    const frontier: Frontier = { states: [], scores: [] };
    const first = startVertex * 2 + (isVertical(fromSide) ? 1 : 0);
    cost[first] = 0;
    pushState(frontier, first, Math.abs(start.x - goal.x) + Math.abs(start.y - goal.y));

    while (frontier.states.length > 0) {
        const state = popState(frontier);
        if (done[state] === 1) {
            continue;
        }
        done[state] = 1;
        const vertex = state >> 1;
        if (vertex === goalVertex) {
            return [from, ...trace(cameFrom, state, xs, ys), to];
        }
        const column = Math.trunc(vertex / height);
        const row = vertex - column * height;
        const x = xs[column]!;
        const y = ys[row]!;
        const reached = cost[state]!;
        const arrivedOn = state & 1;
        // Left, right, up, down: the order decides between two routes that cost the same.
        for (let step = 0; step < 4; step++) {
            const axis = step >> 1;
            const forward = (step & 1) === 1;
            const direction = forward ? 1 : -1;
            const dx = axis === 0 ? direction : 0;
            const dy = axis === 0 ? 0 : direction;
            const nextColumn = column + dx;
            const nextRow = row + dy;
            if (nextColumn < 0 || nextColumn >= width || nextRow < 0 || nextRow >= height) {
                continue;
            }
            const nextVertex = nextColumn * height + nextRow;
            // A step is kept by the vertex it starts from on the lower side.
            if (shut[(forward ? vertex : nextVertex) * 2 + axis] === 1) {
                continue;
            }
            const next = nextVertex * 2 + axis;
            if (done[next] === 1) {
                continue;
            }
            /* No turning back along a stub: the leg next to a node's border misses it, so without this
               a route leaves its port and runs straight back along that border. */
            if (
                (vertex === startVertex && dx === -fromNormal.x && dy === -fromNormal.y) ||
                (nextVertex === goalVertex && dx === toNormal.x && dy === toNormal.y)
            ) {
                continue;
            }
            const nextX = xs[nextColumn]!;
            const nextY = ys[nextRow]!;
            const walked = reached + Math.abs(nextX - x) + Math.abs(nextY - y) + (axis === arrivedOn ? 0 : BEND_COST);

            if (walked >= cost[next]!) {
                continue;
            }

            cost[next] = walked;
            cameFrom[next] = state;
            pushState(frontier, next, walked + (Math.abs(nextX - goal.x) + Math.abs(nextY - goal.y)));
        }
    }
    return null;
}

/*
 * The steps between two neighboring lanes that run through a node, by the vertex on the lower side and
 * the axis of the step. A node closes one block of the lattice, so marking those once is far less work
 * than asking every node about every step the search takes.
 */
function closedSteps(xs: readonly number[], ys: readonly number[], near: readonly Bounds[]): Uint8Array {
    const height = ys.length;
    const shut = new Uint8Array(xs.length * height * 2);

    for (const box of near) {
        if (box.maxX <= box.minX || box.maxY <= box.minY) {
            continue;
        }

        for (let column = 0; column < xs.length && xs[column]! < box.maxX; column++) {
            const inColumn = xs[column]! > box.minX;
            const towardsNext = column + 1 < xs.length && xs[column + 1]! > box.minX;

            if (!inColumn && !towardsNext) {
                continue;
            }

            for (let row = 0; row < height && ys[row]! < box.maxY; row++) {
                const state = (column * height + row) * 2;

                if (towardsNext && ys[row]! > box.minY) {
                    shut[state] = 1;
                }

                if (inColumn && row + 1 < height && ys[row + 1]! > box.minY) {
                    shut[state + 1] = 1;
                }
            }
        }
    }

    return shut;
}

/* The coordinates a route may turn on: the two ends and the sides of every node, in order, since the
   search walks them as neighbors. */
function lanes(seeds: readonly number[], blocked: readonly Bounds[], horizontal: boolean, low: number, high: number): number[] {
    const found: number[] = [];
    const add = (lane: number): void => {
        if (lane >= low && lane <= high && !found.includes(lane)) {
            found.push(lane);
        }
    };

    for (const seed of seeds) {
        add(seed);
    }

    for (const box of blocked) {
        add(horizontal ? box.minX : box.minY);
        add(horizontal ? box.maxX : box.maxY);
    }

    return found.sort((one, other) => one - other);
}

function trace(cameFrom: Int32Array, state: number, xs: readonly number[], ys: readonly number[]): Point[] {
    const points: Point[] = [];
    for (let step = state; step !== -1; step = cameFrom[step]!) {
        const vertex = step >> 1;
        points.push({ x: xs[Math.trunc(vertex / ys.length)]!, y: ys[vertex % ys.length]! });
    }
    return points.reverse();
}

interface Frontier {
    states: number[];
    scores: number[];
}

/* Two scores that are equal keep the order the heap had, so the route between equals stays the same one. */
function pushState({ states, scores }: Frontier, state: number, score: number): void {
    let child = states.length;
    states.push(state);
    scores.push(score);
    while (child > 0) {
        const parent = (child - 1) >> 1;
        if (scores[parent]! <= score) {
            break;
        }
        states[child] = states[parent]!;
        scores[child] = scores[parent]!;
        child = parent;
    }
    states[child] = state;
    scores[child] = score;
}

function popState({ states, scores }: Frontier): number {
    const top = states[0]!;
    const state = states.pop()!;
    const score = scores.pop()!;
    const count = states.length;
    if (count === 0) {
        return top;
    }
    let parent = 0;
    for (let left = 1; left < count; left = parent * 2 + 1) {
        const right = left + 1;
        const smallest = right < count && scores[right]! < scores[left]! ? right : left;
        if (scores[smallest]! >= score) {
            break;
        }
        states[parent] = states[smallest]!;
        scores[parent] = scores[smallest]!;
        parent = smallest;
    }
    states[parent] = state;
    scores[parent] = score;
    return top;
}

function isClear(points: readonly Point[], blocked: readonly Bounds[]): boolean {
    return points.every((point, index) => index === 0 || !blocked.some((box) => crosses(points[index - 1]!, point, box)));
}

/*
 * Whether the run from `a` to `b` passes through a node, by Liang-Barsky clipping: the run is kept
 * where it stays inside every edge's slab, and a slab that clips it away entirely means it misses.
 * A leg along the margin is a miss, which is what lets a route run right beside a node.
 */
function crosses(a: Point, b: Point, box: Bounds): boolean {
    if (box.maxX <= box.minX || box.maxY <= box.minY) {
        return false;
    }
    // A run wholly on one side of the box misses it, which is what nearly every pair on a busy canvas is.
    if (Math.max(a.x, b.x) <= box.minX || Math.min(a.x, b.x) >= box.maxX || Math.max(a.y, b.y) <= box.minY || Math.min(a.y, b.y) >= box.maxY) {
        return false;
    }

    // For an axis-aligned run, strict bounding overlap already proves it enters the box.
    if (a.x === b.x || a.y === b.y) {
        return true;
    }

    const dx = b.x - a.x;
    const dy = b.y - a.y;
    let enter = 0;
    let leave = 1;
    // The slabs one by one rather than as an array: this runs for every leg against every box, and an allocation per call was most of a search.
    for (let slab = 0; slab < 4; slab++) {
        const edge = slab === 0 ? -dx : slab === 1 ? dx : slab === 2 ? -dy : dy;
        const room = slab === 0 ? a.x - box.minX : slab === 1 ? box.maxX - a.x : slab === 2 ? a.y - box.minY : box.maxY - a.y;
        if (edge === 0) {
            if (room <= 0) {
                return false;
            }
            continue;
        }
        const t = room / edge;
        if (edge < 0) {
            enter = Math.max(enter, t);
        } else {
            leave = Math.min(leave, t);
        }
    }
    return enter < leave;
}

function straighten(points: readonly Point[]): Point[] {
    const kept: Point[] = [];
    for (const point of points) {
        const last = kept.at(-1);
        if (last !== undefined && Math.hypot(point.x - last.x, point.y - last.y) <= 0.5) {
            continue;
        }
        const before = kept.at(-2);
        if (last !== undefined && before !== undefined && (before.x - last.x) * (point.y - last.y) === (before.y - last.y) * (point.x - last.x)) {
            kept.pop();
        }
        kept.push(point);
    }
    return kept;
}

function roundedPath(points: readonly Point[], radius: number): string {
    if (points.length < 2) {
        return '';
    }
    let path = `M ${points[0]!.x} ${points[0]!.y}`;
    for (let i = 1; i < points.length - 1; i++) {
        const previous = points[i - 1]!;
        const current = points[i]!;
        const next = points[i + 1]!;
        const inLength = Math.hypot(current.x - previous.x, current.y - previous.y);
        const outLength = Math.hypot(next.x - current.x, next.y - current.y);
        const corner = Math.min(radius, inLength / 2, outLength / 2);
        const start = {
            x: current.x - ((current.x - previous.x) * corner) / inLength,
            y: current.y - ((current.y - previous.y) * corner) / inLength
        };
        const end = {
            x: current.x + ((next.x - current.x) * corner) / outLength,
            y: current.y + ((next.y - current.y) * corner) / outLength
        };
        path += ` L ${start.x} ${start.y} Q ${current.x} ${current.y} ${end.x} ${end.y}`;
    }
    const last = points.at(-1)!;
    return `${path} L ${last.x} ${last.y}`;
}

function halfway(points: readonly Point[]): Point {
    const legs = points.slice(1).map((point, index) => Math.hypot(point.x - points[index]!.x, point.y - points[index]!.y));
    let left = legs.reduce((total, length) => total + length, 0) / 2;
    for (const [index, length] of legs.entries()) {
        if (left <= length || index === legs.length - 1) {
            const ratio = length === 0 ? 0 : left / length;
            const from = points[index]!;
            const to = points[index + 1]!;
            return { x: from.x + (to.x - from.x) * ratio, y: from.y + (to.y - from.y) * ratio };
        }
        left -= length;
    }
    return points[0]!;
}
