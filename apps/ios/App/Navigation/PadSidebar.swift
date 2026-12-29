import RuimtePulsar
import SwiftUI

/// The iPad's sidebar, which is the iPhone's app: the first column of Home under the rows that lead to the rest, with a
/// project pushed over it as on the iPhone. What a person opens from it stands beside it.
struct PadSidebar: View {
    let runtime: AppRuntime
    let projects: UnifiedProjects
    let now: NowModel
    let scheduled: ScheduledModel
    let home: HomeModel
    @Bindable var router: PadRouter
    let navigator: any PaletteNavigator
    let settingsLink: SettingsLink
    let doors: HomeDoors
    @State private var openingFolder = false
    /// A page stands over the list, until a swipe back shows the first of it again.
    @State private var covered = false
    @FocusState private var typing: Bool
    @State private var returns = 0
    @State private var gitLines = ProjectGitLines()
    @Environment(\.openMobileWorkspace) private var openWorkspace

    var body: some View {
        NavigationStack(path: $router.path) {
            list
                .overlay { if router.searching { results } }
                .searchable(
                    text: $router.query, isPresented: $router.searching, placement: .sidebar, prompt: Text("Search")
                )
                .searchFocused($typing)
                // Only a submit outside the searchable view hears the field of a sidebar.
                .onSubmit(of: .search) { returns += 1 }
                .onChange(of: router.searches) { _, _ in typing = true }
                .navigationTitle(String(localized: "Home"))
                .navigationBarTitleDisplayMode(.inline)
                // The wordmark says where this is; the title is for the way back to it.
                .toolbar(removing: .title)
                .toolbar { toolbar }
                .navigationDestination(for: PadRoute.self) { route in
                    page(for: route).toolbar { NeedsYouToolbarItem() }
                }
        }
        .background { SidebarMark(marks: !router.compact) }
        .containerBackground(MobileStyle.canvas, for: .navigation)
        .mobileSheet(isPresented: $openingFolder) {
            OpenProjectSheet(runtime: runtime, projects: projects) { openWorkspace($0) }
        }
    }

    private var list: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                row(
                    String(localized: "Home"), icon: "house", id: "sidebar.now",
                    picked: router.detail == .now && router.top == nil && !router.compact
                ) { router.detail = .now }
                row(String(localized: "Routines"), icon: "calendar-clock", id: "sidebar.routines", leads: true) {
                    router.path.append(.routines(nil))
                }
                row(String(localized: "Machines"), icon: "server", id: "sidebar.machines", leads: true) {
                    router.path.append(.machines)
                }
                HomeOwnColumn(
                    runtime: runtime, projects: projects, now: now, scheduled: scheduled, folds: .shared, doors: doors,
                    calledAway: router.listsNeedsYou ? home.away : nil, shownID: markedID,
                    chats: projects.chats, covered: covered || router.searching, openFolder: { openingFolder = true })
            }
            .padding(.bottom, MobileSpacing.xLarge)
            .withoutRefresh()
        }
        .environment(\.homeColumnScrolls, false)
        .refreshable {
            await runtime.refreshMachines()
            projects.reconcile(runtime: runtime)
            await projects.refresh()
            await now.refresh()
        }
        .modifier(MobilePageSurface())
        .accessibilityHidden(router.searching)
        .onAppear { covered = false }
        .onDisappear { covered = true }
    }

    /// Over the list and not in its place, so the list keeps its spot and an answer being typed there.
    private var results: some View {
        SearchPage(
            now: now, projects: projects, runtime: runtime, navigator: navigator, query: $router.query,
            shownID: markedID, returns: returns, showSettings: settingsLink.show, addMachine: doors.addMachine)
    }

    @ToolbarContentBuilder private var toolbar: some ToolbarContent {
        HomeWordmark()
        if !runtime.machines.isEmpty {
            ToolbarItem(id: "pad.newChat", placement: .topBarTrailing) {
                Button {
                    router.newChat = true
                } label: {
                    Image(lucide: "message-square-plus").accessibilityLabel("New chat")
                }
                .accessibilityIdentifier("pad.newChat")
            }
        }
        SettingsToolbarItem(link: settingsLink)
    }

    private func row(
        _ title: String, icon: String, id: String, picked: Bool = false, leads: Bool = false,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            HomeRow(title: title) {
                LucideIcon(name: icon, size: HomeRowMetrics.icon).foregroundStyle(MobileStyle.muted)
            } trailing: {
                if leads { PageChevron() }
            }
            .homeRowPicked(picked)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(id)
    }

    @ViewBuilder private func page(for route: PadRoute) -> some View {
        switch route {
        case .project(let navigation):
            WorkspacePage(
                navigation: navigation, navigator: router, gitLines: gitLines, runtime: runtime,
                besideContent: !router.compact && router.detail == .project && router.project === navigation)
        case .recentProjects:
            RecentProjectsPage(runtime: runtime, projects: projects)
        case .machines:
            MachinesPage(
                runtime: runtime, addMachine: doors.addMachine, open: { router.detail = .machine($0) },
                selectedID: shownMachineID
            )
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(id: "machines.add", placement: .topBarTrailing) {
                    Button(action: doors.addMachine) {
                        Image(lucide: "plus").accessibilityLabel("Add machine")
                    }
                }
            }
        case .routines(let filter):
            ScheduledPage(
                runtime: runtime, model: scheduled, open: doors.openRoutine, addMachine: doors.addMachine,
                filter: filter)
        }
    }

    /// What the content shows, marked only while it stands beside the list.
    private var markedID: String? { router.compact ? nil : router.shownID }

    private var shownMachineID: String? {
        if !router.compact, case .machine(let id) = router.detail, router.top == nil { id } else { nil }
    }
}
