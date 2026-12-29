import RuimtePulsar
import RuimteShared
import RuimteTransport
import SwiftUI
import Testing
import UIKit

@testable import Ruimte

@MainActor @Suite struct PadColumnTests {
    @Test func openingAnythingBringsTheContentInAWindowWithOneColumn() {
        let mac = LoneMachine()
        defer { mac.connections.disconnectAll() }
        let router = PadRouter()
        router.compact = true
        #expect(router.column == .sidebar, "It starts on the list, as the iPhone does")
        #expect(router.sidebarShown)

        router.detail = .now
        #expect(router.column == .detail, "The page that was open already comes forward too")
        #expect(!router.sidebarShown)

        router.showSidebar()
        let navigation = router.openProject(mac.workspace(), view: "chat")
        #expect(router.column == .detail)

        router.openProject(mac.workspace())
        #expect(router.column == .sidebar, "A project opens in the list")

        router.show(view: "chat", in: navigation)
        #expect(router.column == .detail)
    }

    @Test func leavingTheProjectGoesBackToTheSidebar() {
        let mac = LoneMachine()
        defer { mac.connections.disconnectAll() }
        let router = PadRouter()
        router.compact = true
        router.close(router.openProject(mac.workspace(), view: "chat"))
        #expect(router.column == .sidebar)
        #expect(router.detail == .now)
    }

    @Test func theToggleMovesTheColumnInANarrowWindowAndTheSidebarInAWideOne() {
        let router = PadRouter()
        router.detail = .now
        router.sidebar = .all
        router.toggleSidebar()
        #expect(router.sidebar == .detailOnly)
        #expect(router.column == .detail)
        router.toggleSidebar()
        #expect(router.sidebar == .all)

        router.compact = true
        router.toggleSidebar()
        #expect(router.column == .sidebar)
        #expect(router.sidebar == .all)
        router.toggleSidebar()
        #expect(router.column == .detail)
    }

    @Test func resizingKeepsThePlace() {
        let fixture = ProjectRouterFixture()
        defer { fixture.shutdown() }
        let router = PadRouter()
        let navigation = router.openProject(fixture.workspace)
        router.show(view: "notes", in: navigation)
        router.compact = true
        #expect(router.column == .detail)
        #expect(router.shownID == "notes")
        #expect(router.path == [.project(navigation)])
        router.compact = false
        #expect(router.detail == .project)
        #expect(router.shownID == "notes")
        #expect(router.path == [.project(navigation)])
    }

    @Test func aViewOpenedFromTheInspectorIsNotLeftUnderItsSheet() {
        let fixture = ProjectRouterFixture()
        defer { fixture.shutdown() }
        let router = PadRouter()
        router.openProject(fixture.workspace, view: "notes")
        router.toggle(.files)
        router.show(file: "/repo/pool.ts")
        #expect(router.inspector == .files, "A column beside the content covers nothing")

        router.inspectorCovers = true
        #expect(router.showsInspector)
        router.show(file: "/repo/pool.ts")
        #expect(router.inspector == nil)
    }

    @Test func theInspectorLeavesTheContentRoomOrCoversIt() {
        #expect(!PadInspectorFrame.fits(in: 400))
        #expect(PadInspectorFrame.fits(in: 834))
        #expect(PadInspectorFrame.width(340, in: 834) == 340)
        #expect(PadInspectorFrame.width(900, in: 1180) == 520)
        #expect(PadInspectorFrame.width(520, in: 700) == 380)
        #expect(PadInspectorFrame.width(100, in: 834) == 300)
    }

    @Test func aSheetOfTheProjectShowsOverItsListOfViews() {
        let mac = LoneMachine()
        defer { mac.connections.disconnectAll() }
        let router = PadRouter()
        router.sidebar = .detailOnly
        router.openProject(mac.workspace()).pendingSheet = .launches
        #expect(router.sidebar == .all, "The page that puts the sheet up stands in the sidebar")
        router.compact = true
        router.detail = .now
        router.openProject(mac.workspace())
        #expect(router.column == .sidebar)
    }
}

@MainActor @Suite struct PadCommandTests {
    @Test func steppingGoesThroughTheViewsOfTheListAndAround() {
        let fixture = ProjectRouterFixture()
        defer { fixture.shutdown() }
        let router = PadRouter()
        #expect(!router.canStep)
        let navigation = router.openProject(fixture.workspace)
        #expect(router.canStep, "Also from a page of no project, through the list")
        router.show(view: "canvas", in: navigation)
        router.step(1)
        #expect(router.shownID == "notes")
        router.step(1)
        #expect(router.shownID == "canvas", "The divider is no view, and past the last comes the first")
        router.step(-1)
        #expect(router.shownID == "notes")
    }

