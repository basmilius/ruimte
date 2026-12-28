import RuimtePulsar
import SwiftUI

/// The project list of the iPad's sidebar: each machine's open projects and its Chats under its name, then Recent.
struct ProjectsPage<Notice: View>: View {
    let runtime: AppRuntime
    let projects: UnifiedProjects
    let now: NowModel
    let gitLines: ProjectGitLines
    /// The view in the iPad's content, which its project's rows list and mark.
    var shown: SidebarShownView?
    let showRecent: () -> Void
    @ViewBuilder let notice: () -> Notice
    @Environment(\.openMobileWorkspace) private var openWorkspace

    var body: some View {
        MobileSidebarPage {
            notice()
            if !projects.open.isEmpty {
                ProjectGroupsList(runtime: runtime, groups: groups, board: now.board, shown: shown)
            } else if loadingProjects {
                Section {
                    MobileLoadingRow(String(localized: "Loading projects"))
                        .frame(maxWidth: .infinity, minHeight: 120)
                        .accessibilityIdentifier("projects.loading")
                }.listRowBackground(Color.clear).listRowSeparator(.hidden)
            } else {
                Section {
                    ContentUnavailableView {
                        Label(String(localized: "No open projects"), lucideIcon: "folders", iconSize: 48)
                    } description: {
                        Text(
                            runtime.machines.isEmpty
                                ? "Connect a machine to pick up your projects and chats."
                                : "Open a project on a machine, or pick one from Recent.")
                    }
                }.listRowBackground(Color.clear).listRowSeparator(.hidden)
            }
            sidebarActions
            if !connectionProblems.isEmpty {
                MobileSection("Connections") {
                    ForEach(connectionProblems, id: \.id) { machine in
                        VStack(alignment: .leading, spacing: 5) {
                            Text(machine.name).font(.subheadline.weight(.medium))
                            Text(projects.problems[machine.id] ?? "").font(.caption).foregroundStyle(MobileStyle.muted)
                            Button("Reconnect") { runtime.session(for: machine).reconnect() }.font(.subheadline)
                        }
                    }
                }
            }
            if let problem = runtime.problem {
                Section { Text(problem).font(.callout).foregroundStyle(MobileStyle.statusError) }
            }
        }
        .modifier(ProjectListWidth())
        .task(id: projects.gitLinesKey) { await refreshGitLines() }
        .refreshable {
            await runtime.refreshMachines()
            projects.reconcile(runtime: runtime)
            await projects.refresh()
            await now.refresh()
            await refreshGitLines()
        }
        .onAppear { AppUsage.screen(.screenProjects) }
    }

    private var connectionProblems: [Machine] {
        runtime.machines.filter { projects.problems[$0.id] != nil }
    }

    private var sidebarActions: some View {
        Section {
            MobileStyle.border.frame(height: 1).padding(.vertical, 10)
                .listRowInsets(EdgeInsets(top: 0, leading: 28, bottom: 0, trailing: 28))
                .accessibilityHidden(true)
            // Once a project is open, Chats stands in its machine's group.
            ForEach(projects.open.isEmpty ? projects.chats : []) { row in
                Button {
                    openWorkspace(row.workspace(runtime))
                } label: {
                    ChatsRowLabel(
                        title: String(localized: "Chats"),
                        detail: [
                            projects.chats.count > 1 ? row.machine.name : String(localized: "Earlier chats"),
                            row.connected ? nil : String(localized: "Offline"),
                        ].compactMap { $0 }.joined(separator: " · "),
                        icon: "messages-square")
                }
                .modifier(MobileSidebarRow())
                .accessibilityIdentifier("projects.chats.\(row.machine.id)")
            }
            Button(action: showRecent) {
                HStack(spacing: 12) {
                    Image(lucide: "clock-arrow-left").frame(width: 20, height: 20).frame(width: 32)
                    Text("Recent")
                }
                .modifier(MobileSidebarLabel(disclosure: true))
            }
            .modifier(MobileSidebarRow())
            .accessibilityIdentifier("projects.recent")
        }
    }

    private var groups: [ProjectMachineGroup] {
        let activity = now.activity
        return ProjectOverview.groups(
            open: projects.open, chats: projects.chats,
            reach: { runtime.session(for: $0).linkState },
            activity: { activity[$0] }, git: { gitLines.line($0) })
    }

    private func refreshGitLines() async {
        await gitLines.refresh(projects.open, session: runtime.session(for:))
    }

    private var loadingProjects: Bool {
        runtime.loading || projects.loading
            || (projects.open.isEmpty && projects.recent.isEmpty && !runtime.machines.isEmpty
                && !projects.hasConnectedMachine && runtime.problem == nil && projects.problems.isEmpty)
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
