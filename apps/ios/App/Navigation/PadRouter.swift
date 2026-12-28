import Foundation
import Observation
import RuimtePulsar
import SwiftUI

/// What the iPad's content column shows beside the sidebar.
enum PadDetail: Hashable {
    case now
    case scheduled
    /// The view of the project pushed in the sidebar.
    case project
    case machines
    case recentlyClosed
    /// A notification still finding the project that holds its node.
    case notification(NotificationDestination)
}

/// What stands in the inspector column beside the content: the project's files, its git, or a sub-agent of the chat
/// in the content.
enum PadInspector: Hashable {
    case files, git
    case subagent(PadSubagentPane)
}

/// Where the iPad stands. The sidebar lists Home, the machines, the routines and the open projects with what moves
/// in them. A view opened from anywhere stands beside it and leaves the list as it is; only a project opened itself is
/// pushed in it with its views.
@MainActor @Observable
final class PadRouter {
    private(set) var project: WorkspaceNavigation?
    /// Whether the sidebar shows `project` pushed with all its views, as opening the project itself does. A view opened
    /// from the sidebar's projects, Home or Search leaves them standing.
    var browsing = false
    /// Whatever opens stands on top in a window with room for one column, also when it was the page already.
    var detail = PadDetail.now {
        didSet {
            column = .detail
            conversations = []
        }
    }
    /// The whole conversation, pushed over Home.
    var conversations: [HomeConversation] = []
    /// Moves when a person asked for what waits on them, which is the first column of Home.
    private(set) var homeAsked = 0
    /// The column on top while the window has room for one.
    var column = NavigationSplitViewColumn.detail
    /// Whether the window has room for one column only.
    var compact = false
    var inspector: PadInspector?
    /// Whether the inspector is a sheet over the content, since the two do not fit beside each other.
    var inspectorCovers = false
    /// The machine shown beside the list of machines.
    var machineID: String?
    /// A file the palette or the Files inspector opened in the content column, by its absolute path.
    private(set) var file: String?
    /// The line `file` opened at, for a match of Find in files.
    private(set) var fileLine: Int?
    /// A sub-agent of a chat opened as a view of its own, which lives on this iPad only, as on the desktop.
    private(set) var subagent: PadSubagent?
    var sidebar = NavigationSplitViewVisibility.automatic
    /// Whether the content starts at the window's leading edge, so no sidebar stands beside it: hidden by a person, or
    /// by an iPad held upright. Read from the content's own frame, which says it without doubt while the sidebar's own
    /// appearances overlap as it is built again.
    var contentAtEdge = false
    /// Whether the sidebar shows, beside the content or in its place; the content offers to show it while it does not.
    var sidebarShown: Bool { compact ? column == .sidebar : sidebar != .detailOnly && !contentAtEdge }

    func showSidebar() {
        if compact { column = .sidebar } else { sidebar = .all }
    }

    func hideSidebar() {
        if compact { column = .detail } else { sidebar = .detailOnly }
    }

    func toggleSidebar() {
        if sidebarShown { hideSidebar() } else { showSidebar() }
    }
    /// A project whose close a person asked for from its row's menu, until they confirm.
    var closingProject: UnifiedProjectRow?
    /// Why the machine did not close a project, until the person saw it.
    var closeProblem: String?
    var palette = false
    var paletteQuery = ""
    /// New chat under its button at the top of the sidebar.
    var newChat = false
    /// Needs you under the amber button of the content column.
    var needsYou = false

    /// The view or node in the content, which its row in the sidebar marks.
    var shownID: String? { file == nil && subagent == nil ? project?.selectedViewID : nil }

    /// Pushes a project in the sidebar, or with `view` leaves the sidebar's list and opens that view once the project
    /// holds it. The project already there keeps its state, so opening one of its views from Now or a notification does
    /// not open it again.
    @discardableResult func openProject(_ workspace: MobileWorkspace, view: String? = nil) -> WorkspaceNavigation {
        let navigation: WorkspaceNavigation
        if let project, project.workspace.session === workspace.session,
            project.workspace.projectID == workspace.projectID
        {
            navigation = project
            if view == nil { browsing = true }
        } else {
            navigation = WorkspaceNavigation(workspace: workspace)
            project = navigation
            leaveProject()
            browsing = view == nil
        }
        if let view {
            if navigation.workspace.ready, navigation.workspace.item(view) != nil {
                show(view: view)
            } else {
                navigation.pendingViewID = view
                detail = .project
            }
        } else {
            detail = .project
        }
        return navigation
    }