    @Test func steppingFromANodeStartsAtItsCanvas() {
        let fixture = ProjectRouterFixture()
        defer { fixture.shutdown() }
        let router = PadRouter()
        router.show(view: "chat", in: router.openProject(fixture.workspace))
        router.step(1)
        #expect(router.shownID == "notes")
    }

    @Test func needsYouOpensWhereItsButtonStandsAndTheListAnswersElsewhere() {
        let fixture = ProjectRouterFixture()
        defer { fixture.shutdown() }
        let router = PadRouter()
        router.sidebar = .all
        router.showNeedsYou(waiting: ["other"])
        #expect(!router.needsYou, "The sidebar beside Home lists them itself")

        let navigation = router.openProject(fixture.workspace)
        router.showNeedsYou(waiting: ["other"])
        #expect(router.needsYou, "The project covers that list")
        router.needsYou = false

        router.show(view: "notes", in: navigation)
        router.showNeedsYou(waiting: ["notes"])
        #expect(!router.needsYou, "A chat does not point at its own question")

        router.showNeedsYou(waiting: ["notes", "other"])
        #expect(router.needsYou)
        #expect(router.detail == .project)

        router.needsYou = false
        router.detail = .now
        router.hideSidebar()
        router.showNeedsYou(waiting: ["other"])
        #expect(router.needsYou, "Without the list Home has the button too")
    }

    @Test func filesComesBackWithItsProjectFromAnotherPage() {
        let fixture = ProjectRouterFixture()
        defer { fixture.shutdown() }
        let router = PadRouter()
        router.openProject(fixture.workspace, view: "notes")
        router.toggle(.files)
        router.detail = .now
        router.toggle(.files)
        #expect(router.showsInspector)
        #expect(router.detail == .project)
        router.toggle(.files)
        #expect(router.inspector == nil)
    }

    @Test func everyShortcutHasAModifierAndItsOwnKey() {
        let shortcuts = PadKey.allCases.map(\.shortcut)
        #expect(shortcuts.allSatisfy { !$0.modifiers.isEmpty })
        #expect(Set(shortcuts).count == shortcuts.count)
    }

    @Test func withoutATerminalInFrontTheSearchKeyGoesToTheFieldOfTheSidebar() {
        let fixture = ProjectRouterFixture()
        defer { fixture.shutdown() }
        let router = PadRouter()
        router.openProject(fixture.workspace, view: "notes")
        router.openProject(fixture.workspace)
        router.sidebar = .detailOnly
        PadCommandTarget(router: router, now: NowModel(), settings: {}).search()
        #expect(router.searching)
        #expect(router.sidebarShown)
        #expect(router.path.isEmpty)
        #expect(router.detail == .project, "The content stays")
    }

    /// On screen, since the field is the system's: the key has to bring back a hidden sidebar and land in it.
    @Test func theSearchKeyPutsTheCursorInTheField() async throws {
        guard MobileDevice.isPad else { return }
        let design = DesignMachines.pair(DesignOutsideSample.answer, DesignPagesSample.answer)
        defer { design.shutdown() }
        let router = PadRouter()
        let window = UIWindow.showing(
            UIHostingController(
                rootView: PadHome(
                    runtime: design.runtime, projects: UnifiedProjects(), now: NowModel(), router: router,
                    showSettings: {}, addMachine: {})))
        defer { window.close() }
        try await Task.sleep(for: .milliseconds(500))
        router.sidebar = .detailOnly
        try await Task.sleep(for: .milliseconds(700))
        #expect(!window.holdsTheCursorInSearch)

        router.search()
        for _ in 0..<40 where !window.holdsTheCursorInSearch { try await Task.sleep(for: .milliseconds(50)) }
        #expect(window.holdsTheCursorInSearch)
        #expect(router.sidebar != .detailOnly)
    }

    @Test func whatSearchFindsOpensBesideTheResults() {
        let fixture = ProjectRouterFixture()
        defer { fixture.shutdown() }
        let router = PadRouter()
        router.sidebar = .all
        router.search()
        router.show(file: "/code/app/README.md", in: router.navigation(for: fixture.workspace))
        #expect(router.file == "/code/app/README.md")
        #expect(router.searching)
        #expect(router.path.isEmpty)
    }

    @Test func theSearchKeyClearsTheTerminalThatHasTheKeyboard() {
        let container = TerminalContainer(frame: CGRect(x: 0, y: 0, width: 200, height: 200))
        let terminal = container.terminal
        let controller = UIViewController()
        let window = UIWindow.showing(controller)
        defer { window.close() }
        controller.view.addSubview(container)
        var cleared = 0
        terminal.onClear = { cleared += 1 }
        #expect(terminal.becomeFirstResponder())

        let router = PadRouter()
        PadCommandTarget(router: router, now: NowModel(), settings: {}).search()
        #expect(cleared == 1)
        #expect(!router.searching)
        terminal.resignFirstResponder()
    }
}

