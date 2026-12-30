import RuimtePulsar
import RuimteTransport
import SwiftUI
import Testing
import UIKit

@testable import Ruimte

/// On screen, since a tap from outside the app ends by what a person presses in a window and not by what opens there
/// by itself.
@Suite(.serialized) @MainActor struct OutsideTapTests {
    private let scene = "window"

    @Test func aNotificationThatFindsItsProjectLeavesTheNewerTapAlone() async throws {
        let design = DesignMachines.pair(DesignOutsideSample.answer, DesignPagesSample.answer)
        defer { design.shutdown() }
        design.runtime.account = Account(id: "design-account", provider: .apple, login: nil)
        let notifications = design.runtime.notifications
        let machineID = try #require(design.machines.first?.id)
        let now = NowModel()
        defer { now.stop() }
        now.reconcile(runtime: design.runtime)
        for _ in 0..<100 where now.entries.isEmpty { try await Task.sleep(for: .milliseconds(50)) }

        notifications.ask(for: chat("composer-queue", on: machineID), tap: notifications.tap())
        let older = try #require(notifications.take(in: scene, active: true))
        // The push of the newer one is still being read.
        let newer = notifications.tap()
        let router = PadRouter()
        router.open(older)
        let window = UIWindow.showing(
            UIHostingController(
                rootView: PadHome(
                    runtime: design.runtime, projects: UnifiedProjects(), now: now, router: router, showSettings: {},
                    addMachine: {}
                )
                .environment(\.movedOn, movedOn(notifications))))
        defer { window.close() }
        for _ in 0..<100 where router.detail != .project { try await Task.sleep(for: .milliseconds(50)) }
        #expect(router.detail == .project, "The older one found its project")
        await displayFrames()

        notifications.ask(for: chat("newer", on: machineID), tap: newer)
        #expect(notifications.take(in: scene, active: true)?.nodeID == "newer")
    }

    @Test(arguments: ["New chat", "Open folder"])
    func aSheetOpenedOnHomeEndsALinkThatWaits(_ way: String) async throws {
        try NativePresentationProbe.enableAccessibility()
        let design = DesignMachines.pair(DesignOutsideSample.answer, DesignPagesSample.answer)
        defer { design.shutdown() }
        let notifications = design.runtime.notifications
        let machineID = try #require(design.machines.first?.id)
        notifications.ask(for: chat("composer-queue", on: machineID), tap: notifications.tap(in: scene))
        let router = PhoneRouter()
        let window = UIWindow.showing(
            UIHostingController(
                rootView: PhoneHome(
                    runtime: design.runtime, projects: UnifiedProjects(), now: NowModel(), router: router,
                    showSettings: {}, addMachine: {}
                )
                .environment(\.movedOn, movedOn(notifications))))
        defer { window.close() }
        let pressed = await press(way, in: window)
        try #require(pressed)
        await displayFrames()

        design.runtime.account = Account(id: "design-account", provider: .apple, login: nil)
        #expect(notifications.destination(in: scene, active: true) == nil)
    }

    @Test func aRowPressedInTheSidebarEndsALinkThatWaits() async throws {
        try NativePresentationProbe.enableAccessibility()
        let design = DesignMachines.pair(DesignOutsideSample.answer, DesignPagesSample.answer)
        defer { design.shutdown() }
        let notifications = design.runtime.notifications
        let machineID = try #require(design.machines.first?.id)
        notifications.ask(for: chat("composer-queue", on: machineID), tap: notifications.tap(in: scene))
        let router = PadRouter()
        router.sidebar = .all
        let window = UIWindow.showing(
            UIHostingController(
                rootView: PadHome(
                    runtime: design.runtime, projects: UnifiedProjects(), now: NowModel(), router: router,
                    showSettings: {}, addMachine: {}
                )
                .environment(\.movedOn, movedOn(notifications))))
        defer { window.close() }
        let pressed = await press("Routines", in: window)
        try #require(pressed)
        #expect(router.path == [.routines(nil)])

        design.runtime.account = Account(id: "design-account", provider: .apple, login: nil)
        #expect(notifications.destination(in: scene, active: true) == nil)
    }

    @Test(arguments: [AppDoor.Place.needsYou, .voice, .newChat(nil)])
    func aShortcutThatWaitedLeavesTheNewerTap(_ place: AppDoor.Place) async throws {
        let design = DesignMachines.pair(DesignOutsideSample.answer, DesignPagesSample.answer)
        defer { design.shutdown() }
        let notifications = design.runtime.notifications
        // A machine the start still has to bring, so the link waits after the shortcut is heard.
        let late = design.runtime.machines.removeLast()
        AppDoor.shared.open(place, at: .now.addingTimeInterval(-5))
        notifications.ask(for: chat("newer", on: late.id), tap: notifications.tap(in: scene))
        let voiceScene = VoiceScene(id: scene)
        voiceScene.movedOn = movedOn(notifications)
        let window = UIWindow.showing(
            UIHostingController(
                rootView: Color.clear.modifier(
                    AppDoorWatch(
                        runtime: design.runtime, now: NowModel(), router: PhoneRouter(), padRouter: PadRouter(),
                        voiceScene: voiceScene, clear: {})
                )
                .environment(\.scenePhase, .active)))
        defer { window.close() }
        design.runtime.account = Account(id: "design-account", provider: .apple, login: nil)
        for _ in 0..<100 where AppDoor.shared.request != nil { await displayFrames() }
        #expect(AppDoor.shared.request == nil)
        await displayFrames(3)

        design.runtime.machines.append(late)
        #expect(notifications.destination(in: scene, active: true)?.nodeID == "newer")
        #expect(!voiceScene.showsPanel)
    }

