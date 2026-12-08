import RuimtePulsar
import RuimteShared
import SwiftUI

/// The Projects tab: each machine's open projects, a project unfolding into the views that move so an active chat is
/// one tap away, then what closed recently.
struct PhoneProjectsPage: View {
    let runtime: AppRuntime
    let projects: UnifiedProjects
    let now: NowModel
    let gitLines: ProjectGitLines
    /// Opens a project, with a sheet or page of it on top where one was asked for.
    let openProject: (MobileWorkspace, ProjectSheet?) -> Void
    let openView: (ProjectViewTarget) -> Void
    @State private var folded = Set<UnifiedProjectRow.ID>()
    @State private var unfolded = Set<UnifiedProjectRow.ID>()
    @State private var closing: UnifiedProjectRow?
    @State private var problem: String?

    var body: some View {
        TimelineView(.periodic(from: .now, by: 60)) { timeline in
            PageList {
                if projects.open.isEmpty && projects.loading {
                    MobileLoadingRow(String(localized: "Loading projects"))
                        .frame(maxWidth: .infinity, minHeight: 120)
                        .accessibilityIdentifier("projects.loading")
                } else if projects.open.isEmpty && projects.chats.isEmpty {
                    PageNote(
                        text: runtime.machines.isEmpty
                            ? String(localized: "Connect a machine to pick up your projects and chats.")
                            : String(localized: "Open a project on a machine, or pick one from Recent."))
                }
                ForEach(groups) { group in
                    machineHeading(group)
                    ForEach(group.rows) { overview in
                        projectRows(overview, date: timeline.date)
                    }
                }
                recent
                if let problem = runtime.problem ?? problem {
                    PageNote(text: problem).foregroundStyle(MobileStyle.statusError)
                }
            }
        }
        .task(id: gitRequestKey) { await gitLines.refresh(projects.open, session: runtime.session(for:)) }
        .refreshable {
            await runtime.refreshMachines()
            projects.reconcile(runtime: runtime)
            await projects.refresh()
            await now.refresh()
        }
        .alert(
            String(localized: "Close this project?"), isPresented: $closing.isPresent(), presenting: closing
        ) { row in
            Button(String(localized: "Close project"), role: .destructive) { close(row) }
            Button(String(localized: "Cancel"), role: .cancel) {}
        } message: { _ in
            Text("Its terminals and chats stop on the machine, unless another window has it open.")
        }
        .onAppear { AppUsage.screen(.screenProjects) }
    }

    private var groups: [ProjectMachineGroup] {
        let activity = now.activity
        return ProjectOverview.groups(
            open: projects.open, chats: projects.chats,
            reach: { machine in
                let session = runtime.session(for: machine)
                return MachineLinkState(
                    connected: session.connected, route: session.route, failedAttempts: session.failedAttempts,
                    problem: session.problem)
            },
            activity: { activity[$0] }, git: { gitLines.line($0) })
    }

    private var gitRequestKey: String {
        projects.open.filter(\.connected).map { "\($0.id.machineID)/\($0.id.projectID)" }.joined(separator: "|")
    }

