import Foundation
import Observation
import RuimtePulsar
import SwiftUI

/// What the iPad's content column shows beside the sidebar.
enum PadDetail: Hashable {
    case now
    case scheduled
    /// The view of `PadRouter.project`.
    case project
    case machines
    /// A notification still finding the project that holds its node.
    case notification(NotificationDestination)
}

/// A page pushed in the iPad's sidebar, over what the first column of Home lists.
enum PadRoute: Hashable {
    case project(WorkspaceNavigation)
    case recentProjects
}

/// What stands in the inspector column beside the content: the project's files, its git, or a sub-agent of the chat
/// in the content.
enum PadInspector: Hashable {
    case files, git
    case subagent(PadSubagentPane)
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
        didSet { column = .detail }
    }
    /// The column on top while the window has room for one.
    var column = NavigationSplitViewColumn.sidebar
    /// Whether the window has room for one column only.
    var compact = false
    var inspector: PadInspector?
    /// Whether the inspector is a sheet over the content, since the two do not fit beside each other.
    var inspectorCovers = false
    /// The machine shown beside the list of machines.
    var machineID: String?
    /// A file Search or the Files inspector opened in the content column, by its absolute path.
    private(set) var file: String?
    /// The line `file` opened at, for a match of Find in files.
    private(set) var fileLine: Int?
    /// A sub-agent of a chat opened as a view of its own, which lives on this iPad only, as on the desktop.
    private(set) var subagent: PadSubagent?
    var sidebar = NavigationSplitViewVisibility.automatic
    /// Whether the sidebar shows, beside the content or in its place. The split view writes the state it picked itself
    /// back, so an iPad held upright counts as one without a sidebar.
    var sidebarShown: Bool { compact ? column == .sidebar : sidebar != .detailOnly }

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

    /// The project whose views the sidebar lists.
    var listed: WorkspaceNavigation? {
        path.lazy.reversed().compactMap { if case .project(let navigation) = $0 { navigation } else { nil } }.first
    }

    /// The view or node in the content, which its row in the sidebar marks.
    var shownID: String? { detail == .project && file == nil && subagent == nil ? project?.selectedViewID : nil }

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
        guard project !== navigation else { return }
        project = navigation
        leaveProject()
    }

    /// What a project row in the sidebar or a sheet opens with. The action compares by its id, so the id names this
    /// router: a signed-in account brings a new router, and an action equal to the old one would keep opening there.
    func openAction(before: @escaping () -> Void = {}) -> OpenMobileWorkspaceAction {
        OpenMobileWorkspaceAction(id: "pad:\(ObjectIdentifier(self).hashValue)") { [weak self] workspace, view in
            before()
            self?.openProject(workspace, view: view)
        }
    }

    /// Leaves a project that was closed or whose machine went, in the sidebar and in the content.
    func close(_ navigation: WorkspaceNavigation) {
        if let index = path.firstIndex(of: .project(navigation)) { path.removeSubrange(index...) }
        guard project === navigation else { return }
        project = nil
        leaveProject()
        guard detail == .project else { return }
        detail = .now
        if compact { column = .sidebar }
    }

    func show(view id: String, in navigation: WorkspaceNavigation) {
        take(navigation)
        uncoverContent()
        navigation.workspace.select(navigation.workspace.rememberedView(opening: id))
        navigation.selectedViewID = id
        navigation.pendingViewID = nil
        file = nil
        subagent = nil
        detail = .project
    }

    /// Opens the view asked for once the project holds it, unless the person left the project's content meanwhile.
    func openPending(in navigation: WorkspaceNavigation) async {
        if let id = await navigation.takePendingView(), detail == .project {
            open(view: id, in: navigation, animation: nil)
        }
    }

    /// The project whose views the next and the previous view step through: the one in the content, or the one listed.
    private var stepped: WorkspaceNavigation? { detail == .project ? project : listed ?? project }

    /// The views the project's list shows, in its order.
    private var steppable: [String] {
        guard let stepped else { return [] }
        return stepped.workspace.items
            .filter { !$0.isDivider && WorkspaceViewSections.isListed($0, selectedID: stepped.selectedViewID) }
            .map(\.id)
    }

    var canStep: Bool { steppable.count > 1 }

    /// The view `offset` places on, past the last one back at the first, as on the desktop. A node counts as the canvas
    /// it stands on.
    func step(_ offset: Int) {
        let views = steppable
        guard canStep, let stepped else { return }
        let shown = stepped.selectedViewID.map(stepped.workspace.rememberedView(opening:))
        let index = shown.flatMap(views.firstIndex(of:)).map { $0 + offset } ?? (offset > 0 ? 0 : views.count - 1)
        show(view: views[(index % views.count + views.count) % views.count], in: stepped)
    }

    /// Whether the content's bar leaves Needs you out: the sidebar beside Home has the cards themselves.
    var listsNeedsYou: Bool { detail == .now && sidebarShown && path.isEmpty && !searching }

    /// Needs you hangs under the amber button of the content. Where that one is not there, the sidebar answers.
    func showNeedsYou(waiting: [String]) {
        if !listsNeedsYou, !(compact && column == .sidebar), waiting.contains(where: { $0 != shownID }) {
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

    func show(file path: String, line: Int? = nil, in navigation: WorkspaceNavigation? = nil) {
        if let navigation { take(navigation) }
        uncoverContent()
        project?.pendingViewID = nil
        file = path
        fileLine = line
        subagent = nil
        detail = .project
    }

    func show(subagent: PadSubagent) {
        uncoverContent()
        project?.pendingViewID = nil
        self.subagent = subagent
        file = nil
        detail = .project
    }

    /// Files and Git belong to a project folder, so the Chats project and no project have neither.
    var offersFilesAndGit: Bool {
        project.map { !$0.workspace.isScratch } ?? false
    }

    /// The inspector only stands beside a project's content.
    var showsInspector: Bool {
        guard let inspector, detail == .project else { return false }
        if case .subagent = inspector { return true }
        return offersFilesAndGit
    }

    /// A sub-agent of the chat in the content, beside it in the inspector.
    func inspect(_ pane: PadSubagentPane) {
        inspector = .subagent(pane)
    }

    /// What belongs to the project leaves with it.
    private func leaveProject() {
        inspector = nil
        file = nil
        subagent = nil
    }

    /// A sub-agent belongs to the chat it ran in, so it leaves the inspector with that chat. As a sheet
    /// over the content the inspector goes whatever it shows.
    private func uncoverContent() {
        if case .subagent = inspector { inspector = nil }
        if inspectorCovers { inspector = nil }
    }

    func toggle(_ panel: PadInspector) {
        guard offersFilesAndGit else { return }
        // Only a project's content has an inspector, so from another page the project comes back with it.
        let shown = showsInspector && inspector == panel
        if detail != .project || compact { detail = .project }
        inspector = shown ? nil : panel
    }

    /// A notification's node opens in its project once Now says which one holds it.
    func open(_ notification: NotificationDestination) {
        if notification.opensMachine { showWaiting() } else { detail = .notification(notification) }
    }
}

/// A sub-agent in the inspector, with the chat it ran in.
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

/// A sub-agent of a chat, opened as a view of its own.
struct PadSubagent: Hashable {
    /// The chat it was opened from, which Show chat goes back to.
    let chatID: String
    let crumb: SubagentCrumb
}
