import RuimtePulsar
import SwiftUI

/// The iPad's sidebar: New chat and the avatar in its bar, Search as a field that opens the palette, Inbox, Machines
/// and Routines, then the open projects with what moves in each under it. A view opened from here stands in the
/// content and leaves the list where it is; a project opened itself is pushed in it with all its views, and going
/// back brings the list again.
struct PadSidebar: View {
    let runtime: AppRuntime
    let projects: UnifiedProjects
    let now: NowModel
    let scheduled: ScheduledModel
    @Bindable var router: PadRouter
    let gitLines: ProjectGitLines
    let settingsLink: SettingsLink
    let openPalette: () -> Void
    let open: (ProjectViewTarget) -> Void

    var body: some View {
        NavigationStack {
            ProjectsPage(
                runtime: runtime, projects: projects, embedded: true, now: now, gitLines: gitLines, shown: shown,
                showRecent: { router.detail = .recentlyClosed }
            ) {
                Section {
                    SidebarSearchField(open: openPalette)
                        .listRowInsets(EdgeInsets(top: 0, leading: 22, bottom: MobileSpacing.small, trailing: 22))
                    row(String(localized: "Inbox"), icon: "inbox", detail: .now, id: "sidebar.now") {
                        let waiting = now.waiting(with: scheduled)
                        if waiting > 0 {
                            PageCount(count: waiting).accessibilityLabel("\(waiting) need you")
                        }
                    }
                    row(String(localized: "Machines"), icon: "server", detail: .machines, id: "sidebar.machines") {
                        EmptyView()
                    }
                    row(
                        String(localized: "Routines"), icon: "calendar-clock", detail: .scheduled,
                        id: "sidebar.routines"
                    ) {
                        EmptyView()
                    }
                }
                .listSectionSeparator(.hidden)
            }
            .navigationTitle("")
            .navigationBarTitleDisplayMode(.inline)
            // The sidebar's own toggle stands first in its bar, where the system's would stand last.
            .toolbar(removing: .sidebarToggle)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    SidebarToggle(router: router, hides: true)
                }
                if !runtime.machines.isEmpty {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button {
                            router.newChat = true
                        } label: {
                            Image(lucide: "message-square-plus").accessibilityLabel("New chat")
                        }
                        .accessibilityIdentifier("pad.newChat")
                        .popover(isPresented: $router.newChat, arrowEdge: .top) {
                            NowNewChatSheet(runtime: runtime, now: now, project: chatProject, opened: open)
                                .frame(minWidth: 380, idealWidth: 420, minHeight: 480)
                                .modifier(MobileSheetSurface())
                        }
                    }
                }
                SettingsToolbarItem(link: settingsLink)
            }
            .alert(
                String(localized: "Close this project?"), isPresented: $router.closingProject.isPresent(),
                presenting: router.closingProject
            ) { row in
                Button(String(localized: "Close project"), role: .destructive) { close(row) }
                Button(String(localized: "Cancel"), role: .cancel) {}
            } message: { _ in
                Text("Its terminals and chats stop on the machine, unless another window has it open.")
            }
            .alert(
                String(localized: "Could not close the project"), isPresented: $router.closeProblem.isPresent(),
                presenting: router.closeProblem
            ) { _ in
                Button("OK", role: .cancel) {}
            } message: { problem in
                Text(problem)
            }
            .navigationDestination(isPresented: browsing) {
                if let project = router.project {
                    WorkspacePage(navigation: project, navigator: router).id(project.id)
                        // Pushed in the sidebar, it would bring the system's toggle back for the length of the pop.
                        .toolbar(removing: .sidebarToggle)
                }
            }
        }
        .containerBackground(MobileStyle.surface, for: .navigation)
    }

    private func row<Trailing: View>(
        _ title: String, icon: String, detail: PadDetail, id: String, @ViewBuilder trailing: () -> Trailing
    ) -> some View {
        Button {
            // With one column the list of machines is a page of its own, so its row leads there and not to a machine.
            if router.compact, detail == .machines { router.machineID = nil }
            router.detail = detail
        } label: {
            HStack(spacing: 12) {
                Image(lucide: icon).frame(width: 20, height: 20).frame(width: 32)
                Text(title).frame(maxWidth: .infinity, alignment: .leading)
                trailing()
            }
            .modifier(MobileSidebarLabel())
        }
        .modifier(MobileSidebarRow(selected: router.detail == detail))
        .accessibilityIdentifier(id)
    }

    /// The view in the content, which stands under its project even while it rests.
    private var shown: SidebarShownView? {
        guard router.detail == .project, let navigation = router.project, let id = router.shownID,
            let item = navigation.workspace.item(id)
        else { return nil }
        let workspace = navigation.workspace
        return SidebarShownView(
            project: UnifiedProjectRow.ID(machineID: workspace.session.machine.id, projectID: workspace.projectID),
            item: item)
    }

    /// Where New chat starts one: the project in the content, or the person picks.
    private var chatProject: NowChatProject? {
        guard let workspace = router.project?.workspace, !workspace.isScratch else { return nil }
        return NowChatProject(
            machineID: workspace.session.machine.id, projectID: workspace.projectID, name: workspace.title)
    }

    private func close(_ row: UnifiedProjectRow) {
        Task {
            await router.close(row, runtime: runtime)
            await projects.refresh()
        }
    }

    private var browsing: Binding<Bool> {
        Binding(get: { router.browsing && router.project != nil }, set: { router.browsing = $0 })
    }
}

