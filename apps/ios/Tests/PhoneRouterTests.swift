import RuimtePulsar
import RuimteTransport
import XCTest

@testable import Ruimte

final class PhoneRouterTests: XCTestCase {
    private let target = ProjectViewTarget(machineID: "mac", projectID: "app", viewID: "canvas", itemID: "chat")

    @MainActor func testAViewOpensOnItsOwnOverTheTabItCameFrom() {
        let router = PhoneRouter()
        router.tab = .projects
        router.show(target, from: .projects)
        XCTAssertEqual(router.tab, .projects)
        XCTAssertEqual(router.path, [.view(target)], "no project stands between Projects and the view")
    }

    @MainActor func testSearchKeepsTheViewItOpened() {
        let router = PhoneRouter()
        router.tab = .search
        router.show(target, from: .search)
        XCTAssertEqual(router.tab, .search)
        XCTAssertEqual(router.path, [.view(target)])
    }

    @MainActor func testANotificationOpensItsViewOverTheTabAndAMachineOverviewOnHome() {
        let router = PhoneRouter()
        router.tab = .projects
        let chat = NotificationDestination(machineID: "mac", nodeID: "chat", target: "chat")
        router.open(chat, waits: false)
        XCTAssertEqual(router.tab, .projects)
        XCTAssertEqual(router.path, [.notification(chat)])

        router.tab = .search
        router.open(NotificationDestination(machineID: "mac", nodeID: "", target: "machine"), waits: false)
        XCTAssertEqual(router.tab, .home)
        XCTAssertEqual(router.path, [])
        XCTAssertEqual(router.homeAsked, 1, "What waits stands in the first column, whichever one Home was left at")
    }

    @MainActor func testANotificationOfAChatOfHomeOpensHomeAndNoPageOfItsOwn() {
        let router = PhoneRouter()
        router.tab = .projects
        let chat = NotificationDestination(machineID: "mac", nodeID: "chat", target: "chat")
        router.open(chat, waits: false, onHome: .box)
        XCTAssertEqual(router.tab, .home)
        XCTAssertEqual(router.path, [])
        XCTAssertEqual(router.homeAsked, 0, "The prompt box stands under every column")
        XCTAssertEqual(router.homeMachine, "mac")

        router.tab = .projects
        router.open(chat, waits: false, onHome: .needsYou)
        XCTAssertEqual(router.tab, .home)
        XCTAssertEqual(router.homeAsked, 1, "The card of a replaced chat stands in the first column")
    }

    @MainActor func testATapFromOutsideClosesNeedsYouUnlessItsRequestStandsThere() {
        let router = PhoneRouter()
        let chat = NotificationDestination(machineID: "mac", nodeID: "chat", target: "chat")
        router.open(chat, waits: true)
        XCTAssertEqual(router.needsYouFocus, "chat")
        router.open(chat, waits: false, onHome: .box)
        XCTAssertFalse(router.needsYou)
        XCTAssertNil(router.needsYouFocus)
        XCTAssertEqual(router.landings, 2)
    }

    @MainActor func testEachTabKeepsItsOwnStack() {
        let router = PhoneRouter()
        router.show(target, from: .projects)
        router.tab = .routines
        XCTAssertEqual(router.path, [], "another tab does not show what stands over Projects")

        router.tab = .projects
        XCTAssertEqual(router.path, [.view(target)])
    }

    @MainActor func testARequestLandsWhereThePersonWasWithNeedsYouOverIt() {
        let router = PhoneRouter()
        router.tab = .machines
        router.showMachine("mac")
        router.open(NotificationDestination(machineID: "mac", nodeID: "chat", target: "chat"), waits: true)
        XCTAssertEqual(router.tab, .machines)
        XCTAssertEqual(router.path, [.machine("mac")])
        XCTAssertTrue(router.needsYou)
    }

    @MainActor func testANotificationOfAHiddenAgentOpensTheFirstShownChatAboveIt() async {
        let parents = ["checker": "reviewer", "reviewer": "chat", "loop-a": "loop-b", "loop-b": "loop-a"]
        let shown = ["chat": target]
        func place(_ nodeID: String) async -> ProjectViewTarget? {
            await NotificationDestination(machineID: "mac", nodeID: nodeID, target: "chat").answeredAt(
                parentOf: { parents[$0] }, locate: { shown[$0] })
        }
        let own = await place("chat")
        let hidden = await place("checker")
        let loop = await place("loop-a")
        let orphan = await place("gone")
        XCTAssertEqual(own, target)
        XCTAssertEqual(hidden, target)
        XCTAssertNil(loop)
        XCTAssertNil(orphan)
    }

