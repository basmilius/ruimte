import RuimteWatchLink
import RuimteWatchModel
import SwiftUI

struct WatchRoot: View {
    let ready: Bool
    @Environment(WatchModel.self) private var model
    @Environment(\.scenePhase) private var phase
    @Environment(\.isLuminanceReduced) private var dimmed
    @State private var now = Date.now

    var body: some View {
        content
            .environment(\.watchNow, now)
            // A `TimelineView` around a paged `TabView` with a `ForEach` never gets past the launch screen (watchOS 27).
            .task(id: phase) {
                while !Task.isCancelled {
                    now = .now
                    try? await Task.sleep(for: .seconds(30))
                }
            }
            // Always On is seen by anyone near the wrist, so it names no project and no command.
            .overlay { if dimmed, model.snapshot?.account == .signedIn { QuietPage() } }
            .foregroundStyle(WatchStyle.text)
            .onChange(of: phase, initial: true) { _, phase in
                if phase == .active, ready { Task { await model.activate() } }
            }
            .onChange(of: ready) { _, ready in
                if ready, phase == .active { Task { await model.activate() } }
            }
    }

    @ViewBuilder private var content: some View {
        if !ready {
            Color.black
        } else if model.signedOut {
            MessagePage(
                icon: "RuimteMark", title: "Not signed in", text: "Open Ruimte on your iPhone and sign in.")
        } else if model.snapshot == nil {
            if model.stale || model.readFailed && !model.reading {
                MessagePage(
                    icon: "smartphone", title: "iPhone not reachable",
                    text: "Bring your iPhone closer."
                ) {
                    RetryButton()
                }
            } else {
                Spinner(size: 40, label: String(localized: "Checking")).foregroundStyle(WatchStyle.running)
            }
        } else {
            HomePage()
        }
    }
}

struct RetryButton: View {
    var machineID: String?
    @Environment(WatchModel.self) private var model

    var body: some View {
        if model.phone == .connecting || model.reading {
            BusyBar(title: "Checking")
        } else {
            Button {
                Task {
                    if model.phone == .reachable { await model.read(machineID) } else { await model.retry() }
                }
            } label: {
                IconLabel("Try again", icon: "rotate-cw")
            }
            .buttonStyle(.watch())
            .handGestureShortcut(.primaryAction)
        }
    }
}

private struct QuietPage: View {
    @Environment(WatchModel.self) private var model

    var body: some View {
        let waiting = model.requests.count
        VStack(spacing: 4) {
            WatchIcon(name: waiting > 0 ? "hand" : "RuimteMark", size: 44)
                .foregroundStyle(waiting > 0 && !model.stale ? WatchStyle.needsYou : WatchStyle.text)
                .padding(.bottom, 4)
            Text(waiting > 0 ? "\(waiting) need you" : "Nothing needs you").font(.title3.weight(.semibold))
            if !model.working.isEmpty {
                Text("\(model.working.count) working").font(.caption).foregroundStyle(WatchStyle.muted)
            }
        }
        .opacity(0.7)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color.black)
        .ignoresSafeArea()
    }
}