/// A project row's long-press menu in the sidebar, the iPhone's Projects menu opening where the iPad does: Files and
/// Git in the inspector, the rest on the project.
struct PadProjectMenu: View {
    let runtime: AppRuntime
    let overview: ProjectOverviewRow
    let router: PadRouter

    var body: some View {
        let workspace = overview.row.workspace(runtime)
        if overview.isChats {
            Button(String(localized: "New chat"), lucideIcon: "message-square-plus") { router.newChat = true }
        } else {
            Button(String(localized: "New view"), lucideIcon: "plus") { open(workspace, sheet: .newView) }
            Divider()
            Button(String(localized: "Files"), lucideIcon: "folder") { inspect(workspace, .files) }
            Button(String(localized: "Git"), lucideIcon: "git-branch") { inspect(workspace, .git) }
            Button(String(localized: "Launches"), lucideIcon: "rocket") { open(workspace, sheet: .launches) }
            Divider()
            Button(String(localized: "Project settings"), lucideIcon: "settings-2") {
                open(workspace, sheet: .settings)
            }
            Button(String(localized: "Close project…"), lucideIcon: "x", role: .destructive) {
                router.closingProject = overview.row
            }
        }
    }

    private func open(_ workspace: MobileWorkspace, sheet: ProjectSheet) {
        router.openForSheet(workspace).pendingSheet = sheet
    }

    private func inspect(_ workspace: MobileWorkspace, _ panel: PadInspector) {
        router.openProject(workspace)
        router.inspector = panel
    }
}

/// Hides the sidebar from its own bar, and shows it again from the content's bar while it is hidden. Which one it is
/// follows from where it stands, so it never asks for the state the sidebar already has.
struct SidebarToggle: View {
    let router: PadRouter
    /// In the sidebar's own bar it hides the sidebar; in the content's bar it shows it.
    let hides: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Button {
            withAnimation(reduceMotion ? nil : .smooth) {
                if hides { router.hideSidebar() } else { router.showSidebar() }
            }
        } label: {
            Image(lucide: "panel-left").accessibilityLabel(hides ? "Hide sidebar" : "Show sidebar")
        }
        .accessibilityIdentifier(hides ? "pad.hideSidebar" : "pad.showSidebar")
    }
}

/// Search at the top of the sidebar, which opens the palette as ⌘K does.
private struct SidebarSearchField: View {
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(spacing: MobileSpacing.small) {
                Image(lucide: "search", size: 16)
                Text("Search")
                Spacer(minLength: 0)
                Text(verbatim: "⌘K").font(.footnote)
            }
            .foregroundStyle(MobileStyle.muted)
            .padding(.horizontal, 14)
            .frame(maxWidth: .infinity, minHeight: 40)
            .background(MobileStyle.fill, in: .capsule)
            .contentShape(.capsule)
        }
        .buttonStyle(.plain)
        .listRowBackground(Color.clear)
        .listRowSeparator(.hidden)
        .accessibilityLabel("Search")
        .accessibilityIdentifier("pad.search")
    }
}
