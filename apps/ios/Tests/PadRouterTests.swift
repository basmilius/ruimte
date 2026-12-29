import RuimtePulsar
import RuimteShared
import RuimteTransport
import XCTest

@testable import Ruimte

final class PadRouterTests: XCTestCase {
    @MainActor func testAColdStartOpensOnHomeWithNoProjectInTheSidebar() {
        let router = PadRouter()
        XCTAssertEqual(router.detail, .now)
        XCTAssertNil(router.project)
    }

    @MainActor func testAViewOpensInTheContentAndGoesWithItsProject() {
        let mac = LoneMachine()
        defer { mac.connections.disconnectAll() }
        let router = PadRouter()
        router.inspector = .git
        let navigation = router.openProject(mac.workspace(), view: "chat")
        XCTAssertEqual(router.detail, .project)
        XCTAssertTrue(router.project === navigation)
        XCTAssertEqual(navigation.pendingViewID, "chat")
        XCTAssertNil(router.inspector)
        XCTAssertTrue(router.path.isEmpty, "The list in the sidebar stays as it is")

        router.close(navigation)
        XCTAssertNil(router.project)
        XCTAssertEqual(router.detail, .now)
    }

    @MainActor func testAProjectIsPushedInTheSidebarAndLeavesTheContentStanding() {
        let mac = LoneMachine()
        defer { mac.connections.disconnectAll() }
        let router = PadRouter()
        let app = router.openProject(mac.workspace(), view: "chat")
        let site = router.openProject(mac.workspace("site"))
        XCTAssertEqual(router.path, [.project(site)])
        XCTAssertTrue(router.project === app)
        XCTAssertEqual(router.detail, .project)

        let again = router.openProject(mac.workspace())
        XCTAssertTrue(again === app, "The project of the content is the same one in the list")
        XCTAssertEqual(router.path, [.project(app)], "One project takes the place of the other")

        router.openProject(mac.workspace("site"), view: "notes")
        XCTAssertEqual(router.path, [.project(app)], "Another project's view does not push that project")
    }

    @MainActor func testTheCardsOfHomeTakeThePlaceOfTheAmberButtonOnlyWhileTheyShow() {
        let mac = LoneMachine()
        defer { mac.connections.disconnectAll() }
        let router = PadRouter()
        router.sidebar = .all
        XCTAssertTrue(router.listsNeedsYou)

        let app = router.openProject(mac.workspace())
        XCTAssertFalse(router.listsNeedsYou, "The project covers the cards")
        router.close(app)
        XCTAssertTrue(router.listsNeedsYou)

        router.sidebar = .detailOnly
        XCTAssertFalse(router.listsNeedsYou)
    }

    @MainActor func testClosingAProjectLeavesAnotherPageWhereItIs() {
        let mac = LoneMachine()
        defer { mac.connections.disconnectAll() }
        let router = PadRouter()
        let app = router.openProject(mac.workspace(), view: "chat")
        let site = router.openProject(mac.workspace("site"))
        router.close(site)
        XCTAssertTrue(router.path.isEmpty)
        XCTAssertTrue(router.project === app)
        XCTAssertEqual(router.detail, .project)

        router.detail = .machines
        router.close(app)
        XCTAssertEqual(router.detail, .machines)
    }

    @MainActor func testTheProjectOfTheContentKeepsItsState() {
        let mac = LoneMachine()
        defer { mac.connections.disconnectAll() }
        let router = PadRouter()
        let first = router.openProject(mac.workspace(), view: "chat")
        router.inspector = .files
        router.detail = .now
        let again = router.openProject(mac.workspace(), view: "terminal")
        XCTAssertTrue(first === again)
        XCTAssertEqual(router.inspector, .files)
        XCTAssertEqual(router.detail, .project)
        XCTAssertEqual(again.pendingViewID, "terminal")

        let other = router.openProject(mac.workspace("site"), view: "notes")
        XCTAssertFalse(first === other)
        XCTAssertNil(router.inspector)
    }

    @MainActor func testOneViewStandsInTheContentAndLeavesWhenTheProjectLostIt() {
        let mac = LoneMachine()
        defer { mac.connections.disconnectAll() }
        let router = PadRouter()
        let navigation = router.openProject(mac.workspace())
        router.show(view: "chat", in: navigation)
        router.show(view: "terminal", in: navigation)
        XCTAssertEqual(navigation.selectedViewID, "terminal")
        XCTAssertEqual(router.shownID, "terminal")

        router.forget { $0 != "terminal" }
        XCTAssertNil(navigation.selectedViewID)
        router.show(view: "chat", in: navigation)
        router.forget { $0 == "chat" }
        XCTAssertEqual(navigation.selectedViewID, "chat")
    }

