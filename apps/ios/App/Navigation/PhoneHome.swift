import RuimtePulsar
import RuimteShared
import SwiftUI
import UIKit

/// The iPhone's tabs, each with a stack of its own. A page pushed on a stack covers the tab bar, so the bar leaves with
/// the push and comes back with the pop, a swipe back included; a project keeps the bar under its list of views. The
/// tab view is the root, since only there does `.searchable` become the field in place of the tab bar that Search opens
/// with.
struct PhoneHome: View {
    let runtime: AppRuntime
    let projects: UnifiedProjects
    let now: NowModel
    @Bindable var router: PhoneRouter
    let showSettings: () -> Void
    let addMachine: () -> Void
    @State private var openingProject = false
    @State private var gitLines = ProjectGitLines()
    @State private var scheduled = ScheduledModel()
    @State private var home = HomeModel()
    @State private var waiting = 0
    @State private var showsField = false
    /// Whether another tab took the line away last.
    @State private var leftForTab = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.movedOn) private var movedOn

    var body: some View {
        TabView(selection: $router.tab.pressed(movedOn)) {
            Tab(value: PhoneTab.home) {
                stack(.home) {
                    HomePage(
                        runtime: runtime, projects: projects, now: now, scheduled: scheduled, home: home,
                        doors: HomeDoors(
                            open: { open($0, from: .home) }, openRoutine: { router.show($0) },
                            openProject: { target in
                                guard let workspace = workspace(for: target) else { return }
                                router.openProject(workspace, view: target.isLaunch ? nil : target.viewID)
                            },
                            openSheet: { router.openProject($0).pendingSheet = $1 }, addMachine: addMachine)
                    )
                    .modifier(
                        HomeAnswerSheet(home: home, shows: router.tab == .home && router.path(of: .home).isEmpty) {
                            movedOn()
                            open($0, from: .home)
                        }
                    )
                    .environment(\.homeFieldInTabBar, true)
                    .environment(\.homeFieldStands, showsField)
                }
            } label: {
                Label(String(localized: "Home"), lucideIcon: "house")
            }
            .badge(waiting)

            Tab(value: PhoneTab.projects) {
                stack(.projects) {
                    PhoneProjectsPage(
                        runtime: runtime, projects: projects, now: now, gitLines: gitLines,
                        openProject: { workspace, sheet in
                            movedOn()
                            router.openProject(workspace).pendingSheet = sheet
                        },
                        openView: movedOn.then { open($0, from: .projects) }
                    )
                }
            } label: {
                Label(String(localized: "Projects"), lucideIcon: "folders")
            }

            Tab(value: PhoneTab.routines) {
                stack(.routines) {
                    ScheduledPage(
                        runtime: runtime, model: scheduled, open: movedOn.then { router.show($0) },
                        addMachine: addMachine
                    )
                }
            } label: {
                Label(String(localized: "Routines"), lucideIcon: "calendar-clock")
            }

            Tab(value: PhoneTab.machines) {
                stack(.machines) {
                    MachinesPage(
                        runtime: runtime, addMachine: addMachine, open: movedOn.then(router.showMachine),
                        counts: { [projects, now] machineID in
                            let open = projects.open.filter { $0.machine.id == machineID && !$0.summary.isChats }
                            let working = now.board.atWork.filter { $0.target.machineID == machineID }
                            return (open.count, working.count)
                        })
                }
            } label: {
                Label(String(localized: "Machines"), lucideIcon: "server")
            }

            Tab(value: PhoneTab.search, role: .search) {
                stack(.search) {
                    SearchPage(
                        now: now, projects: projects, runtime: runtime, navigator: router,
                        query: $router.searchQuery, showSettings: showSettings, addMachine: addMachine)
                }
                // On the Search tab's stack alone: on the tab view, the other tabs' stacks get a field under their title too.
                .searchable(
                    text: $router.searchQuery, isPresented: $router.searching,
                    prompt: Text("Projects, views, files, actions"))
            } label: {
                Label(String(localized: "Search"), lucideIcon: "search")
            }
        }
        .tabBarMinimizeBehavior(.onScrollDown)
        .tabViewBottomAccessory(isEnabled: showsField) { HomeTabBarField(runtime: runtime, home: home) }
        .onChange(of: router.tab) { _, _ in home.typing = false }
        .task(id: homeRests) { await followRest() }
        .tabViewSearchActivation(.searchTabSelection)
        .sheet(isPresented: $router.needsYou) {
            NeedsYouSheet(now: now, home: home, focus: router.needsYouFocus) {
                movedOn()
                open($0, from: router.tab)
            }
        }
        .mobileSheet(isPresented: $openingProject) {
            OpenProjectSheet(runtime: runtime, projects: projects) { router.openProject($0) }
        }
        .environment(\.needsYou, needsYou)
        .environment(\.showRoutines, { router.showRoutines($0) })
        .background { HomeWaitingReader(now: now, scheduled: scheduled, home: home, waiting: $waiting) }
        .modifier(
            HomeKeeper(
                runtime: runtime, home: home, asked: router.homeAsked, landings: router.landings,
                machine: Bindable(router).homeMachine)
        )
        .modifier(
            HomeWatch(runtime: runtime, now: now, scheduled: scheduled, home: home) { [router] in
                router.project.map { (VoiceTarget($0.workspace, shown: $0.openedViewID), $0.workspace.session) }
            })
    }

    /// Whether Home shows with its composer at rest, or with no machine to ask yet, so its line stands in the tab bar.
    private var homeRests: Bool {
        guard router.tab == .home, router.path(of: .home).isEmpty else { return false }
        if home.asksMachine(runtime) { return true }
        return home.session != nil && home.store?.tooOld == false && home.store?.resting == true
    }

    /// The bar comes back only after a page over Home is gone, and a line that is there before it lies across the tabs.
    private func followRest() async {
        if homeRests { await TabBarPushes.barReturned() }
        guard !Task.isCancelled else { return }
        // Behind the picture of the bar and from another tab it stands there at once. Leaving Home it goes at once too,
        // since the next page gets its first layout in the same transaction and would grow out of the top left corner.
        let animates = homeRests && !reduceMotion && !TabBarPushes.lineComes && !leftForTab
        leftForTab = router.tab != .home
        if showsField != homeRests { withAnimation(animates ? .smooth(duration: 0.3) : nil) { showsField = homeRests } }
        guard homeRests else { return }
        // It is drawn in the frames after this one.
        try? await Task.sleep(for: .milliseconds(50))
        TabBarPushes.lineReturned()
    }

    /// A tab's stack: its page under the tab's title and items, and over it what the router pushed on this tab.
    private func stack(_ tab: PhoneTab, @ViewBuilder page: () -> some View) -> some View {
        // Read here as well, so the body observes the path and a push from the router shows. The getter stays live: a
        // page pushed on top with `isPresented` writes the path between two renders.
        _ = router.path(of: tab)
        return NavigationStack(
            path: Binding(
                get: { router.path(of: tab) },
                set: { path in
                    // The way back, and a page a link pushed. The stack also writes what stands there already.
                    if path != router.path(of: tab) { movedOn() }
                    router.setPath(path, of: tab)
                })
        ) {
            page()
                .navigationTitle(tab.title)
                .navigationBarTitleDisplayMode(tab == .home ? .inline : .large)
                .toolbar { tabToolbar(tab) }
                .navigationDestination(for: PhoneRoute.self) { route in
                    // A project keeps the tab bar under its list of views; `TabBarPushes` slides it out with the push.
                    self.page(for: route)
                        .toolbar { NeedsYouToolbarItem(nodeID: shownNode(route)) }
                        .toolbar(route.isProject ? .automatic : .hidden, for: .tabBar)
                }
        }
        .containerBackground(MobileStyle.surface, for: .navigation)
    }

    private var settingsLink: SettingsLink { SettingsLink(runtime: runtime, show: showSettings) }

    private var needsYou: NeedsYouPresenter {
        NeedsYouPresenter(
            waiting: { [now, home] in now.board(of: home.standing).needsYou.map(\.target.itemID) },
            present: { [router, movedOn] in
                movedOn()
                router.needsYou = true
            })
    }

    /// The node a pushed page answers itself, whose own request its amber button leaves out.
    private func shownNode(_ route: PhoneRoute) -> String? {
        switch route {
        case .view(let target): target.itemID
        case .notification(let notification): notification.nodeID
        case .project(let navigation): navigation.openedViewID
        default: nil
        }
    }

    @ToolbarContentBuilder private func tabToolbar(_ tab: PhoneTab) -> some ToolbarContent {
        if tab == .home {
            HomeWordmark()
            HomeTitleItem(home: home)
        }
        if tab == .projects && !runtime.machines.isEmpty {
            ToolbarItem(id: "projects.open", placement: .topBarTrailing) {
                Button {
                    movedOn()
                    openingProject = true
                } label: {
                    Image(lucide: "folder-plus").accessibilityLabel("Open a project")
                }
                .accessibilityIdentifier("projects.openFolder")
            }
        }
        if tab == .projects && (runtime.loading || projects.loading) && !projects.open.isEmpty {
            ProjectsUpdatingItem()
        }
        if tab == .machines {
            ToolbarItem(id: "machines.add", placement: .topBarTrailing) {
                Button(action: addMachine) {
                    Image(lucide: "plus").accessibilityLabel("Add machine")
                }
            }
        }
        SettingsToolbarItem(link: settingsLink)
    }

    @ViewBuilder private func page(for route: PhoneRoute) -> some View {
        switch route {
        case .project(let navigation):
            WorkspacePage(
                navigation: navigation, navigator: router, gitLines: gitLines, runtime: runtime)
        case .view(let target):
            ProjectViewPage(runtime: runtime, target: target, preview: now.preview(of: target)).id(target.id)
        case .notification(let notification):
            NotificationRoutePage(runtime: runtime, now: now, destination: notification).id(notification.id)
        case .recentProjects:
            RecentProjectsPage(runtime: runtime, projects: projects)
        case .machine(let id):
            MachineRoutePage(runtime: runtime, machineID: id)
        case .file(let target):
            ProjectFilePage(runtime: runtime, target: target) { router.openProject($0, view: $1) }.id(target)
        case .routines(let filter):
            ScheduledPage(
                runtime: runtime, model: scheduled, open: movedOn.then { router.show($0) },
                addMachine: addMachine,
                filter: filter)
        case .scheduled(let route):
            ScheduledDestination(
                runtime: runtime, model: scheduled, route: route, open: movedOn.then { router.show($0) })
        }
    }

    private func open(_ target: ProjectViewTarget, from tab: PhoneTab) {
        guard target.isLaunch else {
            router.show(target, from: tab)
            return
        }
        guard let workspace = workspace(for: target) else { return }
        router.openProject(workspace).pendingSheet = .launches
    }

    private func workspace(for target: ProjectViewTarget) -> MobileWorkspace? {
        guard let session = runtime.session(machineID: target.machineID) else { return nil }
        let id = UnifiedProjectRow.ID(machineID: target.machineID, projectID: target.projectID)
        let row = (projects.open + projects.chats).first { $0.id == id }
        return MobileWorkspace(session: session, projectID: target.projectID, summary: row?.summary)
    }
}

