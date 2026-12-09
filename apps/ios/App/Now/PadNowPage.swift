import RuimtePulsar
import SwiftUI

/// The Inbox on an iPad, beside the sidebar: the cards that wait on you on the left, and what works, finished and
/// comes up as rows in a column on the right. The same groups and rows as the iPhone's, answered in place the same way.
struct PadNowPage: View {
    let runtime: AppRuntime
    let now: NowModel
    let scheduled: ScheduledModel
    let open: (ProjectViewTarget) -> Void
    let openProject: (ProjectViewTarget) -> Void
    let openRoutine: (ScheduledRoute) -> Void
    let openRoutines: () -> Void
    let addMachine: () -> Void

    private static let rowsColumn: CGFloat = 360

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
                    MobileLoadingRow(String(localized: "Connecting to your machines"))
                        .frame(maxWidth: .infinity, minHeight: 160)
                }
            } else {
                HStack(alignment: .top, spacing: MobileSpacing.large) {
                    PageList { sections(board, date: timeline.date, part: .cards) }
                    PageList { sections(board, date: timeline.date, part: .rows) }
                        .frame(width: Self.rowsColumn)
                }
            }
        }
        .navigationTitle(String(localized: "Inbox"))
        .navigationBarTitleDisplayMode(.inline)
        .modifier(NowWatch(now: now))
        .onAppear { AppUsage.screen(.screenNow) }
    }

    private func sections(_ board: NowBoard, date: Date, part: InboxSections.Part) -> some View {
        InboxSections(
            runtime: runtime, now: now, board: board, routines: scheduled.board(now: date), date: date, open: open,
            openProject: openProject, openRoutine: openRoutine, openRoutines: openRoutines, part: part)
    }
}
