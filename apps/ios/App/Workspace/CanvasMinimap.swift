import RuimtePulsar
import RuimteShared
import SwiftUI

/// Where the world lands on the minimap, as the desktop's `minimap-geometry.ts` places it: a point on the map is the
/// world point times `scale`, plus `x` and `y`.
struct CanvasMinimapScale: Equatable {
    var scale: CGFloat
    var x: CGFloat
    var y: CGFloat

    /// A rect at the edge of the map keeps its outline.
    private static let inset: CGFloat = 8

    /// The part of the world the map shows: every node and what the screen shows, so the frame never leaves the map.
    init(nodes: CGRect?, shown: CGRect, size: CGSize) {
        let world = nodes.map { $0.union(shown) } ?? shown
        scale = min(
            (size.width - Self.inset * 2) / max(world.width, 1), (size.height - Self.inset * 2) / max(world.height, 1))
        x = (size.width - world.width * scale) / 2 - world.minX * scale
        y = (size.height - world.height * scale) / 2 - world.minY * scale
    }

    func onMap(_ rect: CGRect) -> CGRect {
        CGRect(x: rect.minX * scale + x, y: rect.minY * scale + y, width: rect.width * scale, height: rect.height * scale)
    }

    func world(_ point: CGPoint) -> CGPoint {
        CGPoint(x: (point.x - x) / scale, y: (point.y - y) / scale)
    }
}

/// A map of the whole canvas in its corner, which a person turns on in the canvas's menu. A tap looks at that spot
/// and a drag of the frame pans, at the zoom the canvas has, as on the desktop.
struct CanvasMinimap: View {
    /// The canvas as the project holds it, whose collapsed groups hide what they hold.
    let canvas: JSONValue
    /// What the screen shows, in canvas coordinates.
    let shown: CGRect
    let needingYou: Set<String>
    let panLocked: Bool
    let look: (CGPoint) -> Void
    /// The map holds still under a drag, or the frame would run away from the finger as the world grows.
    @State private var drag: (scale: CanvasMinimapScale, grab: CGSize)?

    private var size: CGSize { MobileDevice.isPad ? CGSize(width: 180, height: 120) : CGSize(width: 150, height: 100) }

    /// Groups first, so a frame lies under the nodes in it.
    private var mapped: [JSONValue] {
        let hidden = CanvasEditing.hiddenIDs(in: canvas)
        let nodes = canvas.list("nodes").filter { !hidden.contains($0.stableID) }
        return nodes.filter { $0.text("kind") == "group" } + nodes.filter { $0.text("kind") != "group" }
    }

    var body: some View {
        let nodes = mapped
        let bounds = nodes.map(CanvasEditing.rect).reduce(CGRect.null) { $0.union($1) }
        let scale = drag?.scale ?? CanvasMinimapScale(nodes: bounds.isNull ? nil : bounds, shown: shown, size: size)
        Canvas { context, _ in
            for node in nodes {
                let rect = scale.onMap(CanvasEditing.rect(node))
                let shape = Path(roundedRect: rect, cornerRadius: min(3, rect.width / 4, rect.height / 4))
                let color = Self.color(node)
                if node.text("kind") == "group" {
                    context.stroke(shape, with: .color(color), lineWidth: 1)
                } else {
                    context.fill(shape, with: .color(color.opacity(0.5)))
                }
            }
            for node in nodes where needingYou.contains(node.stableID) {
                let rect = scale.onMap(CanvasEditing.rect(node))
                context.fill(
                    Path(ellipseIn: CGRect(x: rect.midX - 3, y: rect.midY - 3, width: 6, height: 6)),
                    with: .color(MobileStyle.statusNeedsYou))
            }
            let frame = Path(roundedRect: scale.onMap(shown), cornerRadius: 2)
            context.fill(frame, with: .color(MobileStyle.text.opacity(0.06)))
            context.stroke(frame, with: .color(MobileStyle.muted), lineWidth: 1)
        }
        .frame(width: size.width, height: size.height)
        .clipShape(RoundedRectangle(cornerRadius: 14))
        .padding(4)
        .glassEffect(.regular, in: RoundedRectangle(cornerRadius: 18))
        .contentShape(RoundedRectangle(cornerRadius: 18))
        .gesture(
            DragGesture(minimumDistance: 0)
                .onChanged { value in
                    let point = CGPoint(x: value.location.x - 4, y: value.location.y - 4)
                    if drag == nil {
                        let frame = scale.onMap(shown)
                        // Where in the frame the finger took hold, so the frame does not jump under it.
                        let grab =
                            frame.contains(point) ? CGSize(width: point.x - frame.midX, height: point.y - frame.midY) : .zero
                        drag = (scale, grab)
                    }
                    guard let drag else { return }
                    look(drag.scale.world(CGPoint(x: point.x - drag.grab.width, y: point.y - drag.grab.height)))
                }
                .onEnded { _ in drag = nil },
            isEnabled: !panLocked
        )
        .accessibilityElement()
        .accessibilityLabel(Text("Canvas map"))
    }

    /// A node in the color a person gave it, a note in its paper's; the faint neutral without one.
    private static func color(_ node: JSONValue) -> Color {
        let accent = node["accent"]?.stringValue
        let chosen =
            node.text("kind") == "note"
            ? RuimteColors.notePaper(accent: accent, color: node["color"]?.stringValue) : accent
        return chosen.flatMap(MobileStyle.nodeAccentColor).map { Color(uiColor: $0) } ?? MobileStyle.faint
    }
}
