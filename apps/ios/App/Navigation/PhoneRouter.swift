import Foundation
import Observation

/// Home, Projects, Routines and Machines, and Search in a circle of its own.
enum PhoneTab: Hashable {
    case home, projects, routines, machines, search

    var title: String {
        switch self {
        case .home: String(localized: "Home")
        case .projects: String(localized: "Projects")
        case .routines: String(localized: "Routines")
        case .machines: String(localized: "Machines")
        case .search: String(localized: "Search")
        }
    }
}

/// The routines of one project, as its Routines pill opens them.
struct RoutineFilter: Hashable {
    let machineID: String
    let projectID: String
    let name: String

    func holds(_ item: ScheduledItem) -> Bool {
        item.machineID == machineID && item.entry.projectId == projectID
    }
}

/// A page pushed over the tabs. Each one covers the tab bar, which leaves and returns with the push and the pop, except
/// a project, which keeps it under its list of views.
enum PhoneRoute: Hashable {
    case project(WorkspaceNavigation)
    case view(ProjectViewTarget)
    /// A notification still finding the project that holds its node.
    case notification(NotificationDestination)
    case recentProjects
    case machine(String)
    case file(ProjectFileTarget)
    /// The routines of one project.
    case routines(RoutineFilter)
    /// A routine or one of its runs.
    case scheduled(ScheduledRoute)

    var isProject: Bool {
        if case .project = self { true } else { false }
    }
}

/// A file of a project, by where it is on its machine.
struct ProjectFileTarget: Hashable {
    let machineID: String
    let projectID: String
    /// Absolute on the machine.
    let path: String
}

/// Where the iPhone stands: the tab under the stack and the pages pushed over it. What a person opens from Home stays
/// under Home, and a project opened anywhere else goes to Projects.
///
/// Every route is a value of `path`, which the stack only shortens once a pop settles; a swipe back the person takes
/// back leaves it as it was, so nothing here clears a route on a page's disappearance.
@MainActor @Observable
final class PhoneRouter {
    var tab = PhoneTab.home {
        // Search raises its field itself, in place of the tab bar; raised from here, it opens in the bar at the top.
        didSet {
            if tab != .search { searching = false }
        }
    }
    /// Each tab keeps its own stack, so another tab never shows the project open over Projects, and coming back to a
    /// tab finds it as it was left.
    private var paths: [PhoneTab: [PhoneRoute]] = [:]

    /// The selected tab's stack.
    var path: [PhoneRoute] {
        get { path(of: tab) }
        set { setPath(newValue, of: tab) }
    }

    func path(of tab: PhoneTab) -> [PhoneRoute] {
        paths[tab] ?? []
    }

    func setPath(_ newValue: [PhoneRoute], of tab: PhoneTab) {
        let old = path(of: tab)
        // A page pushed over a tab hides the tab bar as it slides in; a project keeps it under its views' list.
        if newValue.count >= old.count, let top = newValue.last, top != old.last, !top.isProject {
            TabBarPushes.pushingPageWithoutTabBar()
        }
        paths[tab] = newValue
    }
    /// Needs you over whatever page shows, the place a notification about a request lands.
    var needsYou = false {
        didSet {
            if !needsYou { needsYouFocus = nil }
        }
    }
    /// The node whose request a notification landed on, first and outlined in Needs you.
    var needsYouFocus: String?
    /// Moves when a notification about a machine asked for the first column of Home.
    private(set) var homeAsked = 0
    /// Moves with every tap from outside the app that landed here, which folds the answer over Home. A window that
    /// comes back to its place, and what the person does themselves, leave it.
    private(set) var landings = 0
    /// The machine whose Home a notification asked for, until Home stands on it.
    var homeMachine: String?
    /// What the Search tab's field holds; the tab view carries the field, so the query lives here.
    var searchQuery = ""
    /// Whether that field is up, which it is the moment Search is the tab: focused, with the keyboard out.
    var searching = false

    /// The project open over the selected tab.
    var project: WorkspaceNavigation? {
        if case .project(let navigation) = path.first { return navigation }
        return nil
    }

    /// Opens a project over Home when a person is there, else over Projects, and with `view` that view once the project
    /// holds it.
    @discardableResult func openProject(_ workspace: MobileWorkspace, view: String? = nil) -> WorkspaceNavigation {
        let navigation = WorkspaceNavigation(workspace: workspace)
        navigation.pendingViewID = view
        if tab != .home { tab = .projects }
        path = [.project(navigation)]
        return navigation
    }

    /// Shows a file of a project that Search found, over Search.
    func show(file: ProjectFileTarget) {
        tab = .search
        path = [.file(file)]
    }

    /// Shows a view on its own over the tab it was opened from, without its project under it, so back goes straight
    /// to that tab.
    func show(_ target: ProjectViewTarget, from origin: PhoneTab) {
        tab = origin
        path = [.view(target)]
    }

    /// A notification about a request lands where the person was, with Needs you over it. One about a machine or a chat
    /// of Home opens Home, and any other its chat or terminal on its own over the tab the person was on.
    func open(_ notification: NotificationDestination, waits: Bool, onHome place: HomeChatPlace? = nil) {
        landings += 1
        needsYou = false
        if let place {
            tab = .home
            path = []
            homeMachine = notification.machineID
            // The box stands under every column, the cards only in the first.
            if place == .needsYou { homeAsked += 1 }
            return
        }
        if waits {
            needsYou = true
            needsYouFocus = notification.nodeID
            return
        }
        if notification.opensMachine {
            tab = .home
            path = []
            homeAsked += 1
        } else {
            path = [.notification(notification)]
        }
    }

    /// Every routine on its tab, or one project's on top of the page that asked.
    func showRoutines(_ filter: RoutineFilter? = nil) {
        guard let filter else {
            tab = .routines
            path = []
            return
        }
        path.append(.routines(filter))
    }

    func showRecentProjects() {
        path = [.recentProjects]
    }

    func showMachine(_ id: String) {
        path = [.machine(id)]
    }

    /// A routine or a run goes on top of the page it was opened from, or back to where the stack already shows it.
    func show(_ route: ScheduledRoute) {
        if let index = path.firstIndex(of: .scheduled(route)) {
            path = Array(path[...index])
        } else {
            path.append(.scheduled(route))
        }
    }
}

/// Where the results of Search go: on an iPhone the stack over the Search tab, on an iPad the content beside them or
/// the stack in the sidebar.
@MainActor protocol PaletteNavigator {
    func show(view target: ProjectViewTarget)
    func show(file: ProjectFileTarget)
    func showMachine(_ id: String)
    func showRecentProjects()
    /// Opens a project, for a command that then asks one of its sheets or makes a view in it.
    func openProject(_ workspace: MobileWorkspace) -> WorkspaceNavigation
}

extension PhoneRouter: PaletteNavigator {
    func show(view target: ProjectViewTarget) { show(target, from: .search) }

    func openProject(_ workspace: MobileWorkspace) -> WorkspaceNavigation { openProject(workspace, view: nil) }
}