    private func machineHeading(_ group: ProjectMachineGroup) -> some View {
        PageSection(title: "") {
            EmptyView()
        }
        .overlay(alignment: .bottomLeading) {
            HStack(spacing: MobileSpacing.small) {
                switch group.reach {
                case .connected:
                    Circle().fill(MobileStyle.positive).frame(width: 6, height: 6)
                case .connecting, .offline:
                    Circle().stroke(MobileStyle.faint).frame(width: 6, height: 6)
                }
                Text(verbatim: group.machine.name)
            }
            .font(.footnote.weight(.semibold))
            .foregroundStyle(MobileStyle.muted)
            .padding(.horizontal, PageMetrics.margin)
            .padding(.bottom, 6)
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)
        }
    }

    /// The views of a project that move, in the order the Inbox has them: waiting, working, then finished.
    private func moving(_ overview: ProjectOverviewRow) -> [ProjectViewEntry] {
        let id = overview.row.id
        let board = now.board
        return (board.needsYou + board.working + board.finished).filter {
            $0.target.machineID == id.machineID && $0.target.projectID == id.projectID
        }
    }

    private func isUnfolded(_ overview: ProjectOverviewRow, moving: [ProjectViewEntry]) -> Bool {
        if unfolded.contains(overview.id) { return true }
        if folded.contains(overview.id) { return false }
        return !moving.isEmpty
    }

    @ViewBuilder private func projectRows(_ overview: ProjectOverviewRow, date: Date) -> some View {
        let moving = moving(overview)
        let open = isUnfolded(overview, moving: moving)
        let session = runtime.session(for: overview.row.machine)
        Button {
            toggle(overview, open: open)
        } label: {
            PageRow(title: overview.title, subtitle: subtitle(overview)) {
                ProjectBadge(summary: overview.row.summary, session: session, chats: overview.isChats, size: 32)
            } trailing: {
                HStack(spacing: MobileSpacing.small) {
                    if let activity = overview.activity {
                        if activity.needsYou > 0 { PageCount(count: activity.needsYou) }
                        if activity.working > 0, !open {
                            Spinner(size: 14, label: String(localized: "Working"))
                                .foregroundStyle(MobileStyle.statusRunning)
                        }
                    }
                    LucideIcon(name: open ? "chevron-up" : "chevron-down", size: 16)
                        .foregroundStyle(MobileStyle.faint)
                }
            }
        }
        .buttonStyle(.plain)
        .accessibilityHint(open ? Text("Folds the project") : Text("Shows the views that move"))
        .accessibilityIdentifier(overview.accessibilityID)
        .contextMenu { menu(overview) }
        if open {
            ForEach(moving.prefix(4)) { entry in
                Button {
                    openView(entry.target)
                } label: {
                    PageRow(title: entry.title, indented: true) {
                        MobileStatusGlyph(tone: tone(entry), symbol: entry.iconName)
                    } trailing: {
                        if let at = moment(entry) { Text(verbatim: Format.moment(at, now: date)) }
                    }
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("projects.view.\(entry.target.itemID)")
            }
            Button {
                openProject(overview.row.workspace(runtime), nil)
            } label: {
                PageRow(title: allViews(overview), indented: true, muted: true) {
                    PageGlyph(icon: "layout-grid", color: MobileStyle.faint)
                } trailing: {
                    PageChevron()
                }
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("projects.open.\(overview.id.projectID)")
        }
    }

    private func subtitle(_ overview: ProjectOverviewRow) -> String? {
        if overview.isChats { return overview.detail }
        let parts = [overview.git?.branchName, overview.activity?.words]
        let line = parts.compactMap { $0 }.joined(separator: " · ")
        return line.isEmpty ? overview.detail : line
    }

    private func allViews(_ overview: ProjectOverviewRow) -> String {
        let count = overview.activity?.views ?? 0
        return count > 0 ? String(localized: "All \(count) views") : String(localized: "Open project")
    }

    private func tone(_ entry: ProjectViewEntry) -> MobileTone {
        if entry.status == .needsYou { return .waiting }
        return entry.status == .running || entry.delegating ? .working : .done
    }

    private func moment(_ entry: ProjectViewEntry) -> Date? {
        let milliseconds = entry.waitingSince ?? entry.workingSince ?? entry.finishedAt
        return milliseconds.map { Date(timeIntervalSince1970: $0 / 1000) }
    }

    private func toggle(_ overview: ProjectOverviewRow, open: Bool) {
        var transaction = Transaction(animation: nil)
        transaction.disablesAnimations = true
        withTransaction(transaction) {
            if open {
                unfolded.remove(overview.id)
                folded.insert(overview.id)
            } else {
                folded.remove(overview.id)
                unfolded.insert(overview.id)
            }
        }
    }

    @ViewBuilder private func menu(_ overview: ProjectOverviewRow) -> some View {
        let workspace = overview.row.workspace(runtime)
        Button(String(localized: "New chat"), lucideIcon: "message-square-plus") { openProject(workspace, .newChat) }
        if !overview.isChats {
            Button(String(localized: "New view"), lucideIcon: "plus") { openProject(workspace, .newView) }
            Divider()
            Button(String(localized: "Files"), lucideIcon: "folder") { openProject(workspace, .files) }
            Button(String(localized: "Git"), lucideIcon: "git-branch") { openProject(workspace, .git) }
            Button(String(localized: "Launches"), lucideIcon: "rocket") { openProject(workspace, .launches) }
            Divider()
            Button(String(localized: "Project settings"), lucideIcon: "settings-2") {
                openProject(workspace, .settings)
            }
            Button(String(localized: "Close project…"), lucideIcon: "x", role: .destructive) {
                closing = overview.row
            }
        }
    }

    @ViewBuilder private var recent: some View {
        let rows = Array(projects.recent.prefix(5))
        if !rows.isEmpty {
            PageSection(String(localized: "Recent"))
            ForEach(rows) { row in
                Button {
                    openProject(row.workspace(runtime), nil)
                } label: {
                    PageRow(title: row.summary.name) {
                        PageGlyph(icon: "history")
                    } trailing: {
                        Text(verbatim: row.machine.name)
                    }
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("projects.recent.\(row.id.projectID)")
            }
        }
    }

    private func close(_ row: UnifiedProjectRow) {
        Task {
            do {
                _ = try await runtime.session(for: row.machine).rpc.request(
                    .projectClose, payload: .object(["projectId": .string(row.id.projectID)]))
                await projects.refresh()
            } catch {
                problem = error.localizedDescription
            }
        }
    }
}
