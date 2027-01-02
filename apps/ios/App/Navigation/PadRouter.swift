import Foundation
import Observation
import RuimtePulsar
import SwiftUI

/// What the iPad's content column shows beside the sidebar.
enum PadDetail: Hashable {
    case now
    /// The view of `PadRouter.project`.
    case project
    case machine(String)
    /// A notification still finding the project that holds its node.
    case notification(NotificationDestination)
}

/// A page pushed in the iPad's sidebar, over what the first column of Home lists.
enum PadRoute: Hashable {
    case project(WorkspaceNavigation)
    case recentProjects
    case machines
    /// The routines of every project, or of one.
    case routines(RoutineFilter?)
}

/// Where the iPad stands. The sidebar is the iPhone's app: the first column of Home, with a project pushed over it. What
/// a person opens there stands beside it in the content, which stays when the sidebar goes on to something else.
@MainActor @Observable
final class PadRouter {
    /// The project of the view in the content.
    private(set) var project: WorkspaceNavigation?
    /// The pages over the list in the sidebar.
    var path: [PadRoute] = []
    /// Whatever opens stands on top in a window with room for one column, also when it was the page already.
    var detail = PadDetail.now {
        didSet {
            pages = []
            alone = nil
            subagent = nil
            column = .detail
            if detail != .project { dropPendingViews() }
        }
    }
    /// The column on top while the window has room for one.
    var column = NavigationSplitViewColumn.sidebar
    /// Whether the window has room for one column only.
    var compact = false
    /// The pages over the content, such as a file or a diff, with the way back to what stood there.
    var pages: [BesidePage] = [] {
        didSet { stepped = nil }
    }
    /// What the page on top went on to by itself, such as the next file of a diff, which its row marks instead.
    var stepped: AnyHashable?
    /// A page in the content's place, which a list opened in a window with one column: back leads to that list.
    private(set) var alone: BesidePage?
    /// A sub-agent of the chat in the content, on top of it.
    var subagent: PadSubagentPane?
    var sidebar = NavigationSplitViewVisibility.automatic
    /// Whether the sidebar shows, beside the content or in its place. The split view writes the state it picked itself
    /// back, so an iPad held upright counts as one without a sidebar.
    var sidebarShown: Bool { compact ? column == .sidebar : sidebar != .detailOnly }

    /// Whether the sidebar has a window with one column to itself.
    var showsSidebarAlone: Bool { compact && column == .sidebar }

    func showSidebar() {
        if compact { column = .sidebar } else { sidebar = .all }
    }

    func hideSidebar() {
        if compact { column = .detail } else { sidebar = .detailOnly }
    }

    func toggleSidebar() {
        if sidebarShown { hideSidebar() } else { showSidebar() }
    }

    /// What stands in the field of the sidebar, whose results take the place of the list while `searching`.
    var query = ""
    var searching = false
    /// Goes up with every ⌘K, which puts the cursor in the field, also where the results stand already.
    private(set) var searches = 0
    var newChat = false
    /// Needs you under the amber button of the content column.
    var needsYou = false
    /// Moves with every tap from outside the app that landed here, which folds the answer over Home. A window that
    /// comes back to its place, and what the person does themselves, leave it.
    private(set) var landings = 0
    /// The machine whose Home a notification asked for, until Home stands on it.
    var homeMachine: String?

    /// The project whose views the sidebar lists.
    var listed: WorkspaceNavigation? {
        path.lazy.reversed().compactMap { if case .project(let navigation) = $0 { navigation } else { nil } }.first
    }

    /// The color of the project this window shows, which lights the sidebar; nil without one, and for the chats outside
    /// a project.
    var glowHex: String? {
        let shown = listed ?? (detail == .project ? project : nil)
        guard let summary = shown?.workspace.summary, !summary.isChats else { return nil }
        return summary.color
    }

    /// The view or node in the content, which its row in the sidebar marks.
    var shownID: String? { detail == .project && top == nil ? project?.selectedViewID : nil }

