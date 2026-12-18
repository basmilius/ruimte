import RuimtePulsar
import UIKit

/// A line between two canvas nodes as the desktop routes it when nothing stands in the way (`edge-route.ts`): out of
/// the sides the two nodes face, at right angles with rounded corners, into a head at the node it points to.
enum CanvasEdgeRoute {
    /// The sides two nodes face each other with: above or below each other when they do not overlap that way, else
    /// beside each other. A side a person drew the line from stays.
    static func facingSides(_ a: CGRect, _ b: CGRect, from: String?, to: String?) -> (from: String, to: String) {
        let stacked = b.minY >= a.maxY || a.minY >= b.maxY
        let natural: (String, String) =
            stacked
            ? (b.midY > a.midY ? ("bottom", "top") : ("top", "bottom"))
            : (b.midX > a.midX ? ("right", "left") : ("left", "right"))
        let known = ["top", "right", "bottom", "left"]
        return (
            from.flatMap { known.contains($0) ? $0 : nil } ?? natural.0,
            to.flatMap { known.contains($0) ? $0 : nil } ?? natural.1
        )
    }

    static func sidePoint(_ rect: CGRect, _ side: String) -> CGPoint {
        switch side {
        case "top": CGPoint(x: rect.midX, y: rect.minY)
        case "bottom": CGPoint(x: rect.midX, y: rect.maxY)
        case "left": CGPoint(x: rect.minX, y: rect.midY)
        default: CGPoint(x: rect.maxX, y: rect.midY)
        }
    }

    static func push(_ point: CGPoint, _ side: String, _ distance: CGFloat) -> CGPoint {
        let direction = normal(side)
        return CGPoint(x: point.x + direction.x * distance, y: point.y + direction.y * distance)
    }

    /// The corners of a line that leaves along one side's normal and arrives against the other's.
    static func legs(from start: CGPoint, fromSide: String, to end: CGPoint, toSide: String) -> [CGPoint] {
        switch (isVertical(fromSide), isVertical(toSide)) {
        case (true, true):
            let middle = (start.y + end.y) / 2
            return [start, CGPoint(x: start.x, y: middle), CGPoint(x: end.x, y: middle), end]
        case (false, false):
            let middle = (start.x + end.x) / 2
            return [start, CGPoint(x: middle, y: start.y), CGPoint(x: middle, y: end.y), end]
        case (true, false):
            return [start, CGPoint(x: start.x, y: end.y), end]
        case (false, true):
            return [start, CGPoint(x: end.x, y: start.y), end]
        }
    }

    static func rounded(_ points: [CGPoint], radius: CGFloat) -> UIBezierPath {
        let path = UIBezierPath()
        guard let first = points.first else { return path }
        path.move(to: first)
        for index in points.indices.dropFirst().dropLast() {
            let corner = points[index]
            let before = points[index - 1]
            let after = points[index + 1]
            let inLength = hypot(corner.x - before.x, corner.y - before.y)
            let outLength = hypot(after.x - corner.x, after.y - corner.y)
            let bend = min(radius, inLength / 2, outLength / 2)
            guard bend > 0.5 else {
                path.addLine(to: corner)
                continue
            }
            path.addLine(
                to: CGPoint(
                    x: corner.x - (corner.x - before.x) / inLength * bend,
                    y: corner.y - (corner.y - before.y) / inLength * bend))
            path.addQuadCurve(
                to: CGPoint(
                    x: corner.x + (after.x - corner.x) / outLength * bend,
                    y: corner.y + (after.y - corner.y) / outLength * bend),
                controlPoint: corner)
        }
        if let last = points.last { path.addLine(to: last) }
        return path
    }

    /// A chevron at a line's end, pointing into the node across `side`, added to the heads stroked together.
    static func addHead(at point: CGPoint, side: String, to path: UIBezierPath) {
        let outward = normal(side)
        let back = CGPoint(x: point.x + outward.x * 7, y: point.y + outward.y * 7)
        let across = CGPoint(x: -outward.y * 5, y: outward.x * 5)
        path.move(to: CGPoint(x: back.x + across.x, y: back.y + across.y))
        path.addLine(to: point)
        path.addLine(to: CGPoint(x: back.x - across.x, y: back.y - across.y))
    }

    /// Whether a line between two nodes can reach into the viewport: it never leaves their frames by more than its
    /// gap and head.
    static func reaches(_ a: CGRect, _ b: CGRect, into viewport: CGRect) -> Bool {
        a.union(b).insetBy(dx: -20, dy: -20).intersects(viewport)
    }

    /// The lines a canvas draws, in edge order: each edge between two nodes it holds, with the first later edge that
    /// runs back between the same two, which the line shares as a head at both ends.
    static func lines(_ edges: [StoredCanvasViewEdgesItem], nodes: Set<String>) -> [CanvasEdgeLine] {
        var byEnds: [CanvasEdgeEnds: [Int]] = [:]
        for (index, edge) in edges.enumerated() {
            byEnds[CanvasEdgeEnds(from: edge.from, to: edge.to), default: []].append(index)
        }
        // Every edge before the one at hand is taken, so a cursor per pair of ends only moves forward.
        var cursors: [CanvasEdgeEnds: Int] = [:]
        var taken = [Bool](repeating: false, count: edges.count)
        var lines: [CanvasEdgeLine] = []
        for (index, edge) in edges.enumerated() where !taken[index] {
            taken[index] = true
            guard edge.from != edge.to, nodes.contains(edge.from), nodes.contains(edge.to) else { continue }
            let reverse = CanvasEdgeEnds(from: edge.to, to: edge.from)
            var back: Int?
            if let candidates = byEnds[reverse] {
                var cursor = cursors[reverse] ?? 0
                while cursor < candidates.count, taken[candidates[cursor]] { cursor += 1 }
                if cursor < candidates.count {
                    back = candidates[cursor]
                    taken[candidates[cursor]] = true
                }
                cursors[reverse] = cursor
            }
            lines.append(CanvasEdgeLine(edge: index, back: back))
        }
        return lines
    }

    /// Halfway along the line's length, where its label sits.
    static func middle(of points: [CGPoint]) -> CGPoint {
        let lengths = zip(points, points.dropFirst()).map { hypot($1.x - $0.x, $1.y - $0.y) }
        var left = lengths.reduce(0, +) / 2
        for (index, length) in lengths.enumerated() {
            if left <= length, length > 0 {
                let start = points[index]
                let end = points[index + 1]
                return CGPoint(
                    x: start.x + (end.x - start.x) * left / length, y: start.y + (end.y - start.y) * left / length)
            }
            left -= length
        }
        return points.first ?? .zero
    }

    private static func normal(_ side: String) -> CGPoint {
        switch side {
        case "top": CGPoint(x: 0, y: -1)
        case "bottom": CGPoint(x: 0, y: 1)
        case "left": CGPoint(x: -1, y: 0)
        default: CGPoint(x: 1, y: 0)
        }
    }

    private static func isVertical(_ side: String) -> Bool { side == "top" || side == "bottom" }
}

/// One line on a canvas, by the index of its edge, and of the edge running back that gives it a second head.
struct CanvasEdgeLine: Equatable {
    let edge: Int
    let back: Int?
}

private struct CanvasEdgeEnds: Hashable {
    let from: String
    let to: String
}