/// What the avatar needs to open Settings.
struct SettingsLink {
    let account: Account?
    /// Nil while it loads, and for an account no provider hands a picture out for.
    let picture: UIImage?
    let show: () -> Void
}

extension SettingsLink {
    @MainActor init(runtime: AppRuntime, show: @escaping () -> Void) {
        self.init(
            account: runtime.account, picture: AccountPictures.shared.picture(for: runtime.account), show: show)
    }
}

/// What both homes keep up while they show: the routines, the account's picture and where Voice opens what it starts.
struct HomeWatch: ViewModifier {
    let runtime: AppRuntime
    let now: NowModel
    let scheduled: ScheduledModel
    let home: HomeModel
    let openTarget: () -> VoiceScene.Place?
    @Environment(\.voiceScene) private var voiceScene

    func body(content: Content) -> some View {
        content
            .modifier(ScheduledWatch(runtime: runtime, model: scheduled))
            .background { NeedsYouWidgetFollower(now: now, scheduled: scheduled, home: home) }
            .task(id: runtime.account?.id) { await AccountPictures.shared.load(for: runtime.account) }
            .onAppear { voiceScene?.openTarget = openTarget }
    }
}

/// Hands the needs-you widgets what Home lists. In a view of its own, as `HomeWaitingReader` is.
private struct NeedsYouWidgetFollower: View {
    let now: NowModel
    let scheduled: ScheduledModel
    let home: HomeModel
    @Environment(\.scenePhase) private var phase