    /// Pushes a project in the sidebar and leaves the content as it is, or with `view` opens that view beside the list
    /// once the project holds it. A project that is there already keeps its state.
    @discardableResult func openProject(_ workspace: MobileWorkspace, view: String? = nil) -> WorkspaceNavigation {
        let navigation = navigation(for: workspace)
        if let view {
            if navigation.workspace.ready, let holder = navigation.opening(view) {
                show(view: holder, in: navigation)
            } else {
                take(navigation)
                navigation.pendingViewID = view
                detail = .project
            }
        } else {
            if case .project = path.last { path.removeLast() }
            path.append(.project(navigation))
            showSidebar()
        }
        return navigation
    }

    func showRecentProjects() {
        path = [.recentProjects]
        showSidebar()
    }

    func search() {
        path = []
        showSidebar()
        searching = true
        searches += 1
    }

    /// The one that stands in the content or in the sidebar already, or a new one.
    func navigation(for workspace: MobileWorkspace) -> WorkspaceNavigation {
        [project, listed].compactMap(\.self).first {
            $0.workspace.session === workspace.session && $0.workspace.projectID == workspace.projectID
        } ?? WorkspaceNavigation(workspace: workspace)
    }

    /// The content goes on to another project, and what belonged to the one before leaves with it.
    private func take(_ navigation: WorkspaceNavigation) {
        dropPendingViews(except: navigation)
        project = navigation
    }

    /// A person who went on to something else is not taken back by a view that arrives late, which the list in the
    /// sidebar opens as well as the content.
    private func dropPendingViews(except navigation: WorkspaceNavigation? = nil) {
        for other in [project, listed].compactMap(\.self) where other !== navigation {
            other.pendingViewID = nil
        }
    }

    /// A page of a list goes over what the content shows; another one takes the place of the one before.
    func open(_ page: BesidePage) {
        dropPendingViews()
        if showsSidebarAlone {
            alone = page
            pages = []
        } else {
            alone = nil
            pages = [page]
        }
        column = .detail
    }

    /// A page a page of the content leads to goes on top of it, or back to where it stands already.
    func follow(_ page: BesidePage) {
        dropPendingViews()
        if let index = pages.firstIndex(of: page) {
            pages.removeSubrange((index + 1)...)
        } else {
            pages.append(page)
        }
    }

    /// The page over the content or in its place.
    var top: BesidePage? { pages.last ?? alone }

    func shows(_ id: AnyHashable) -> Bool {
        guard let top else { return false }
        return (stepped ?? top.id) == id
    }

    /// What a project row in the sidebar or a sheet opens with. The action compares by its id, so the id names this
    /// router: another account brings a new router, and an action equal to the old one would keep opening there.
    func openAction(before: @escaping () -> Void = {}) -> OpenMobileWorkspaceAction {
        OpenMobileWorkspaceAction(id: "pad:\(ObjectIdentifier(self).hashValue)") { [weak self] workspace, view in
            before()
            self?.openProject(workspace, view: view)
        }
    }

    /// Leaves a project that was closed or whose machine went, in the sidebar and in the content.
    func close(_ navigation: WorkspaceNavigation) {
        if let index = path.firstIndex(of: .project(navigation)) {
            path.removeSubrange(index...)
            // What its Files or Git opened goes with it.
            pages = []
            alone = nil
        }
        guard project === navigation else { return }
        project = nil
        guard detail == .project else { return }
        detail = .now
        if compact { column = .sidebar }
    }

    func show(view id: String, in navigation: WorkspaceNavigation) {
        take(navigation)
        navigation.workspace.select(navigation.workspace.rememberedView(opening: id))
        navigation.selectedViewID = id
        navigation.pendingViewID = nil
        detail = .project
    }