    @MainActor func testAFileOrSubagentTakesTheContentUntilAViewOpens() {
        let mac = LoneMachine()
        defer { mac.connections.disconnectAll() }
        let router = PadRouter()
        let navigation = router.openProject(mac.workspace())
        router.show(view: "chat", in: navigation)
        router.show(file: "/repo/pool.ts")
        XCTAssertEqual(router.file, "/repo/pool.ts")
        XCTAssertNil(router.shownID, "The sidebar marks no view while a file is shown")
        router.show(
            subagent: PadSubagent(chatID: "chat", crumb: SubagentCrumb(toolUseID: "tool", description: "Find loops")))
        XCTAssertNil(router.file)
        router.show(view: "chat", in: navigation)
        XCTAssertNil(router.subagent)
        XCTAssertEqual(router.shownID, "chat")
        XCTAssertEqual(navigation.selectedViewID, "chat")
    }

    @MainActor func testAFileFromTheFilesInspectorOpensInTheContentAtItsLineAndLeavesTheInspectorStanding() {
        let mac = LoneMachine()
        defer { mac.connections.disconnectAll() }
        let router = PadRouter()
        router.openProject(mac.workspace(), view: "chat")
        router.toggle(.files)
        router.show(file: "/repo/pool.ts", line: 42)
        XCTAssertEqual(router.file, "/repo/pool.ts")
        XCTAssertEqual(router.fileLine, 42)
        XCTAssertEqual(router.detail, .project)
        XCTAssertEqual(router.inspector, .files, "Browsing goes on beside the file")
        XCTAssertTrue(router.showsInspector)

        router.show(file: "/repo/main.ts")
        XCTAssertEqual(router.file, "/repo/main.ts")
        XCTAssertNil(router.fileLine, "A file opened from a folder starts at the top")
    }

    @MainActor func testFilesAndGitBelongToAProjectFolder() {
        let router = PadRouter()
        router.toggle(.files)
        XCTAssertNil(router.inspector, "Without a project there is no folder")
        let mac = LoneMachine()
        defer { mac.connections.disconnectAll() }
        router.openProject(mac.workspace(), view: "chat")
        router.toggle(.files)
        XCTAssertEqual(router.inspector, .files)
        router.toggle(.git)
        XCTAssertEqual(router.inspector, .git)
        router.toggle(.git)
        XCTAssertNil(router.inspector)

        router.openProject(
            MobileWorkspace(
                session: mac.runtime.session(for: mac.machine), projectID: "chats",
                summary: ProjectRowWire.summary("chats", scratch: true).projectSummary), view: "chat")
        router.toggle(.files)
        XCTAssertNil(router.inspector, "The Chats project has no folder of its own")
    }

    @MainActor func testAProjectRowOpensOnTheRouterOfTheAccountThatIsSignedInNow() {
        let mac = LoneMachine()
        defer { mac.connections.disconnectAll() }
        let before = PadRouter()
        let after = PadRouter()
        XCTAssertEqual(before.openAction(), before.openAction())
        XCTAssertNotEqual(
            before.openAction(), after.openAction(),
            "An action equal to the old router's would never reach the rows, which kept opening there")

        var closed = false
        let open = after.openAction { closed = true }
        open(mac.workspace())
        XCTAssertTrue(closed)
        XCTAssertEqual(after.listed?.workspace.projectID, "app")
        XCTAssertNil(before.listed)
    }

    @MainActor func testTheInspectorOnlyStandsBesideAProjectsContent() {
        let mac = LoneMachine()
        defer { mac.connections.disconnectAll() }
        let router = PadRouter()
        router.inspector = .files
        XCTAssertFalse(router.showsInspector)
        router.openProject(mac.workspace(), view: "chat")
        router.toggle(.files)
        XCTAssertTrue(router.showsInspector)
        router.detail = .now
        XCTAssertFalse(router.showsInspector)
    }

    @MainActor func testASubagentStaysInTheInspectorUntilItsChatLeavesTheContent() {
        let mac = LoneMachine()
        defer { mac.connections.disconnectAll() }
        let router = PadRouter()
        let session = mac.runtime.session(for: mac.machine)
        let navigation = router.openProject(
            MobileWorkspace(
                session: session, projectID: "chats",
                summary: ProjectRowWire.summary("chats", scratch: true).projectSummary))
        router.show(view: "chat", in: navigation)
        let pane = PadSubagentPane(
            model: ChatModel(client: session.rpc, chatID: "chat"),
            crumb: SubagentCrumb(toolUseID: "tool", description: "Find loops"), session: nil)
        router.inspect(pane)
        XCTAssertEqual(router.inspector, .subagent(pane))
        XCTAssertTrue(router.showsInspector, "A sub-agent needs no project folder")

        router.show(view: "chat", in: navigation)
        XCTAssertNil(router.inspector)

        router.inspect(pane)
        router.show(subagent: PadSubagent(chatID: "chat", crumb: pane.crumb))
        XCTAssertNil(router.inspector, "Open as view takes the sub-agent out of the inspector")
        XCTAssertEqual(router.subagent?.crumb, pane.crumb)
    }

