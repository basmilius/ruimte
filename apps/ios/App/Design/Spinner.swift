import SwiftUI

/// Work in progress, as `Spinner` of `@adecore/ui` draws it, in the color of the text around it. With Reduce Motion
/// the bodies stand still.
struct Spinner: View {
    var size: CGFloat = 16
    /// What runs, read by VoiceOver. Left out where the words beside it already say so, which hides the spinner.
    var label: String?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var scenePhase
    @State private var visible = false

    var body: some View {
        TimelineView(
            .animation(
                minimumInterval: SpinnerMotion.step, paused: reduceMotion || !visible || scenePhase != .active)
        ) { context in
            let time = reduceMotion ? 0 : context.date.timeIntervalSinceReferenceDate
            Canvas { graphics, canvas in
                let scale = canvas.width / SpinnerMotion.box
                for body in SpinnerMotion.bodies(at: time) {
                    let radius = body.radius * scale
                    var layer = graphics
                    layer.opacity = body.opacity
                    layer.fill(
                        Path(
                            ellipseIn: CGRect(
                                x: body.center.x * scale - radius, y: body.center.y * scale - radius,
                                width: radius * 2, height: radius * 2)),
                        with: .foreground)
                }
            }
        }
        .frame(width: size, height: size)
        .onAppear { visible = true }
        .onDisappear { visible = false }
        .accessibilityElement()
        .accessibilityLabel(label ?? "")
        .accessibilityAddTraits(.isImage)
        .accessibilityHidden(label == nil)
    }
}

/// The geometry and timing of `.spinner` in `@adecore/ui/theme.css`, in units of its box of 24: two bodies half a turn
/// apart on an ellipse whose plane slowly turns. A body on the far half shrinks and fades.
enum SpinnerMotion {
    struct Body: Equatable {
        let center: CGPoint
        let radius: CGFloat
        let opacity: Double
    }

    static let box: CGFloat = 24
    /// The motion moves in steps, so a spinner does not draw at the display's rate for as long as anything works.
    static let step: TimeInterval = 1.0 / 15

    private static let turnSteps = 24.0
    private static let planeSteps = 90.0
    private static let orbit = CGSize(width: 6.5, height: 3.6)
    private static let far = (scale: 0.62, opacity: 0.5)
    private static let nearScale = 1.12

    /// The bodies `time` seconds into the clock, which every spinner shares. At zero they stand as they rest.
    static func bodies(at time: TimeInterval) -> [Body] {
        // The margin keeps a time on a step from rounding down to the one before it.
        let steps = (time / step + 1e-6).rounded(.down)
        let turn = angle(steps, of: turnSteps)
        let plane = angle(steps, of: planeSteps)
        return [
            body(at: turn, radius: 4.4, plane: plane),
            body(at: turn + .pi, radius: 3.3, plane: plane),
        ]
    }

    private static func angle(_ steps: Double, of count: Double) -> Double {
        steps.truncatingRemainder(dividingBy: count) / count * 2 * .pi
    }

    private static func body(at angle: Double, radius: CGFloat, plane: Double) -> Body {
        let depth = (sin(angle) + 1) / 2
        let x = -cos(angle) * orbit.width
        let y = sin(angle) * orbit.height
        return Body(
            center: CGPoint(
                x: box / 2 + x * cos(plane) - y * sin(plane), y: box / 2 + x * sin(plane) + y * cos(plane)),
            radius: radius * (far.scale + (nearScale - far.scale) * depth),
            opacity: far.opacity + (1 - far.opacity) * depth)
    }
}
