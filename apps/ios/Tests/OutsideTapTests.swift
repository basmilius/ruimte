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