    @MainActor func testANotificationFindsItsNodeAndAMachineOverviewOpensTheList() {
        let mac = LoneMachine()
        defer { mac.connections.disconnectAll() }
        let router = PadRouter()
        router.openProject(mac.workspace())
        router.hideSidebar()
        let chat = NotificationDestination(machineID: "mac", nodeID: "chat", target: "chat")
        router.open(chat)
        XCTAssertEqual(router.detail, .notification(chat))
        router.open(NotificationDestination(machineID: "mac", nodeID: "", target: "machine"))
        XCTAssertTrue(router.path.isEmpty, "What waits stands on top of the list")
        XCTAssertTrue(router.sidebarShown)
        XCTAssertEqual(router.detail, .notification(chat), "The content stays")
    }

    @MainActor func testAProjectPageOpensANodeBesideItsListAndRemembersTheCanvasItStandsOn() {
        let project = ProjectRouterFixture()
        defer { project.shutdown() }
        let router = PadRouter()
        let navigation = router.openProject(project.workspace)
        router.detail = .now

        router.open(view: "chat", in: navigation, animation: nil)
        XCTAssertEqual(router.detail, .project)
        XCTAssertEqual(navigation.selectedViewID, "chat")
        XCTAssertEqual(router.highlightedViewID, "chat")
        XCTAssertEqual(project.workspace.selectedID, "canvas")
        XCTAssertNil(navigation.openedViewID, "Nothing is pushed over a list that has its content beside it")

        router.detail = .machines
        XCTAssertNil(router.highlightedViewID, "The list marks nothing while another page shows")
    }

    @MainActor func testAProjectPageOpensNothingForADividerOrAViewTheProjectLost() {
        let project = ProjectRouterFixture()
        defer { project.shutdown() }
        let router = PadRouter()
        let navigation = router.openProject(project.workspace)
        router.detail = .now
        router.open(view: "rule", in: navigation, animation: nil)
        router.open(view: "gone", in: navigation, animation: nil)
        XCTAssertNil(navigation.selectedViewID)
        XCTAssertEqual(router.detail, .now)
    }

    @MainActor func testFilesAndGitStandInTheInspectorAndEverySheetElseStaysASheet() {
        let project = ProjectRouterFixture()
        defer { project.shutdown() }
        let router = PadRouter()
        let navigation = router.openProject(project.workspace)
        XCTAssertEqual(router.placement, .beside)
        router.present(.files, in: navigation)
        XCTAssertEqual(router.inspector, .files)
        router.present(.git, in: navigation)
        XCTAssertEqual(router.inspector, .git)
        XCTAssertFalse(navigation.showingFiles || navigation.showingGit)
        router.present(.launches, in: navigation)
        XCTAssertTrue(navigation.showingLaunches)
    }

    @MainActor func testLeavingAProjectPageTakesItOutOfTheSidebar() {
        let project = ProjectRouterFixture()
        defer { project.shutdown() }
        let router = PadRouter()
        let navigation = router.openProject(project.workspace)
        var dismissed = false
        router.leave(navigation) { dismissed = true }
        XCTAssertTrue(router.path.isEmpty)
        XCTAssertFalse(dismissed, "The path of the router is the way back")
    }
}

/// A machine and a project on it whose document holds a canvas with a chat node, a chat view and a divider.
@MainActor final class ProjectRouterFixture {
    private let mac = LoneMachine()
    let workspace: MobileWorkspace

    init() {
        workspace = mac.workspace()
        workspace.receive(
            .object([
                "version": .number(3), "rev": .number(1), "name": .string("App"), "color": .string("#155dfc"),
                "views": .array([
                    ProjectWire.view(
                        .object([
                            "id": .string("canvas"), "kind": .string("canvas"), "name": .string("Main"),
                            "nodes": .array([.object(["id": .string("chat"), "kind": .string("chat")])]),
                        ])),
                    ProjectWire.view(
                        .object(["id": .string("notes"), "kind": .string("chat"), "name": .string("Notes")])),
                    ProjectWire.view(.object(["id": .string("rule"), "kind": .string("separator")])),
                ]),
            ]))
    }

