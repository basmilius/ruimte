import RuimtePulsar
import RuimteShared
import RuimteTransport
import SwiftUI
import XCTest

@testable import Ruimte

final class PadRouterTests: XCTestCase {
    @MainActor private func page(_ id: String) -> BesidePage { BesidePage(id: id) { EmptyView() } }

    @MainActor func testAColdStartOpensOnHomeWithNoProjectInTheSidebar() {
        let router = PadRouter()
        XCTAssertEqual(router.detail, .now)
        XCTAssertNil(router.project)
    }

    @MainActor func testAViewOpensInTheContentAndGoesWithItsProject() {
        let mac = LoneMachine()
        defer { mac.connections.disconnectAll() }
        let router = PadRouter()
        router.open(page("diff"))
        let navigation = router.openProject(mac.workspace(), view: "chat")
        XCTAssertEqual(router.detail, .project)
        XCTAssertTrue(router.project === navigation)
        XCTAssertEqual(navigation.pendingViewID, "chat")
        XCTAssertTrue(router.pages.isEmpty)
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

        router.detail = .machine("mac")
        router.close(app)
        XCTAssertEqual(router.detail, .machine("mac"))
    }

    @MainActor func testTheProjectOfTheContentKeepsItsState() {
        let mac = LoneMachine()
        defer { mac.connections.disconnectAll() }
        let router = PadRouter()
        let first = router.openProject(mac.workspace(), view: "chat")
        router.detail = .now
        let again = router.openProject(mac.workspace(), view: "terminal")
        XCTAssertTrue(first === again)
        XCTAssertEqual(router.detail, .project)
        XCTAssertEqual(again.pendingViewID, "terminal")

        let other = router.openProject(mac.workspace("site"), view: "notes")
        XCTAssertFalse(first === other)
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

    @MainActor func testAPageOfAListGoesOverTheViewWithTheWayBackToIt() {
        let mac = LoneMachine()
        defer { mac.connections.disconnectAll() }
        let router = PadRouter()
        let navigation = router.openProject(mac.workspace())
        router.show(view: "chat", in: navigation)
        router.open(page("pool.ts"))
        XCTAssertTrue(router.shows("pool.ts"))
        XCTAssertNil(router.shownID, "The sidebar marks the file and no view")
        XCTAssertEqual(router.path, [.project(navigation)], "The list stays")

        router.open(page("main.ts"))
        XCTAssertEqual(router.pages, [page("main.ts")], "The next file takes the place of the one before")
        router.pages = []
        XCTAssertEqual(router.shownID, "chat", "Back leads to the view")

        router.open(page("pool.ts"))
        router.show(view: "terminal", in: navigation)
        XCTAssertTrue(router.pages.isEmpty)
        XCTAssertEqual(router.shownID, "terminal")
    }

    @MainActor func testTheRowOfTheFileADiffWentOnToIsMarked() {
        let router = PadRouter()
        router.sidebar = .all
        router.open(page("pool.ts"))
        router.stepped = "queue.ts"
        XCTAssertTrue(router.shows("queue.ts"))
        XCTAssertFalse(router.shows("pool.ts"))
        router.open(page("README.md"))
        XCTAssertTrue(router.shows("README.md"))
    }

    @MainActor func testARunGoesOnTopOfItsRoutineAndBackToWhereItStands() {
        let router = PadRouter()
        router.open(page("routine"))
        router.follow(page("run"))
        XCTAssertEqual(router.pages, [page("routine"), page("run")])
        router.follow(page("routine"))
        XCTAssertEqual(router.pages, [page("routine")])
    }

    @MainActor func testInAWindowWithOneColumnBackFromAFileLeadsToItsList() {
        let mac = LoneMachine()
        defer { mac.connections.disconnectAll() }
        let router = PadRouter()
        router.compact = true
        router.openProject(mac.workspace(), view: "chat")
        let navigation = router.openProject(mac.workspace())
        router.open(page("pool.ts"))
        XCTAssertEqual(router.column, .detail)
        XCTAssertEqual(router.alone, page("pool.ts"), "No view stands between the file and its list")
        XCTAssertTrue(router.pages.isEmpty)

        router.compact = false
        XCTAssertTrue(router.shows("pool.ts"), "It stays when the window grows")
        router.show(view: "chat", in: navigation)
        XCTAssertNil(router.alone)
    }

    @MainActor func testClosingAProjectTakesWhatItsFilesOpenedAlong() {
        let mac = LoneMachine()
        defer { mac.connections.disconnectAll() }
        let router = PadRouter()
        let navigation = router.openProject(mac.workspace())
        router.open(page("pool.ts"))
        router.close(navigation)
        XCTAssertNil(router.top)
        XCTAssertEqual(router.detail, .now)
    }

    @MainActor func testFilesAndGitOpenOverTheProjectInTheSidebar() {
        let mac = LoneMachine()
        defer { mac.connections.disconnectAll() }
        let router = PadRouter()
        XCTAssertFalse(router.offersFilesAndGit, "Without a project there is no folder")
        router.sidebar = .detailOnly
        let navigation = router.openProject(mac.workspace(), view: "chat")
        router.toggle(.files)
        XCTAssertEqual(router.path, [.project(navigation)])
        XCTAssertTrue(router.sidebarShown)
        XCTAssertEqual(navigation.pendingSheet, .files)
        XCTAssertEqual(router.detail, .project, "The view stays")

        navigation.pendingSheet = nil
        navigation.show(.files)
        router.toggle(.git)
        XCTAssertFalse(navigation.showingFiles)
        XCTAssertEqual(navigation.pendingSheet, .git)

        navigation.pendingSheet = nil
        navigation.show(.git)
        router.toggle(.git)
        XCTAssertFalse(navigation.showingGit, "The same key leads back to the views")
        XCTAssertNil(navigation.pendingSheet)
    }

    @MainActor func testTheChatsProjectHasNoFilesOrGit() {
        let mac = LoneMachine()
        defer { mac.connections.disconnectAll() }
        let router = PadRouter()
        router.openProject(
            MobileWorkspace(
                session: mac.runtime.session(for: mac.machine), projectID: "chats",
                summary: ProjectRowWire.summary("chats", scratch: true).projectSummary))
        XCTAssertFalse(router.offersFilesAndGit)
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

    @MainActor func testASubagentLeavesWithItsChat() {
        let mac = LoneMachine()
        defer { mac.connections.disconnectAll() }
        let router = PadRouter()
        let session = mac.runtime.session(for: mac.machine)
        let navigation = router.openProject(mac.workspace())
        router.show(view: "chat", in: navigation)
        let pane = PadSubagentPane(
            model: ChatModel(client: session.rpc, chatID: "chat"),
            crumb: SubagentCrumb(toolUseID: "tool", description: "Find loops"), session: nil)
        router.inspect(pane)
        XCTAssertEqual(router.subagent, pane)
        router.compact = true
        router.compact = false
        XCTAssertEqual(router.subagent, pane, "It stays over a window that shrinks and grows")

        router.show(view: "terminal", in: navigation)
        XCTAssertNil(router.subagent)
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

    @MainActor func testANotificationOfAChatOfHomeOpensHomeWithTheListWhereItsCardStands() {
        let mac = LoneMachine()
        defer { mac.connections.disconnectAll() }
        let router = PadRouter()
        router.openProject(mac.workspace(), view: "terminal")
        router.hideSidebar()
        let chat = NotificationDestination(machineID: "mac", nodeID: "chat", target: "chat")
        router.open(chat, onHome: .box)
        XCTAssertEqual(router.detail, .now)
        XCTAssertFalse(router.sidebarShown, "The prompt box is in the content")
        XCTAssertEqual(router.homeMachine, "mac")
        router.open(chat, onHome: .needsYou)
        XCTAssertEqual(router.detail, .now)
        XCTAssertTrue(router.sidebarShown)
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

        router.detail = .machine("mac")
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

    @MainActor func testAProjectOpensInTheSidebarWithTheViewOfTheAgentBesideIt() {
        let project = ProjectRouterFixture()
        defer { project.shutdown() }
        let router = PadRouter()
        router.compact = true
        let navigation = router.openProject(project.workspace)
        router.openProject(project.workspace, view: "canvas")
        XCTAssertEqual(router.path, [.project(navigation)])
        XCTAssertTrue(router.project === navigation)
        XCTAssertEqual(navigation.pendingViewID, "canvas")
        XCTAssertEqual(router.column, .detail)
    }

    @MainActor func testAViewThatArrivesLateDoesNotTakeOverFromAnotherProject() async {
        let project = ProjectRouterFixture()
        let mac = LoneMachine()
        defer {
            project.shutdown()
            mac.connections.disconnectAll()
        }
        let router = PadRouter()
        let late = router.openProject(project.workspace)
        router.openProject(project.workspace, view: "later")
        XCTAssertEqual(late.pendingViewID, "later")

        let other = router.openProject(mac.workspace("site"), view: "notes")
        let fromTheList = await late.takePendingView()
        XCTAssertNil(fromTheList, "The list in the sidebar has nothing left to open")
        late.pendingViewID = "canvas"
        await router.openPending(in: late)
        XCTAssertTrue(router.project === other)
        XCTAssertEqual(other.pendingViewID, "notes")

        router.detail = .machine("mac")
        XCTAssertNil(other.pendingViewID)
    }

    @MainActor func testAViewThatArrivesLateLeavesTheFileOpenedMeanwhile() async {
        let project = ProjectRouterFixture()
        defer { project.shutdown() }
        let opened: [(PadRouter, BesidePage) -> Void] = [{ $0.open($1) }, { $0.follow($1) }]
        for open in opened {
            let router = PadRouter()
            let navigation = router.openProject(project.workspace)
            router.openProject(project.workspace, view: "later")
            open(router, page("pool.ts"))
            XCTAssertNil(navigation.pendingViewID)
            XCTAssertEqual(router.pages, [page("pool.ts")])
        }
    }

    @MainActor func testAWindowTellsWhatThePersonOpenedFromWhereItWasLed() {
        let mac = LoneMachine()
        defer { mac.connections.disconnectAll() }
        let router = PadRouter()
        var before = router.stand
        XCTAssertFalse(before.left(for: router.stand))

        router.landings += 1
        let navigation = router.openProject(mac.workspace(), view: "chat")
        XCTAssertFalse(before.left(for: router.stand), "The window came back to its place by itself")
        before = router.stand
        router.show(view: "chat", in: navigation)
        XCTAssertFalse(before.left(for: router.stand), "The view it waited for arrived")

        router.open(page("pool.ts"))
        XCTAssertTrue(before.left(for: router.stand))
        before = router.stand
        router.openProject(mac.workspace("site"), view: "notes")
        XCTAssertTrue(before.left(for: router.stand))
    }

    @MainActor func testATapFromOutsideClosesNeedsYou() {
        let router = PadRouter()
        router.needsYou = true
        router.open(NotificationDestination(machineID: "mac", nodeID: "chat", target: "chat"), onHome: .box)
        XCTAssertFalse(router.needsYou)
        XCTAssertEqual(router.landings, 1)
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