extension UIView {
    fileprivate var holdsTheCursorInSearch: Bool {
        (self is UISearchTextField && isFirstResponder) || subviews.contains(where: \.holdsTheCursorInSearch)
    }
}

@MainActor @Suite struct ScenePlaceTests {
    @Test func aPlaceSurvivesItsStorageAndHomeIsNotNothing() {
        let place = ScenePlace(machineID: "mac", projectID: "app", viewID: "chat", alone: true)
        #expect(ScenePlace.read(ScenePlace.stored(place)) == place)
        #expect(ScenePlace.read(ScenePlace.stored(nil)) == nil)
        #expect(ScenePlace.read(Data("{".utf8)) == nil)
    }

    @Test func theIPadComesBackAtItsProjectAndView() throws {
        let mac = LoneMachine()
        defer { mac.connections.disconnectAll() }
        let router = PadRouter()
        #expect(router.place == nil)
        router.openProject(mac.workspace(), view: "chat")
        let place = try #require(router.place)
        #expect(place == ScenePlace(machineID: mac.machine.id, projectID: "app", viewID: "chat", alone: true))

        let next = PadRouter()
        next.restore(place, runtime: mac.runtime)
        #expect(next.place == place)
        #expect(next.detail == .project)
        #expect(next.path.isEmpty)
    }

    @Test func theProjectInTheSidebarComesBackWithItsViewAndWithout() throws {
        let mac = LoneMachine()
        defer { mac.connections.disconnectAll() }
        let router = PadRouter()
        router.openProject(mac.workspace())
        let listed = try #require(router.place)
        #expect(listed == ScenePlace(machineID: mac.machine.id, projectID: "app"))
        router.openProject(mac.workspace(), view: "chat")
        let both = try #require(router.place)
        #expect(!both.alone)
        for place in [listed, both] {
            let next = PadRouter()
            next.restore(place, runtime: mac.runtime)
            #expect(next.place == place)
            #expect(next.listed?.workspace.projectID == "app")
        }
    }

    @Test func theIPadComesBackAtItsMachine() throws {
        let mac = LoneMachine()
        defer { mac.connections.disconnectAll() }
        let router = PadRouter()
        router.machineID = mac.machine.id
        router.detail = .machines
        let place = try #require(router.place)
        let next = PadRouter()
        next.restore(place, runtime: mac.runtime)
        #expect(next.detail == .machines)
        #expect(next.machineID == mac.machine.id)
    }

    @Test func theIPhoneComesBackAtAProjectAViewOnItsOwnAndAMachine() throws {
        let mac = LoneMachine()
        defer { mac.connections.disconnectAll() }
        let id = mac.machine.id
        let project = PhoneRouter()
        project.openProject(mac.workspace(), view: "chat")
        let view = PhoneRouter()
        view.show(ProjectViewTarget(machineID: id, projectID: "app", viewID: "chat", itemID: "chat"), from: .home)
        let machine = PhoneRouter()
        machine.tab = .machines
        machine.showMachine(id)
        for router in [project, view, machine] {
            let place = try #require(router.place)
            let next = PhoneRouter()
            next.restore(place, runtime: mac.runtime)
            #expect(next.place == place)
            #expect(next.tab == router.tab)
        }
    }

    @Test func aMachineThatLeftTheAccountIsGone() async {
        let mac = LoneMachine()
        defer { mac.connections.disconnectAll() }
        #expect(
            await ScenePlaceCheck.of(ScenePlace(machineID: "sold", projectID: "app"), runtime: mac.runtime) == .gone)
        #expect(await ScenePlaceCheck.of(ScenePlace(machineID: mac.machine.id), runtime: mac.runtime) == .there)
        let router = PadRouter()
        router.restore(ScenePlace(machineID: "sold", projectID: "app"), runtime: mac.runtime)
        #expect(router.detail == .now)
    }

    @Test func onlyAProjectThatIsStillOpenComesBack() async {
        let machine = ScriptedMachine([
            .projectList: { _ in
                .object([
                    "projects": .array([
                        ProjectRowWire.summary("open"), ProjectRowWire.summary("closed", closed: 1_792_000_000_000),
                        ProjectRowWire.summary("moved", available: false),
                    ])
                ])
            }
        ])
        #expect(await ScenePlaceCheck.of(projectID: "open", client: machine) == .there)
        #expect(await ScenePlaceCheck.of(projectID: "closed", client: machine) == .gone)
        #expect(await ScenePlaceCheck.of(projectID: "moved", client: machine) == .gone)
        #expect(await ScenePlaceCheck.of(projectID: "deleted", client: machine) == .gone)
        #expect(machine.requests.allSatisfy { $0 == .projectList }, "Asking opens nothing on the machine")
        machine.refusals = [.projectList: "offline"]
        #expect(await ScenePlaceCheck.of(projectID: "open", client: machine) == .unknown)
    }
}