    func shutdown() {
        mac.connections.disconnectAll()
    }
}

final class ProjectWidgetRecorderTests: XCTestCase {
    private func entry(
        _ project: String, view: String, item: String? = nil, status: AgentStatus? = nil, snoozed: Bool = false
    ) -> ProjectViewEntry {
        ProjectViewEntry(
            target: ProjectViewTarget(machineID: "mac", projectID: project, viewID: view, itemID: item ?? view),
            machineName: "MacBook Pro", projectName: project.capitalized, title: item ?? view, kind: "chat",
            iconName: "message-square", status: status, snoozedUntil: snoozed ? .now.addingTimeInterval(600) : nil)
    }

    func testAViewTakesTheStateOfTheNodesOnIt() {
        let snapshot = ProjectWidgetRecorder.snapshot([
            entry("app", view: "canvas"),
            entry("app", view: "canvas", item: "logs", status: .running),
            entry("app", view: "chat", status: .needsYou),
            entry("app", view: "quiet", status: .needsYou, snoozed: true),
            entry("site", view: "notes"),
        ])
        XCTAssertEqual(snapshot.projects.map(\.projectID), ["app", "site"])
        let views = snapshot.projects[0].views
        XCTAssertEqual(views.map(\.id), ["canvas", "chat", "quiet"], "A node is no row of its own")
        XCTAssertEqual(views.map(\.state), [.working, .needsYou, .idle])
        XCTAssertEqual(snapshot.projects[1].views.map(\.state), [.idle])
    }

    func testAMachineThatDidNotAnswerYetKeepsWhatWasKnown() {
        let known = ["away", "mac"].map {
            ProjectWidgetProject(machineID: $0, projectID: "old", name: "Old", machineName: $0, views: [])
        }
        let snapshot = ProjectWidgetRecorder.snapshot(
            [entry("app", view: "chat")], unheard: ["away"], before: known)
        XCTAssertEqual(snapshot.projects.map(\.id), ["mac:app", "away:old"])
    }

    func testAViewNeedsYouThroughItsHiddenChildUntilItIsSnoozed() {
        var lead = entry("app", view: "lead", status: .idle)
        lead.delegating = true
        lead.waitingChild = WaitingChild(id: "hidden", title: "Install", reason: .person)
        var snoozed = lead
        snoozed.snoozedUntil = .now.addingTimeInterval(600)
        XCTAssertEqual(ProjectWidgetRecorder.snapshot([lead]).projects[0].views.map(\.state), [.needsYou])
        XCTAssertEqual(ProjectWidgetRecorder.snapshot([snoozed]).projects[0].views.map(\.state), [.idle])
        XCTAssertTrue(lead.canSnooze)
        XCTAssertFalse(entry("app", view: "done", status: .idle).canSnooze)
        XCTAssertTrue(entry("app", view: "done", status: .idle, snoozed: true).canSnooze)
    }

    func testAViewOpensThroughTheWidgetDoor() throws {
        let project = ProjectWidgetProject(
            machineID: "mac", projectID: "app", name: "App", machineName: "MacBook Pro",
            views: [ProjectWidgetView(id: "canvas", title: "Canvas", icon: "layout-grid", state: .idle)])
        let url = try XCTUnwrap(project.url(for: project.views[0]))
        XCTAssertEqual(url.absoluteString, "ruimte://node?machine=mac&node=canvas&target=view")
    }
}

final class PadProcessTableTests: XCTestCase {
    func testEveryProcessIsARowNamedAfterItsNodeAndProject() {
        let groups = [
            ProcessWire.group(
                "g1", node: "t1", project: "app",
                rows: [ProcessWire.row(10, cpu: 3), ProcessWire.row(11, cpu: nil)]
            ).processGroup,
            ProcessWire.group("g2", kind: "daemon", rows: [ProcessWire.row(20, cpu: 96)]).processGroup,
        ]
        let rows = ProcessTableRow.rows(groups, titles: ["t1": "bun dev"], projectNames: ["app": "Recept Maker"])
        XCTAssertEqual(rows.map(\.pid), [10, 11, 20])
        XCTAssertEqual(rows.first?.owner, "bun dev")
        XCTAssertEqual(rows.first?.place, "Recept Maker")
        XCTAssertEqual(rows.last?.place, "Machine tasks")

        let byCPU = rows.sorted(using: KeyPathComparator(\ProcessTableRow.cpu, order: .reverse))
        XCTAssertEqual(byCPU.map(\.pid), [20, 10, 11], "An unreadable reading sorts below every reading")
    }
}
