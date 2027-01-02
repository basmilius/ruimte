import RuimtePulsar
import SwiftUI

/// The iPad: the iPhone's app as its sidebar, and beside it the page or view picked there. What
/// the iPhone shows as a sheet is one here too.
struct PadHome: View {
    let runtime: AppRuntime
    let projects: UnifiedProjects
    let now: NowModel
    @Bindable var router: PadRouter
    let showSettings: () -> Void
    let addMachine: () -> Void
    @State private var scheduled = ScheduledModel()
    @State private var home = HomeModel(own: false)
    @Environment(\.horizontalSizeClass) private var sizeClass
    @Environment(\.movedOn) private var movedOn

    var body: some View {
        NavigationSplitView(columnVisibility: $router.sidebar, preferredCompactColumn: $router.column) {
            PadSidebar(
                runtime: runtime, projects: projects, now: now, scheduled: scheduled, home: home, router: router,
                navigator: navigator, settingsLink: settingsLink, doors: doors
            )
            .navigationSplitViewColumnWidth(min: 280, ideal: 340, max: 420)
        } detail: {
            PadDetailColumn(
                runtime: runtime, projects: projects, now: now, scheduled: scheduled, home: home, router: router,
                doors: doors)
        }
        .background { SidebarMark(marks: !router.compact) }
        .mobileSheet(isPresented: $router.newChat) {
            NowNewChatSheet(runtime: runtime, now: now, project: chatProject, opened: open)
        }
        .focusedSceneValue(
            \.padCommands, PadCommandTarget(router: router, waiting: waiting, settings: showSettings, movedOn: movedOn)
        )
        .onChange(of: sizeClass, initial: true) { _, size in router.compact = size == .compact }
        .environment(\.openMobileWorkspace, router.openAction())
        .environment(router)
        .environment(\.sidebarRouter, router)
        .modifier(HomeKeeper(runtime: runtime, home: home, landings: router.landings, machine: $router.homeMachine))
        .environment(
            \.needsYou,
            NeedsYouPresenter(
                waiting: waiting, present: {},
                popover: { AnyView(NeedsYouSheet(now: now, home: home, popover: true, open: movedOn.then(open))) },
                popoverShown: $router.needsYou.pressed(movedOn))
        )
        .environment(\.showRoutines, { [router] in router.path.append(.routines($0)) })
        .modifier(
            HomeWatch(runtime: runtime, now: now, scheduled: scheduled, home: home) { [router] in
                router.project.map { (VoiceTarget($0.workspace, shown: $0.selectedViewID), $0.workspace.session) }
            })
    }

    /// What waits on the person, the replaced chats of Home included.
    private var waiting: @MainActor @Sendable () -> [String] {
        { [now, home] in now.board(of: home.standing).needsYou.map(\.target.itemID) }
    }

    private var settingsLink: SettingsLink { SettingsLink(runtime: runtime, show: showSettings) }

    private var navigator: PadSearchNavigator { PadSearchNavigator(runtime: runtime, router: router) }

    private var doors: HomeDoors {
        HomeDoors(
            open: open,
            openRoutine: { router.open(page(of: $0)) },
            openProject: { target in
                guard let session = runtime.session(machineID: target.machineID) else { return }
                let workspace = MobileWorkspace(session: session, projectID: target.projectID)
                router.openProject(workspace)
                if !target.isLaunch { router.openProject(workspace, view: target.viewID) }
            },
            openSheet: { router.openProject($0).pendingSheet = $1 }, addMachine: addMachine)
    }

    /// A routine or one of its runs, which leads to the next on the same stack.
    private func page(of route: ScheduledRoute) -> BesidePage {
        BesidePage(id: route) {
            ScheduledDestination(
                runtime: runtime, model: scheduled, route: route, open: movedOn.then { router.follow(page(of: $0)) })
        }
    }

    /// Where New chat starts one: the project in the content, or the person picks.
    private var chatProject: NowChatProject? {
        guard let workspace = (router.listed ?? router.project)?.workspace, !workspace.isScratch else { return nil }
        return NowChatProject(
            machineID: workspace.session.machine.id, projectID: workspace.projectID, name: workspace.title)
    }

    /// Opens a view of any project beside the sidebar.
    private func open(_ target: ProjectViewTarget) {
        navigator.show(view: target)
    }
}

/// Search on an iPad: a view or a file opens beside the results, and a project is pushed over them.
struct PadSearchNavigator: PaletteNavigator {
    let runtime: AppRuntime
    let router: PadRouter

    func show(view target: ProjectViewTarget) {
        guard let workspace = workspace(target.machineID, target.projectID) else { return }
        if target.isLaunch {
            router.openProject(workspace).pendingSheet = .launches
        } else {
            router.openProject(workspace, view: target.itemID)
        }
    }

    func show(file: ProjectFileTarget) {
        router.open(
            BesidePage(id: file) {
                ProjectFilePage(runtime: runtime, target: file) { router.openProject($0, view: $1) }
            })
    }

    func showMachine(_ id: String) {
        router.detail = .machine(id)
    }

    func showRecentProjects() {
        router.showRecentProjects()
    }

    func openProject(_ workspace: MobileWorkspace) -> WorkspaceNavigation {
        router.openProject(workspace)
    }

    private func workspace(_ machineID: String, _ projectID: String) -> MobileWorkspace? {
        runtime.session(machineID: machineID).map { MobileWorkspace(session: $0, projectID: projectID) }
    }
}
