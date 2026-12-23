import RuimteWatchModel
import SwiftUI
import WatchKit

/// Allows only after a hold of one second, so a sleeve, a drop of rain or a tap while scrolling does not. No gesture of
/// the system presses it: Double Tap has no button on its page, and an assistive activation asks to confirm instead.
struct HoldToAllowButton: View {
    /// What the hold is about. Another subject under the finger ends it.
    let subject: String
    let allow: () -> Void
    let confirm: () -> Void

    @State private var gate = HoldGate()
    @State private var ticking: Task<Void, Never>?
    @GestureState private var pressed = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.isLuminanceReduced) private var dimmed
    @Environment(\.scenePhase) private var phase

    var body: some View {
        Text(gate.holding ? "Keep holding" : "Hold to Allow")
            .font(.body.weight(.semibold)).lineLimit(2).minimumScaleFactor(0.7)
            .multilineTextAlignment(.center)
            .padding(.horizontal, 8)
            .frame(maxWidth: .infinity).frame(height: 44)
            .background {
                TimelineView(.animation(paused: !gate.holding)) { context in
                    GeometryReader { geometry in
                        WatchStyle.accent.frame(width: geometry.size.width * shown(gate.progress(at: context.date)))
                    }
                }
                .background(WatchStyle.hold)
            }
            .clipShape(Capsule())
            .contentShape(Capsule())
            .foregroundStyle(.white)
            .gesture(
                DragGesture(minimumDistance: 0)
                    .updating($pressed) { _, pressed, _ in pressed = true }
                    .onChanged { value in
                        gate.move(distance: hypot(value.translation.width, value.translation.height))
                        if !gate.holding { stop() }
                    }
            )
            .onChange(of: pressed) { _, pressed in if pressed { start() } else { stop() } }
            .onChange(of: subject) { stop() }
            .onChange(of: dimmed) { stop() }
            .onChange(of: phase) { stop() }
            .onDisappear { stop() }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text("Allow"))
            .accessibilityHint(Text("Asks you to confirm"))
            .accessibilityAddTraits(.isButton)
            .accessibilityAction(.default, confirm)
    }

    /// The fill says how far the hold is, so with Reduce Motion it still moves, in steps.
    private func shown(_ progress: Double) -> Double {
        reduceMotion ? (progress * Double(HoldGate.steps)).rounded(.down) / Double(HoldGate.steps) : progress
    }

    private func start() {
        gate.press(subject, at: .now)
        ticking?.cancel()
        ticking = Task {
            for step in 1...HoldGate.steps {
                do { try await Task.sleep(for: .seconds(HoldGate.duration / Double(HoldGate.steps))) } catch { return }
                if step < HoldGate.steps { WKInterfaceDevice.current().play(.click) }
            }
            while gate.holding, !Task.isCancelled {
                if gate.completes(subject, at: .now) {
                    allow()
                    return
                }
                do { try await Task.sleep(for: .milliseconds(10)) } catch { return }
            }
        }
    }

    private func stop() {
        ticking?.cancel()
        ticking = nil
        gate.cancel()
    }
}
