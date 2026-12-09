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
            .toolbar {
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
            .navigationDestination(isPresented: browsing) {
                if let project = router.project {
                    WorkspacePage(navigation: project, navigator: router).id(project.id)
                }
            }
        }
        .containerBackground(MobileStyle.surface, for: .navigation)
    }

    private func row<Trailing: View>(
        _ title: String, icon: String, detail: PadDetail, id: String, @ViewBuilder trailing: () -> Trailing
    ) -> some View {
        Button {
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

    private var browsing: Binding<Bool> {
        Binding(get: { router.browsing && router.project != nil }, set: { router.browsing = $0 })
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
