import SwiftUI

/// Work in progress, as `Spinner` of `@adecore/ui` draws it, in the color of the text around it. With Reduce Motion
/// the bodies stand still.
struct Spinner: View {
    var size: CGFloat = 16
    /// What runs, read by VoiceOver. Left out where the words beside it already say so, which hides the spinner.
    var label: String?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        // The bodies are the mask, since a layer cannot read the color of the text around it.
        Rectangle().fill(.foreground)
            .mask { SpinnerBodies(still: reduceMotion) }
            .frame(width: size, height: size)
            .accessibilityElement()
            .accessibilityLabel(label ?? "")
            .accessibilityAddTraits(.isImage)
            .accessibilityHidden(label == nil)
    }
}

private struct SpinnerBodies: UIViewRepresentable {
    let still: Bool

    func makeUIView(context: Context) -> SpinnerBodiesView { SpinnerBodiesView() }

    func updateUIView(_ view: SpinnerBodiesView, context: Context) { view.still = still }
}

final class SpinnerBodiesView: LoopingLayersView {
    private let bodies = [CALayer(), CALayer()]
    /// Black does for a mask.
    var color = UIColor.black {
        didSet { paint() }
    }

    override init(frame: CGRect) {
        super.init(frame: frame)
        for body in bodies { layer.addSublayer(body) }
        paint()
    }

    private func paint() {
        for body in bodies { body.backgroundColor = color.cgColor }
    }

    override func place() {
        let scale = bounds.width / SpinnerMotion.box
        for (layer, body) in zip(bodies, SpinnerMotion.bodies(at: 0)) {
            let radius = body.radius * scale
            layer.bounds = CGRect(x: 0, y: 0, width: radius * 2, height: radius * 2)
            layer.cornerRadius = radius
            layer.position = CGPoint(x: body.center.x * scale, y: body.center.y * scale)
            layer.opacity = Float(body.opacity)
        }
    }

    override func loop() {
        let scale = bounds.width / SpinnerMotion.box
        for (index, layer) in bodies.enumerated() {
            let steps = SpinnerMotion.loop.map { $0[index] }
            let rest = steps[0].radius
            let group = CAAnimationGroup()
            group.animations = [
                Self.steps("position", steps.map { CGPoint(x: $0.center.x * scale, y: $0.center.y * scale) }),
                Self.steps("transform.scale", steps.map { $0.radius / rest }),
                Self.steps("opacity", steps.map(\.opacity)),
            ]
            group.loops(every: SpinnerMotion.period, frames: Float(1 / SpinnerMotion.step))
            layer.add(group, forKey: "spin")
        }
    }

    private static func steps(_ keyPath: String, _ values: [Any]) -> CAKeyframeAnimation {
        let animation = CAKeyframeAnimation(keyPath: keyPath)
        animation.values = values
        animation.calculationMode = .discrete
        animation.duration = SpinnerMotion.period
        return animation
    }
}
