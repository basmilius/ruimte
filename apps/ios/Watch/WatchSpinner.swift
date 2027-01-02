import SwiftUI

/// The `Spinner` of the phone, drawn step by step since watchOS has no layers of Core Animation.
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
