import RuimtePulsar
import RuimteShared
import SwiftUI

/// The Projects tab: the open projects of every machine in one list, each with the views that work, wait on you or just
/// finished under it so an active chat is one tap away, then what closed recently. A tap on a project opens it.
struct PhoneProjectsPage: View {
    let runtime: AppRuntime
    let projects: UnifiedProjects
    let now: NowModel
    let gitLines: ProjectGitLines
    /// Opens a project, with a sheet or page of it on top where one was asked for.
    let openProject: (MobileWorkspace, ProjectSheet?) -> Void
    let openView: (ProjectViewTarget) -> Void
    @State private var closing: UnifiedProjectRow?

    var body: some View {
        TimelineView(.periodic(from: .now, by: 60)) { timeline in
            PageList {
                if projects.open.isEmpty && (runtime.loading || projects.loading) {
                    MobileLoadingRow(String(localized: "Loading projects"))
                        .frame(maxWidth: .infinity, minHeight: 120)
                        .accessibilityIdentifier("projects.loading")
                } else if projects.open.isEmpty && projects.chats.isEmpty {
                    PageNote(
                        text: runtime.machines.isEmpty
                            ? String(localized: "Connect a machine to pick up your projects and chats.")
                            : String(localized: "Open a project on a machine, or pick one from Recent."))
                }
                let overviews = overviews
                let board = now.board
                PageGroup {
                    ForEach(overviews) { overview in
                        projectRows(overview, board: board, date: timeline.date)
                    }
                }
                recent
                if let problem = runtime.problem {
                    PageNote(text: problem).foregroundStyle(MobileStyle.statusError)
                }
            }
        }
        .task(id: projects.gitLinesKey) { await gitLines.refresh(projects.open, session: runtime.session(for:)) }
        .refreshable {
            await runtime.refreshMachines()
            projects.reconcile(runtime: runtime)
            await projects.refresh()
            await now.refresh()
            await gitLines.refresh(projects.open, session: runtime.session(for:))
        }
        .modifier(ProjectClosing(runtime: runtime, projects: projects, closing: $closing))
        .onAppear { AppUsage.screen(.screenProjects) }
    }

    private var overviews: [ProjectOverviewRow] {
        let activity = now.activity
        return ProjectOverview.rows(
            open: projects.open, chats: projects.chats, reach: { runtime.session(for: $0).linkState },
            activity: { activity[$0] }, git: { gitLines.line($0) })
    }

    /// Whether the rows say which machine they are on, which one machine has no need for.
    private var namesMachines: Bool {
        Set((projects.open + projects.chats + projects.recent).map(\.machine.id)).count > 1
    }

    /// A project, and under it what moves in it. Of an offline machine nothing is known to move, and its project stands
    /// in gray so its mark does not draw the eye.
    @ViewBuilder private func projectRows(_ overview: ProjectOverviewRow, board: NowBoard, date: Date) -> some View {
        let session = runtime.session(for: overview.row.machine)
        let offline = overview.reach == .offline
        Button {
            openProject(overview.row.workspace(runtime), nil)
        } label: {
            PageRow(title: overview.title, subtitle: subtitle(overview, date: date), muted: offline) {
                ProjectBadge(summary: overview.row.summary, session: session, chats: overview.isChats, size: 32)
                    .grayscale(offline ? 1 : 0)
                    .opacity(offline ? 0.5 : 1)
            } trailing: {
                HStack(spacing: MobileSpacing.small) {
                    if namesMachines { ProjectMachineMark(machine: overview.row.machine, session: session) }
                    PageChevron()
                }
            }
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(overview.accessibilityID)
        .contextMenu {
            ProjectMenu(
                row: overview.row, open: { openProject(overview.row.workspace(runtime), $0) },
                close: { closing = overview.row })
        }
        // What works, waits on you or just finished stands under its project, always; the rest is a tap away.
        ForEach(offline ? [] : ProjectOverview.moving(overview.row.id, board: board)) { entry in
            Button {
                openView(entry.target)
            } label: {
                PageRow(title: entry.title, indented: true) {
                    ViewGlyph(entry: entry)
                } trailing: {
                    HStack(spacing: MobileSpacing.small) {
                        EntryStateMark(entry: entry, date: date)
                    }
                }
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("projects.view.\(entry.target.itemID)")
        }
    }

    /// The branch and what moves, or since when its machine is away. The Chats of several machines share one title, so
    /// theirs starts with the machine.
    private func subtitle(_ overview: ProjectOverviewRow, date: Date) -> String? {
        let machine = overview.row.machine
        let session = runtime.session(for: machine)
        let name = overview.isChats && namesMachines ? session.endpoint.label ?? machine.name : nil
        if overview.reach == .offline {
            let away = MachineStateLine.state(
                reach: .offline, latency: nil, lastSeen: session.lastSeen, now: date)
            return [name, away].compactMap(\.self).joined(separator: " · ")
        }
        if overview.isChats { return [name, overview.detail].compactMap(\.self).joined(separator: " · ") }
        let parts = [overview.git?.branchName, overview.activity?.words]
        let line = parts.compactMap { $0 }.joined(separator: " · ")
        return line.isEmpty ? overview.detail : line
    }

    @ViewBuilder private var recent: some View {
        let rows = Array(projects.recent.prefix(5))
        if !rows.isEmpty {
            PageGroup(String(localized: "Recent"), topSpace: 34) {
                ForEach(rows) { row in
                    Button {
                        openProject(row.workspace(runtime), nil)
                    } label: {
                        PageRow(title: row.summary.name) {
                            PageGlyph(icon: "rotate-ccw-clock")
                        } trailing: {
                            if namesMachines {
                                ProjectMachineMark(machine: row.machine, session: runtime.session(for: row.machine))
                            }
                        }
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("projects.recent.\(row.id.projectID)")
                }
            }
        }
    }
}

/// A status, not a control, so it wears no glass and leaves the buttons beside it their own.
struct ProjectsUpdatingItem: ToolbarContent {
    var body: some ToolbarContent {
        ToolbarItem(id: "projects.updating", placement: .topBarTrailing) {
            MobileLoadingRow(String(localized: "Updating projects"))
        }
        .sharedBackgroundVisibility(.hidden)
    }
}
