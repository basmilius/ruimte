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
                    switch route {
                    case .project(let navigation): WorkspacePage(navigation: navigation, navigator: router)
                    case .recentProjects: RecentProjectsPage(runtime: runtime, projects: projects)
                    }
                }
        }
        .environment(\.pageGround, MobileStyle.canvas)
        .containerBackground(MobileStyle.canvas, for: .navigation)
        .mobileSheet(isPresented: $openingFolder) {
            OpenProjectSheet(runtime: runtime, projects: projects) { openWorkspace($0) }
        }
    }

    private var list: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                row(String(localized: "Home"), icon: "house", detail: .now, id: "sidebar.now")
                row(String(localized: "Routines"), icon: "calendar-clock", detail: .scheduled, id: "sidebar.routines")
                row(String(localized: "Machines"), icon: "server", detail: .machines, id: "sidebar.machines")
                HomeOwnColumn(
                    runtime: runtime, projects: projects, now: now, scheduled: scheduled, folds: .shared, doors: doors,
                    calledAway: router.listsNeedsYou ? home.away : nil, shownID: router.shownID,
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
            shownID: router.shownID, returns: returns, showSettings: settingsLink.show, addMachine: doors.addMachine)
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

    private func row(_ title: String, icon: String, detail: PadDetail, id: String) -> some View {
        Button {
            // With one column the list of machines is a page of its own, so its row leads there and not to a machine.
            if router.compact, detail == .machines { router.machineID = nil }
            router.detail = detail
        } label: {
            HomeRow(title: title) {
                LucideIcon(name: icon, size: HomeRowMetrics.icon).foregroundStyle(MobileStyle.muted)
            } trailing: {
                EmptyView()
            }
            .homeRowPicked(router.detail == detail && !router.compact)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(id)
    }
}