    /// The project whose Files and Git the shortcuts open: the one listed, or the one of the content while the sidebar
    /// is away. The Chats project has no folder of its own.
    private var filed: WorkspaceNavigation? {
        let shown = detail == .project ? project : nil
        let navigation = sidebarShown ? listed ?? shown : shown ?? listed
        return navigation.flatMap { $0.workspace.isScratch ? nil : $0 }
    }

    var offersFilesAndGit: Bool { filed != nil }

    /// Files or Git over the project in the sidebar, or back to its views.
    func toggle(_ sheet: ProjectSheet) {
        guard let navigation = filed else { return }
        let stands = sheet == .files ? navigation.showingFiles : navigation.showingGit
        if sidebarShown, listed === navigation, stands {
            navigation.showViews()
            return
        }
        navigation.showViews()
        if listed !== navigation { path = [.project(navigation)] }
        navigation.pendingSheet = sheet
        showSidebar()
    }

    /// Opens the view asked for once the project holds it, unless the person left the project's content meanwhile.
    func openPending(in navigation: WorkspaceNavigation) async {
        if let id = await navigation.takePendingView(), detail == .project, project === navigation {
            open(view: id, in: navigation, animation: nil)
        }
    }

    /// The project whose views the next and the previous view step through: the one in the content, or the one listed.
    private var walked: WorkspaceNavigation? { detail == .project ? project : listed ?? project }

    /// The views the project's list shows, in its order.
    private var steppable: [String] {
        guard let walked else { return [] }
        return walked.workspace.items
            .filter { !$0.isDivider && WorkspaceViewSections.isListed($0, selectedID: walked.selectedViewID) }
            .map(\.id)
    }

    var canStep: Bool { steppable.count > 1 }

    /// The view `offset` places on, past the last one back at the first, as on the desktop. A node counts as the canvas
    /// it stands on.
    func step(_ offset: Int) {
        let views = steppable
        guard canStep, let walked else { return }
        let shown = walked.selectedViewID.map(walked.workspace.rememberedView(opening:))
        let index = shown.flatMap(views.firstIndex(of:)).map { $0 + offset } ?? (offset > 0 ? 0 : views.count - 1)
        show(view: views[(index % views.count + views.count) % views.count], in: walked)
    }

    /// Whether the content's bar leaves Needs you out: the sidebar beside Home has the cards themselves.
    var listsNeedsYou: Bool { detail == .now && sidebarShown && path.isEmpty && !searching }

    /// Needs you hangs under the amber button of the content. Where that one is not there, the sidebar answers.
    func showNeedsYou(waiting: [String]) {
        if !listsNeedsYou, !showsSidebarAlone, waiting.contains(where: { $0 != shownID }) {
            needsYou = true
        } else {
            showWaiting()
        }
    }

    /// What waits stands on top of the list in the sidebar.
    private func showWaiting() {
        path = []
        searching = false
        showSidebar()
    }

    /// A view the project lost leaves the content.
    func forget(missing exists: (String) -> Bool) {
        if let id = project?.selectedViewID, !exists(id) { project?.selectedViewID = nil }
    }

    func inspect(_ pane: PadSubagentPane) { subagent = pane }

    /// A notification's node opens in its project once Now says which one holds it, and a chat of Home on Home.
    func open(_ notification: NotificationDestination, onHome place: HomeChatPlace? = nil) {
        landings += 1
        needsYou = false
        if let place {
            detail = .now
            homeMachine = notification.machineID
            if place == .needsYou { showWaiting() }
            return
        }
        if notification.opensMachine { showWaiting() } else { detail = .notification(notification) }
    }
}

/// A sub-agent over the content, with the chat it ran in.
struct PadSubagentPane: Hashable {
    let model: ChatModel
    let crumb: SubagentCrumb
    let session: SharedMachineSession?

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.model === rhs.model && lhs.crumb == rhs.crumb
    }

    func hash(into hasher: inout Hasher) {
        hasher.combine(ObjectIdentifier(model))
        hasher.combine(crumb)
    }
}