    /// What a project row in the sidebar or a sheet opens with. The action compares by its id, so the id names this
    /// router: a signed-in account brings a new router, and an action equal to the old one would keep opening there.
    func openAction(before: @escaping () -> Void = {}) -> OpenMobileWorkspaceAction {
        OpenMobileWorkspaceAction(id: "pad:\(ObjectIdentifier(self).hashValue)") { [weak self] workspace, view in
            before()
            self?.openProject(workspace, view: view)
        }
    }

    /// Closes a project on its machine and only then leaves it here, so one that stays open there stays in view.
    func close(_ row: UnifiedProjectRow, runtime: AppRuntime) async {
        do {
            _ = try await runtime.session(for: row.machine).rpc.request(
                .projectClose, payload: .object(["projectId": .string(row.id.projectID)]))
        } catch {
            closeProblem = error.localizedDescription
            return
        }
        guard let open = project?.workspace, open.session.machine.id == row.id.machineID,
            open.projectID == row.id.projectID
        else { return }
        closeProject()
    }

    /// Leaves the project, for one that was closed or a machine that went.
    func closeProject() {
        project = nil
        browsing = false
        leaveProject()
        guard detail == .project else { return }
        detail = .now
        if compact { column = .sidebar }
    }

    func show(view id: String) {
        guard let project else { return }
        uncoverContent()
        project.workspace.select(project.workspace.rememberedView(opening: id))
        project.selectedViewID = id
        project.pendingViewID = nil
        file = nil
        subagent = nil
        detail = .project
    }

    /// Opens the view asked for once the project holds it, unless the person left the project's content meanwhile.
    func openPending(in navigation: WorkspaceNavigation) async {
        if let id = await navigation.takePendingView(), detail == .project {
            open(view: id, in: navigation, animation: nil)
        }
        adoptActiveView()
    }

    /// A project that opened without a view to show shows the one it had open last, as the desktop reopens it. Without
    /// one, a window with a single column goes back to the list that has something to pick.
    func adoptActiveView() {
        guard let project, project.workspace.ready, project.selectedViewID == nil, project.pendingViewID == nil else {
            return
        }
        if let id = project.workspace.selectedID, project.workspace.item(id) != nil {
            project.selectedViewID = id
        } else if compact, detail == .project, file == nil, subagent == nil {
            column = .sidebar
        }
    }

    /// The views the project's list shows, in its order, which the next and the previous view step through.
    private var steppable: [String] {
        guard let project else { return [] }
        return project.workspace.items
            .filter { !$0.isDivider && WorkspaceViewSections.isListed($0, selectedID: project.selectedViewID) }
            .map(\.id)
    }

    var canStep: Bool { steppable.count > 1 }

    /// The view `offset` places on, past the last one back at the first, as on the desktop. A node counts as the canvas
    /// it stands on.
    func step(_ offset: Int) {
        let views = steppable
        guard canStep, let project else { return }
        let shown = project.selectedViewID.map(project.workspace.rememberedView(opening:))
        let index = shown.flatMap(views.firstIndex(of:)).map { $0 + offset } ?? (offset > 0 ? 0 : views.count - 1)
        show(view: views[(index % views.count + views.count) % views.count])
    }

    /// Needs you hangs under a button in the content's bar, which Home and Machines leave out and which goes when
    /// nothing waits elsewhere. Without that button Home answers.
    func showNeedsYou(waiting: [String]) {
        if detail != .now, detail != .machines, waiting.contains(where: { $0 != shownID }) {
            if compact { column = .detail }
            needsYou = true
        } else {
            showWaiting()
        }
    }

    private func showWaiting() {
        detail = .now
        homeAsked += 1
    }

    /// Where a sheet of the project comes from its list of views, that list has to be on screen to put it up.
    func openForSheet(_ workspace: MobileWorkspace) -> WorkspaceNavigation {
        let navigation = openProject(workspace)
        if compact { column = .sidebar }
        return navigation
    }

    /// A view the project lost leaves the content.
    func forget(missing exists: (String) -> Bool) {
        if let id = project?.selectedViewID, !exists(id) { project?.selectedViewID = nil }
    }

    func show(file path: String, line: Int? = nil) {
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

    /// New chat opens under its button in the sidebar, so the sidebar has to stand there.
    func startNewChat() {
        palette = false
        if !sidebarShown { showSidebar() }
        newChat = true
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