    @MainActor func testARunOpensOverItsRoutineAndARoutineShownAgainGoesBackToIt() {
        let router = PhoneRouter()
        let routine = ScheduledRoute.routine(RoutineTarget(machineID: "mac", projectID: "app", routineID: "deps"))
        let run = ScheduledRoute.run(
            RoutineRunTarget(
                machineID: "mac", chatID: "chat", title: "Dependency check", due: Date(timeIntervalSince1970: 0)))
        router.showRoutines()
        router.show(routine)
        router.show(run)
        XCTAssertEqual(router.tab, .routines)
        XCTAssertEqual(router.path, [.scheduled(routine), .scheduled(run)])

        router.show(routine)
        XCTAssertEqual(router.path, [.scheduled(routine)])
    }

    @MainActor func testAProjectsRoutinesGoOnTopOfThePageThatAsked() {
        let router = PhoneRouter()
        let filter = RoutineFilter(machineID: "mac", projectID: "app", name: "App")
        router.tab = .projects
        router.showRoutines(filter)
        XCTAssertEqual(router.tab, .projects)
        XCTAssertEqual(router.path, [.routines(filter)])
    }

    @MainActor func testEveryRouteReplacesWhatWasPushedSoNothingGoesDeeperThanTwoLevels() {
        let router = PhoneRouter()
        router.tab = .machines
        router.showMachine("mac")
        XCTAssertEqual(router.path, [.machine("mac")])
        router.show(target, from: .machines)
        XCTAssertEqual(router.path, [.view(target)])
        router.tab = .projects
        router.showRecentProjects()
        XCTAssertEqual(router.path, [.recentProjects])
    }

    @MainActor func testOpeningAProjectGoesToProjectsWithItsView() {
        let mac = LoneMachine()
        defer { mac.connections.disconnectAll() }
        let router = PhoneRouter()
        router.tab = .machines
        router.openProject(mac.workspace(), view: "chat")
        XCTAssertEqual(router.tab, .projects)
        XCTAssertEqual(router.path.count, 1)
        XCTAssertEqual(router.project?.workspace.projectID, "app")
        XCTAssertEqual(router.project?.pendingViewID, "chat")
    }

    @MainActor func testAProjectOpenedFromHomeStaysUnderHome() {
        let project = ProjectRouterFixture()
        defer { project.shutdown() }
        let router = PhoneRouter()
        let navigation = router.openProject(project.workspace)
        XCTAssertEqual(router.tab, .home)
        XCTAssertEqual(router.path, [.project(navigation)])
        XCTAssertEqual(router.path(of: .projects), [], "Projects keeps its own list")
    }

    @MainActor func testAProjectPageOpensANodeOnItsOwnAndRemembersTheCanvasItStandsOn() {
        let project = ProjectRouterFixture()
        defer { project.shutdown() }
        let router = PhoneRouter()
        let navigation = router.openProject(project.workspace)

        router.open(view: "chat", in: navigation, animation: nil)
        XCTAssertEqual(navigation.openedViewID, "chat")
        XCTAssertEqual(navigation.selectedViewID, "canvas")
        XCTAssertEqual(project.workspace.selectedID, "canvas")
    }

    @MainActor func testAProjectPageOpensAViewAsItselfAndNothingForADividerOrAViewTheProjectLost() {
        let project = ProjectRouterFixture()
        defer { project.shutdown() }
        let router = PhoneRouter()
        let navigation = router.openProject(project.workspace)

        router.open(view: "rule", in: navigation, animation: nil)
        router.open(view: "gone", in: navigation, animation: nil)
        XCTAssertNil(navigation.openedViewID)
        router.open(view: "notes", in: navigation, animation: nil)
        XCTAssertEqual(navigation.openedViewID, "notes")
        XCTAssertEqual(navigation.selectedViewID, "notes")
        XCTAssertEqual(project.workspace.selectedID, "notes")
    }

    @MainActor func testAPushedProjectPageDismissesItselfToLeave() {
        let project = ProjectRouterFixture()
        defer { project.shutdown() }
        let router = PhoneRouter()
        let navigation = router.openProject(project.workspace)
        XCTAssertEqual(router.placement, .pushed)
        XCTAssertNil(router.highlightedViewID)

        var dismissed = false
        router.leave(navigation) { dismissed = true }
        XCTAssertTrue(dismissed)
    }
}
