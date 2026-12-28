import RuimtePulsar
import SwiftUI

/// The Inbox on an iPad, beside the sidebar: the iPhone's one list of groups, answered in place the same way, in a
/// column as wide as a chat's.
struct PadNowPage: View {
    let runtime: AppRuntime
    let now: NowModel
    let scheduled: ScheduledModel
    let open: (ProjectViewTarget) -> Void
    let openRoutine: (ScheduledRoute) -> Void
    let openProject: (ProjectViewTarget) -> Void
    let addMachine: () -> Void

    @State private var width: CGFloat = 0

    var body: some View {
        InboxPage(
            runtime: runtime, now: now, scheduled: scheduled, open: open, openRoutine: openRoutine,
            openProject: openProject, addMachine: addMachine
        )
        .contentMargins(.horizontal, max(0, (width - MobileMetrics.chatColumn) / 2), for: .scrollContent)
        .onGeometryChange(for: CGFloat.self) {
            $0.size.width
        } action: {
            width = $0
        }
        .navigationTitle(String(localized: "Inbox"))
        .navigationBarTitleDisplayMode(.inline)
    }
}
