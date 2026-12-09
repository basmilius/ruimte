import RuimtePulsar
import RuimteShared
import SwiftUI

/// The Projects tab: each machine's open projects, each with the views that work, wait on you or just finished under
/// it so an active chat is one tap away, then what closed recently. A tap on a project opens it.
struct PhoneProjectsPage: View {
    let runtime: AppRuntime
    let projects: UnifiedProjects
    let now: NowModel
    let gitLines: ProjectGitLines
    /// Opens a project, with a sheet or page of it on top where one was asked for.
    let openProject: (MobileWorkspace, ProjectSheet?) -> Void
    let openView: (ProjectViewTarget) -> Void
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
                let groups = groups
                ForEach(groups) { group in
                    Section {
                        machineHeading(group, first: group.id == groups.first?.id, date: timeline.date)
                        ForEach(group.rows) { overview in
                            projectRows(overview, offline: group.reach == .offline, date: timeline.date)
                        }
                    }
                    .listSectionSeparator(.hidden)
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
            open: projects.open, chats: projects.chats, reach: { runtime.session(for: $0).linkState },
            activity: { activity[$0] }, git: { gitLines.line($0) })
    }

    private var gitRequestKey: String {
        projects.open.filter(\.connected).map { "\($0.id.machineID)/\($0.id.projectID)" }.joined(separator: "|")
    }

    /// A machine's dot and name over its projects, with more room above it than a section has so each machine reads as
    /// a group of its own. An offline one says since when.
    private func machineHeading(_ group: ProjectMachineGroup, first: Bool, date: Date) -> some View {
        HStack(spacing: MobileSpacing.small) {
            switch group.reach {
            case .connected:
                Circle().fill(MobileStyle.positive).frame(width: 6, height: 6)
            case .connecting:
                Circle().stroke(MobileStyle.faint).frame(width: 6, height: 6)
            case .offline:
                Circle().fill(MobileStyle.faint).frame(width: 6, height: 6)
            }
            Text(verbatim: group.machine.name)
            Spacer(minLength: MobileSpacing.small)
            if group.reach == .offline, let since = runtime.session(for: group.machine).lastSeen {
                Text(
                    verbatim: ProjectMachineHeading.state(reach: .offline, latency: nil, lastSeen: since, now: date)
                )
                .fontWeight(.regular)
            }
        }
        .font(.footnote.weight(.semibold))
        .foregroundStyle(MobileStyle.muted)
        .padding(.horizontal, PageMetrics.margin)
        .padding(.top, first ? 18 : 34)
        .padding(.bottom, 6)
        .listRowSeparator(.hidden)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }

    /// The views of a project that move, in the order the Inbox has them: waiting, working, then finished.
    private func moving(_ overview: ProjectOverviewRow) -> [ProjectViewEntry] {
        let id = overview.row.id
        let board = now.board
        // The latest first, as the design orders them: what started working now above what waits since a while.
        return (board.needsYou + board.working + board.finished).filter {
            $0.target.machineID == id.machineID && $0.target.projectID == id.projectID
        }
        .sorted { (moment($0) ?? .distantFuture) > (moment($1) ?? .distantFuture) }
    }

    /// A project, and under it what moves in it. Of an offline machine nothing is known to move, and its project stands
    /// in gray so its mark does not draw the eye.
    @ViewBuilder private func projectRows(_ overview: ProjectOverviewRow, offline: Bool, date: Date) -> some View {
        let session = runtime.session(for: overview.row.machine)
        Button {
            openProject(overview.row.workspace(runtime), nil)
        } label: {
            PageRow(title: overview.title, subtitle: subtitle(overview), muted: offline) {
                ProjectBadge(summary: overview.row.summary, session: session, chats: overview.isChats, size: 32)
                    .grayscale(offline ? 1 : 0)
                    .opacity(offline ? 0.5 : 1)
            } trailing: {
                PageChevron()
            }
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(overview.accessibilityID)
        .contextMenu { menu(overview) }
        // What works, waits on you or just finished stands under its project, always; the rest is a tap away.
        ForEach(offline ? [] : moving(overview)) { entry in
            Button {
                openView(entry.target)
            } label: {
                PageRow(title: entry.title, indented: true) {
                    ViewGlyph(kind: entry.kind, icon: entry.iconName, provider: entry.agent?.provider)
                } trailing: {
                    HStack(spacing: MobileSpacing.small) {
                        if let at = moment(entry) { Text(verbatim: MobileTime.since(at, now: date)) }
                        MobileStateMark(tone: tone(entry))
                    }
                }
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("projects.view.\(entry.target.itemID)")
        }
    }

    private func subtitle(_ overview: ProjectOverviewRow) -> String? {
        if overview.isChats { return overview.detail }
        let parts = [overview.git?.branchName, overview.activity?.words]
        let line = parts.compactMap { $0 }.joined(separator: " · ")
        return line.isEmpty ? overview.detail : line
    }

    private func tone(_ entry: ProjectViewEntry) -> MobileTone {
        if entry.status == .needsYou { return .waiting }
        return entry.status == .running || entry.delegating ? .working : .done
    }

    private func moment(_ entry: ProjectViewEntry) -> Date? {
        if let milliseconds = entry.waitingSince ?? entry.workingSince ?? entry.finishedAt {
            return Date(timeIntervalSince1970: milliseconds / 1000)
        }
        // A turn tells no client when it started, so a working row reads as now, as on the project's page.
        return tone(entry) == .working ? .now : nil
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
            PageGroup(String(localized: "Recent"), topSpace: 34) {
                ForEach(rows) { row in
                    Button {
                        openProject(row.workspace(runtime), nil)
                    } label: {
                        PageRow(title: row.summary.name) {
                            PageGlyph(icon: "rotate-ccw-clock")
                        } trailing: {
                            Text(verbatim: row.machine.name)
                        }
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("projects.recent.\(row.id.projectID)")
                }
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