@MainActor @Suite struct HomeMachinesTests {
    @Test func aMachineThatCannotBeReachedIsNamedAndTriedAgain() async {
        let mac = LoneMachine()
        defer { mac.connections.disconnectAll() }
        let now = NowModel()
        #expect(!now.unanswered, "Nothing was tried yet")
        now.reconcile(runtime: mac.runtime)
        defer { now.stop() }
        let session = mac.runtime.session(for: mac.machine)
        #expect(session.lost)
        #expect(now.unanswered)
        #expect(now.problem(on: mac.machine.id) == nil, "Only a connected machine has a problem of its own")

        await now.refresh()
        #expect(session.lost, "A try that finds no way to the machine says so again")
        await now.reconnect(mac.machine.id)
        #expect(now.unanswered)
    }
}

@MainActor @Suite struct LaunchAddressTests {
    private func view(state: String, port: Int? = nil, url: String? = nil) throws -> LaunchView {
        let book = LaunchWire.document(
            [LaunchWire.entry("web", extra: url.map { ["url": .string($0)] } ?? [:])], approved: ["web"]
        ).launchBook
        let status = LaunchWire.status("web", state: state, port: port).launchStatus
        return try #require(LaunchLogic.views(document: book, statuses: ["web": status])["web"])
    }

    @Test func aRunningLaunchHasItsOwnAddressOrTheOneOfItsPort() throws {
        #expect(LaunchAddress(try view(state: "running", port: 5173))?.url == "http://localhost:5173")
        let named = LaunchAddress(try view(state: "running", port: 5173, url: "https://app.test/"))
        #expect(named?.url == "https://app.test/")
        #expect(named?.short == "app.test")
        #expect(LaunchAddress(try view(state: "exited", port: 5173)) == nil)
        #expect(LaunchAddress(try view(state: "running")) == nil)
    }

    @Test func anAddressOnTheMachineOpensOnlyWhereItsPortsDo() throws {
        let older = ScriptedMachine()
        #expect(LaunchAddress(try view(state: "running", port: 5173))?.opens(on: older) == false)
        #expect(LaunchAddress(try view(state: "running", url: "https://app.test"))?.opens(on: older) == true)
    }
}

@MainActor @Suite struct MobileContrastTests {
    private func ratio(_ front: UIColor, on back: UIColor, _ traits: UITraitCollection) -> Double {
        func luminance(_ color: UIColor) -> Double {
            var red: CGFloat = 0
            var green: CGFloat = 0
            var blue: CGFloat = 0
            color.resolvedColor(with: traits).getRed(&red, green: &green, blue: &blue, alpha: nil)
            let linear = [red, green, blue].map { Double($0 <= 0.03928 ? $0 / 12.92 : pow(($0 + 0.055) / 1.055, 2.4)) }
            return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
        }
        let values = [luminance(front), luminance(back)].sorted()
        return (values[1] + 0.05) / (values[0] + 0.05)
    }

    private func traits(_ style: UIUserInterfaceStyle, _ contrast: UIAccessibilityContrast) -> UITraitCollection {
        UITraitCollection {
            $0.userInterfaceStyle = style
            $0.accessibilityContrast = contrast
        }
    }

    private let grounds = [
        MobileStyle.surfaceColor, MobileStyle.panelColor, MobileStyle.canvasColor, MobileStyle.insetColor,
    ]

    @Test(arguments: [UIUserInterfaceStyle.light, .dark]) func increaseContrastReachesSevenToOneForText(
        _ style: UIUserInterfaceStyle
    ) {
        let texts = [
            MobileStyle.textColor, MobileStyle.mutedColor, MobileStyle.statusRunningColor, MobileStyle.statusErrorColor,
            MobileStyle.statusNeedsYouColor, MobileStyle.statusIdleColor,
        ]
        for ground in grounds {
            for text in texts { #expect(ratio(text, on: ground, traits(style, .high)) >= 7) }
            for line in [MobileStyle.faintColor, MobileStyle.borderColor] {
                #expect(ratio(line, on: ground, traits(style, .high)) >= 3)
            }
        }
    }

    @Test func theTokensStayWithoutIt() {
        let color = MobileStyle.mutedColor.resolvedColor(with: traits(.light, .normal))
        #expect(color == MobileStyle.adaptive(RuimteColors.muted).resolvedColor(with: traits(.light, .normal)))
    }
}
