import AppKit
import ComputerUseCore
import QuartzCore

/// The name of an agent below its cursor, on the color of its project. It shows once several agents are at work.
@MainActor
public final class NameLabel {
    /// Which side of the hotspot it hangs on: right below it, unless that runs off the screen.
    public struct Placement: Equatable, Sendable {
        public var left = false
        public var above = false

        public init(left: Bool = false, above: Bool = false) {
            self.left = left
            self.above = above
        }

        /// `point` is the hotspot and `screen` the screen it is on, both global and y down.
        public static func of(width: CGFloat, at point: CGPoint, in screen: CGRect) -> Placement {
            let style = OverlayStyle.Label.self
            return Placement(
                left: point.x + style.offset.x + width + style.rim > screen.maxX,
                above: point.y + style.offset.y + style.height + style.rim > screen.maxY
            )
        }
    }

    public let layer = CALayer()
    public private(set) var width: CGFloat = 0
    private var shown: (name: String, color: ProjectColor)?

    init() {
        layer.anchorPoint = .zero
        layer.isHidden = true
        Layers.shadow(layer, OverlayStyle.Mark.shadow)
    }

    func show(_ name: String, color: ProjectColor) {
        layer.isHidden = false
        guard shown?.name != name || shown?.color != color else {
            return
        }
        shown = (name, color)
        layer.sublayers?.forEach { $0.removeFromSuperlayer() }
        let style = OverlayStyle.Label.self
        let text = Layers.text(name, font: .systemFont(ofSize: style.fontSize, weight: .medium), color: .hex(color.ink.rgb), origin: CGPoint(x: style.padding, y: 0), lineHeight: style.height)
        width = min(text.frame.width + 2 * style.padding, style.maxWidth)
        text.frame.size.width = width - 2 * style.padding
        text.truncationMode = .end
        let size = CGSize(width: width, height: style.height)
        for (inset, fill) in [(-style.rim, OverlayStyle.Ink.white), (0, .hex(color.rgb))] {
            let capsule = CAShapeLayer()
            let frame = CGRect(origin: .zero, size: size).insetBy(dx: inset, dy: inset)
            capsule.path = CGPath(roundedRect: frame, cornerWidth: frame.height / 2, cornerHeight: frame.height / 2, transform: nil)
            capsule.fillColor = fill
            layer.addSublayer(capsule)
        }
        layer.addSublayer(text)
        layer.bounds.size = size
    }

    func hide() {
        layer.isHidden = true
    }

    public func place(_ placement: Placement) {
        let style = OverlayStyle.Label.self
        layer.position = CGPoint(
            x: placement.left ? -style.gap - width : style.offset.x,
            y: placement.above ? -style.gap - style.height : style.offset.y
        )
    }
}