    var body: some View {
        Color.clear
            .onChange(of: now.board(with: scheduled.board(now: .now), of: home.standing)) { record() }
            // A machine may answer without changing the board.
            .onChange(of: now.unheard) { record() }
            .onChange(of: now.unreadRoutines(scheduled)) { record() }
            .onChange(of: now.lost) { record() }
            // A quiet board changes nothing, and its widget would look older than it is.
            .onChange(of: phase, initial: true) { _, current in
                if current == .active { record() }
            }
            .accessibilityHidden(true)
    }

    private func record() {
        guard now.loaded else { return }
        NeedsYouWidgetRecorder.record(now, scheduled: scheduled, home: home.standing)
    }
}

/// The avatar into Settings, under one id on every page that shows it, so the bar of the next page finds it at the
/// same spot and morphs only what changes around it. It goes last in a page's own `.toolbar`: the bar puts the
/// items of a `.toolbar` outside the page before the page's own, which would leave it left of the page's items.
struct SettingsToolbarItem: ToolbarContent {
    let link: SettingsLink

    var body: some ToolbarContent {
        // Gives the avatar a glass of its own instead of sharing one with the page's items before it.
        ToolbarSpacer(.fixed, placement: .topBarTrailing)
        ToolbarItem(id: "settings", placement: .topBarTrailing) {
            Button(action: link.show) {
                AccountAvatar.image(for: link.account, picture: link.picture)
            }
            .accessibilityLabel("Settings")
            .accessibilityIdentifier("home.settings")
        }
    }
}

/// Counts what waits on Home for the badge of its tab. In a view of its own, since the count is made again on every
/// event of a machine and would draw all tabs along with it.
private struct HomeWaitingReader: View {
    let now: NowModel
    let scheduled: ScheduledModel
    let home: HomeModel
    @Binding var waiting: Int

    var body: some View {
        Color.clear
            .onChange(
                of: now.attention(with: scheduled.board(now: .now), of: home.standing), initial: true
            ) { _, count in waiting = count }
            .accessibilityHidden(true)
    }
}
