import RuimtePulsar
import RuimteShared
import SwiftUI

/// The Inbox before any machine answered: connecting while each is on its first try, and the machines with Reconnect
/// once one of them failed.
struct InboxMachines: View {
    let runtime: AppRuntime
    let now: NowModel

    var body: some View {
        if now.unanswered {
            PageGroup(String(localized: "Machines")) {
                ForEach(runtime.machines, id: \.id) { machine in
                    InboxMachineRow(session: runtime.session(for: machine), problem: now.problem(on: machine.id)) {
                        Task { await now.reconnect(machine.id) }
                    }
                }
            }
        } else {
            MobileLoadingRow(String(localized: "Connecting to your machines"))
                .frame(maxWidth: .infinity, minHeight: 120)
        }
    }
}

private struct InboxMachineRow: View {
    let session: SharedMachineSession
    /// Why a machine that is connected still gave no answer.
    let problem: String?
    let reconnect: () -> Void

    var body: some View {
        HStack(spacing: 0) {
            PageRow(title: session.endpoint.label ?? session.machine.name, subtitle: state, muted: true) {
                PageGlyph(icon: session.icons.icon?.value ?? "server")
            }
            .accessibilityElement(children: .combine)
            if session.lost || problem != nil {
                Button("Reconnect", action: reconnect)
                    .buttonStyle(.mobileCapsuleSmall)
                    .padding(.trailing, PageMetrics.margin)
            }
        }
        .accessibilityIdentifier("inbox.machine.\(session.machine.id)")
    }

    private var state: String {
        if let problem { return problem }
        guard session.lost else { return String(localized: "Connecting") }
        return ProjectMachineHeading.state(reach: .offline, latency: nil, lastSeen: session.lastSeen)
    }
}