    @Test func aMachinePickedForHomeEndsALinkThatWaits() async throws {
        try NativePresentationProbe.enableAccessibility()
        let domain = "OutsideTapTests.\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: domain))
        defer { defaults.removePersistentDomain(forName: domain) }
        let design = DesignMachines.pair(DesignOutsideSample.answer, DesignPagesSample.answer)
        defer { design.shutdown() }
        let notifications = design.runtime.notifications
        let machine = try #require(design.machines.first)
        notifications.ask(for: chat("composer-queue", on: machine.id), tap: notifications.tap(in: scene))
        let home = HomeModel(defaults: defaults)
        let window = UIWindow.showing(
            UIHostingController(
                rootView: HomeAgentColumns(
                    part: .first, runtime: design.runtime, now: NowModel(), home: home, folds: .shared,
                    doors: HomeDoors(
                        open: { _ in }, openRoutine: { _ in }, openProject: { _ in }, openSheet: { _, _ in },
                        addMachine: {}),
                    openLink: { _ in }, newChat: {}, openFolder: {}
                )
                .environment(\.movedOn, movedOn(notifications))))
        defer { window.close() }
        let session = try #require(design.runtime.session(machineID: machine.id))
        let pressed = await press(session.endpoint.label ?? machine.name, in: window)
        try #require(pressed)
        #expect(home.machineID == machine.id)

        design.runtime.account = Account(id: "design-account", provider: .apple, login: nil)
        #expect(notifications.destination(in: scene, active: true) == nil)
    }

    @Test(arguments: [false, true]) func workInAComposerEndsALinkThatWaits(attaching: Bool) async throws {
        let design = DesignMachines.pair(DesignOutsideSample.answer, DesignPagesSample.answer)
        defer { design.shutdown() }
        let notifications = design.runtime.notifications
        let machineID = try #require(design.machines.first?.id)
        notifications.ask(for: chat("composer-queue", on: machineID), tap: notifications.tap(in: scene))
        let root = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let model = ChatModel(client: ScriptedMachine(), chatID: "chat", machineID: machineID, draftRoot: root)
        let host = UIHostingController(
            rootView: ComposerStage(model: model).environment(\.movedOn, movedOn(notifications)))
        let window = UIWindow.showing(host)
        defer { window.close() }
        await displayFrames(2)
        let field = try #require(host.view.descendant(of: ComposerTextView.self))
        if attaching {
            let attach = try #require(field.importItems)
            attach([NSItemProvider(object: UIImage())])
        } else {
            #expect(field.becomeFirstResponder())
        }
        await displayFrames()

        design.runtime.account = Account(id: "design-account", provider: .apple, login: nil)
        #expect(notifications.destination(in: scene, active: true) == nil)
    }

    /// A window that comes back to its place is no tap, so it takes nothing down.
    @Test func aWindowThatComesBackLeavesAnOpenAnswerOnHome() async throws {
        let domain = "OutsideTapTests.\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: domain))
        defer { defaults.removePersistentDomain(forName: domain) }
        let design = DesignMachines.pair(DesignOutsideSample.answer, DesignPagesSample.answer)
        defer { design.shutdown() }
        let machineID = try #require(design.machines.first?.id)
        let home = HomeModel(defaults: defaults)
        home.pick(machineID, runtime: design.runtime)
        let stage = RestoringStage(
            runtime: design.runtime, home: home, router: PhoneRouter(), padRouter: PadRouter(),
            opening: ScenePlace(machineID: machineID, projectID: "ruimte"))
        let window = UIWindow.showing(UIHostingController(rootView: stage.environment(\.scenePhase, .active)))
        defer { window.close() }
        await displayFrames(2)
        let answer = try #require(home.store?.kept.answer)
        let question = #"[{"kind":"user","id":"u","createdAt":1000,"turnId":"t","text":"What is next?"}]"#
        let items = try JSONDecoder().decode([ChatItem].self, from: Data(question.utf8))
        answer.see(HomeExchange(items: items), working: false)
        answer.open()
        await displayFrames()

        design.runtime.account = Account(id: "design-account", provider: .apple, login: nil)
        for _ in 0..<200 where stage.project == nil { await displayFrames() }
        #expect(stage.project == "ruimte")
        await displayFrames(2)
        #expect(answer.opens)
    }

    private func movedOn(_ notifications: NotificationCoordinator) -> MovedOnAction {
        MovedOnAction(scene: scene) { [scene] in notifications.movedOn(in: scene) }
    }

    private func chat(_ id: String, on machineID: String) -> NotificationDestination {
        NotificationDestination(machineID: machineID, nodeID: id, target: "chat")
    }

    private func press(_ label: String, in window: UIWindow) async -> Bool {
        for _ in 0..<120 {
            await displayFrames()
            for element in NativePresentationProbe.elements(in: window)
            where element.accessibilityLabel == label && element.accessibilityActivate() {
                return true
            }
        }
        return false
    }
}

private struct ComposerStage: View {
    let model: ChatModel
    @State private var sheets = ChatComposerSheets()
    @State private var focused = false

    var body: some View {
        ChatComposerView(model: model, sheets: sheets, focused: $focused, availableHeight: 600) { _ in }
    }
}

private struct RestoringStage: View {
    let runtime: AppRuntime
    let home: HomeModel
    let router: PhoneRouter
    let padRouter: PadRouter
    let opening: ScenePlace

    var project: String? { (MobileDevice.isPad ? padRouter.listed : router.project)?.workspace.projectID }

    var body: some View {
        Color.clear
            .modifier(
                HomeKeeper(
                    runtime: runtime, home: home, landings: MobileDevice.isPad ? padRouter.landings : router.landings)
            )
            .modifier(SceneRestoration(runtime: runtime, router: router, padRouter: padRouter, opening: opening))
    }
}
