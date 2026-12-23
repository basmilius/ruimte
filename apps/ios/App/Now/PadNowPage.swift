import RuimtePulsar
import SwiftUI

/// The Inbox on an iPad, beside the sidebar: the iPhone's one list of groups, answered in place the same way, in a
/// column as wide as a chat's.
struct PadNowPage: View {
    let runtime: AppRuntime
    let now: NowModel
    let scheduled: ScheduledModel
    let open: (ProjectViewTarget) -> Void
    let openProject: (ProjectViewTarget) -> Void
    let addMachine: () -> Void

    @State private var width: CGFloat = 0

    var body: some View {
        TimelineView(.periodic(from: .now, by: 60)) { timeline in
            let board = now.board
            if runtime.machines.isEmpty {
                PageList {
                    NoMachinesView(
                        description: Text("Connect a machine to see what your agents are doing."), add: addMachine)
                }
            } else if !now.loaded && board.isEmpty {
                PageList {
                    InboxMachines(runtime: runtime, now: now)
                }
                .contentMargins(.horizontal, max(0, (width - MobileMetrics.chatColumn) / 2), for: .scrollContent)
            } else {
                PageList {
                    InboxSections(
                        runtime: runtime, now: now, board: board, routines: scheduled.board(now: timeline.date),
                        date: timeline.date, open: open, openProject: openProject)
                }
                .contentMargins(.horizontal, max(0, (width - MobileMetrics.chatColumn) / 2), for: .scrollContent)
            }
        }
        .onGeometryChange(for: CGFloat.self) {
            $0.size.width
        } action: {
            width = $0
        }
        .navigationTitle(String(localized: "Inbox"))
        .navigationBarTitleDisplayMode(.inline)
        .modifier(NowWatch(now: now))
        .onAppear { AppUsage.screen(.screenNow) }
    }
}
