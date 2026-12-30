import RuimtePulsar
import RuimteShared
import SwiftUI

/// The routines of the connected machines: what needs approval first, then the runs and each next run by day, then what
/// is paused, not scheduled or declined. Routines are made on the machine; the phone approves them, answers their runs,
/// pauses, resumes and starts one now.
struct ScheduledPage: View {
    let runtime: AppRuntime
    let model: ScheduledModel
    let open: (ScheduledRoute) -> Void
    let addMachine: () -> Void
    /// One project's routines, as its Routines pill opens them; nil for every routine.
    var filter: RoutineFilter?
    @Environment(\.sidebarRouter) private var sidebar

    var body: some View {
        TimelineView(.periodic(from: .now, by: 60)) { timeline in
            let board = model.board(now: timeline.date)
            PageList {
                if runtime.machines.isEmpty {
                    NoMachinesView(
                        runtime: runtime, description: Text("Connect a machine to see its routines."), add: addMachine)
                } else if board.isEmpty, !board.answered || model.connecting || model.problem != nil {
                    unanswered(board)
                } else if board.isEmpty {
                    ContentUnavailableView(
                        String(localized: "No routines"), lucideIcon: "clock",
                        description: Text("Routines you set up on a machine show up here."))
                } else {
                    RoutineAgendaList(
                        board: board, date: timeline.date, namesMachines: runtime.machines.count > 1, open: open,
                        filter: filter)
                }
                if board.answered, !board.outdated.isEmpty {
                    Text("Update Ruimte on \(board.outdated.formatted(.list(type: .and))) to see its routines here.")
                        .font(.footnote).foregroundStyle(MobileStyle.muted)
                }
            }
        }
        .navigationTitle(String(localized: "Routines"))
        // As the tab the title stands large; pushed in the iPad's sidebar or for one project it is a page.
        .navigationSubtitle(filter?.name ?? "")
        .navigationBarTitleDisplayMode(filter == nil && sidebar == nil ? .large : .inline)
        .refreshable { await model.refresh() }
        .modifier(ScheduledWatch(runtime: runtime, model: model))
        .onAppear { AppUsage.screen(.screenRoutines) }
    }

    @ViewBuilder private func unanswered(_ board: ScheduledBoard) -> some View {
        if model.connecting {
            MobileLoadingRow(String(localized: "Connecting to your machines"))
                .frame(maxWidth: .infinity, minHeight: 120)
        } else if let problem = model.problem {
            RoutinesUnreadView(problem: problem) { await model.refresh() }
        } else if !board.outdated.isEmpty {
            ContentUnavailableView(
                String(localized: "Your machine needs an update"), lucideIcon: "clock",
                description: Text(
                    "Update Ruimte on \(board.outdated.formatted(.list(type: .and))) to see its routines here."
                ))
        } else {
            ContentUnavailableView {
                Label(String(localized: "Machine unavailable"), lucideIcon: "triangle-alert", iconSize: 48)
            } description: {
                Text("Could not connect to your machine.")
            } actions: {
                Button("Try again") {
                    for feed in model.feeds.values where !feed.session.connected { feed.session.reconnect() }
                }
            }
        }
    }
}

/// Stands where routines would while a machine's list could not be read.
struct RoutinesUnreadView: View {
    let problem: String
    let retry: () async -> Void

    var body: some View {
        ContentUnavailableView {
            Label(String(localized: "Could not load routines"), lucideIcon: "triangle-alert", iconSize: 48)
        } description: {
            Text(verbatim: problem)
        } actions: {
            Button("Try again") { Task { await retry() } }
        }
    }
}

/// Reads the routines of every machine while the view shows. A home holds it too, so the badge on Now counts the runs
/// that wait without Scheduled open.
struct ScheduledWatch: ViewModifier {
    let runtime: AppRuntime
    let model: ScheduledModel

    func body(content: Content) -> some View {
        content
            .onAppear { model.appear(runtime: runtime) }
            .onDisappear { model.disappear() }
            .onChange(of: runtime.machines.map(\.id)) { model.reconcile(runtime: runtime) }
            .onChange(of: runtime.connectionRevision) { model.reconcile(runtime: runtime) }
    }
}
