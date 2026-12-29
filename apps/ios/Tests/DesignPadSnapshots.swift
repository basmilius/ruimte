import Foundation
import RuimtePulsar
import RuimteTransport
import SwiftUI
import Testing
import UIKit

@testable import Ruimte

/// How long `hold` keeps the iPad's home up; nil leaves it out.
private let padHold = ProcessInfo.processInfo.environment["RUIMTE_PAD_HOLD"].flatMap(Double.init)
private let padWidthFile = ProcessInfo.processInfo.environment["RUIMTE_PAD_WIDTH_FILE"]

/// Renders the iPad's home in landscape (Home, a chat with Git in its inspector, a canvas with the sidebar
/// collapsed, the palette and Needs you as a popover) against machines that answer from the design's sample data.
/// Runs only on an iPad and when `RUIMTE_DESIGN_SNAPSHOTS` names a folder.
@Suite(.serialized) @MainActor struct DesignPadSnapshots {
    @Test(.enabled(if: designSnapshotFolder != nil)) func pad() async throws {
        // The iPhone's renders come from the other suites; the iPad's frame only draws on an iPad.
        guard MobileDevice.isPad else { return }
        let domain = "DesignPadSnapshots.\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: domain))
        defer { defaults.removePersistentDomain(forName: domain) }
        let design = DesignMachines.pair(DesignOutsideSample.answer, DesignPagesSample.answer)
        defer { design.shutdown() }
        let projects = UnifiedProjects(defaults: defaults)
        let now = NowModel()
        let router = PadRouter()
        // The window stands beyond a portrait screen, where the split view would hide its sidebar by itself.
        router.sidebar = .all

        let window = UIWindow.overApp()
        // The design's iPad is an 11-inch one in landscape. A test cannot turn the simulator, but a window may be
        // larger than its screen, and it draws whole.
        window.frame = CGRect(x: 0, y: 0, width: 1180, height: 820)
        window.rootViewController = UIHostingController(
            rootView: PadHome(
                runtime: design.runtime, projects: projects, now: now, router: router, showSettings: {},
                addMachine: {}
            )
            .environment(\.canvasPreset, CanvasPreset(selection: ["composer-queue"])))
        window.isHidden = false
        defer { window.isHidden = true }
        projects.reconcile(runtime: design.runtime)
        now.reconcile(runtime: design.runtime)
        for _ in 0..<50 where now.board.needsYou.count < 2 || projects.open.count < 5 {
            try await Task.sleep(for: .milliseconds(200))
        }
        try await Task.sleep(for: .milliseconds(1500))
        try window.saveDesign("D1")

        let ruimte = try #require(projects.open.first { $0.summary.projectId == "ruimte" })
        router.openProject(ruimte.workspace(design.runtime), view: "composer-queue")
        router.inspector = .git
        try await Task.sleep(for: .milliseconds(3000))
        try window.saveDesign("D2")

        router.inspector = nil
        router.needsYou = true
        try await Task.sleep(for: .milliseconds(2000))
        try window.saveDesign("D5")
        router.needsYou = false
        try await Task.sleep(for: .milliseconds(800))

        router.sidebar = .detailOnly
        UserDefaults.standard.set(true, forKey: Settings.canvasMinimap.name)
        defer { UserDefaults.standard.removeObject(forKey: Settings.canvasMinimap.name) }
        router.openProject(ruimte.workspace(design.runtime), view: "main")
        try await Task.sleep(for: .milliseconds(3000))
        try window.saveDesign("D3")
        UserDefaults.standard.removeObject(forKey: Settings.canvasMinimap.name)

        // The project itself, pushed in the sidebar with all its views.
        router.sidebar = .all
        router.openProject(ruimte.workspace(design.runtime))
        try await Task.sleep(for: .milliseconds(2000))
        try window.saveDesign("D-project")
        router.path = []
        router.detail = .now
        try await Task.sleep(for: .milliseconds(1000))
        router.palette = true
        router.paletteQuery = "comp"
        try await Task.sleep(for: .milliseconds(2500))
        try window.saveDesign("D4")
        router.palette = false
        try await Task.sleep(for: .milliseconds(800))
        // Machines: the list and the machine beside it under one bar, then with the sidebar hidden.
        router.detail = .machines
        try await Task.sleep(for: .milliseconds(2000))
        try window.saveDesign("D-machines")
        router.sidebar = .detailOnly
        try await Task.sleep(for: .milliseconds(1500))
        try window.saveDesign("D-machines-hidden")
        router.sidebar = .all
        design.report()
    }

    /// Keeps the iPad's home on screen with the sample machines for `RUIMTE_PAD_HOLD` seconds, for a person or an agent
    /// to use it in the simulator: turn it, type in it. The number in `RUIMTE_PAD_WIDTH_FILE` is how many points wide
    /// it is, read again all the time, so the window grows and shrinks while it is used.
    @Test(.enabled(if: padHold != nil)) func hold() async throws {
        guard MobileDevice.isPad, let padHold else { return }
        let design = DesignMachines.pair(
            { request, payload in
                switch request {
                case .homeWatch: DesignHomeSample.named(DesignHomeSample.answered)
                case .homeUnwatch: .object([:])
                case .homeStart, .homePrepare: DesignHomeSample.chat
                case .chatAttach where payload.text("chatId") == "home-chat": DesignHomeSample.thread
                default: nil
                }
            }, DesignOutsideSample.answer, DesignPagesSample.answer)
        defer { design.shutdown() }
        let picked = UserDefaults.standard.string(forKey: DesignHomeSnapshots.machineKey)
        UserDefaults.standard.set(design.machines[0].id, forKey: DesignHomeSnapshots.machineKey)
        defer { UserDefaults.standard.set(picked, forKey: DesignHomeSnapshots.machineKey) }
        let projects = UnifiedProjects()
        let now = NowModel()
        let window = UIWindow.showing(
            UIHostingController(
                rootView: PadHome(
                    runtime: design.runtime, projects: projects, now: now, router: PadRouter(), showSettings: {},
                    addMachine: {}
                )
                .environment(\.scenePhase, .active)))
        // Behind the menus and alerts of the system.
        window.windowLevel = .normal + 1
        defer { window.close() }
        projects.reconcile(runtime: design.runtime)
        now.reconcile(runtime: design.runtime)
        let full = window.frame
        let end = ContinuousClock.now + .seconds(padHold)
        while ContinuousClock.now < end {
            let asked = padWidthFile.flatMap { try? String(contentsOfFile: $0, encoding: .utf8) }
            let width = asked.flatMap { Double($0.trimmingCharacters(in: .whitespacesAndNewlines)) } ?? full.width
            let turned = window.windowScene?.coordinateSpace.bounds ?? full
            window.traitOverrides.horizontalSizeClass = width < 700 ? .compact : .regular
            window.frame = CGRect(x: 0, y: 0, width: min(width, turned.width), height: turned.height)
            try await Task.sleep(for: .milliseconds(300))
        }
    }

    /// A window with room for one column: the content on top, the sidebar in its place, and the palette, Git and
    /// Machines in that width.
    @Test(.enabled(if: designSnapshotFolder != nil)) func narrow() async throws {
        guard MobileDevice.isPad else { return }
        let domain = "DesignPadSnapshots.\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: domain))
        defer { defaults.removePersistentDomain(forName: domain) }
        let design = DesignMachines.pair(DesignOutsideSample.answer, DesignPagesSample.answer)
        defer { design.shutdown() }
        let projects = UnifiedProjects(defaults: defaults)
        let now = NowModel()
        let router = PadRouter()
        let controller = UIHostingController(
            rootView: PadHome(
                runtime: design.runtime, projects: projects, now: now, router: router, showSettings: {},
                addMachine: {}))
        controller.traitOverrides.horizontalSizeClass = .compact
        let window = UIWindow.showing(controller, size: CGSize(width: 400, height: 820))
        window.overrideUserInterfaceStyle = .dark
        defer { window.close() }
        projects.reconcile(runtime: design.runtime)
        now.reconcile(runtime: design.runtime)
        for _ in 0..<50 where now.board.needsYou.count < 2 || projects.open.count < 5 {
            try await Task.sleep(for: .milliseconds(200))
        }
        #expect(router.compact)
        try await shoot(window, name: "N1-home")
        router.showSidebar()
        try await shoot(window, name: "N2-sidebar")
        #expect(router.column == .sidebar)

        let ruimte = try #require(projects.open.first { $0.summary.projectId == "ruimte" })
        router.openProject(ruimte.workspace(design.runtime), view: "composer-queue")
        try await shoot(window, name: "N3-chat")
        #expect(router.shownID == "composer-queue")
        #expect(router.column == .detail)
        router.toggle(.git)
        try await shoot(window, name: "N4-git")
        router.inspector = nil
        router.detail = .machines
        try await shoot(window, name: "N5-machines")
        router.palette = true
        router.paletteQuery = "comp"
        try await shoot(window, name: "N6-palette")
        router.palette = false

        // Wider and narrow again, as a window a person drags.
        router.openProject(ruimte.workspace(design.runtime), view: "composer-queue")
        window.frame.size.width = 1180
        controller.traitOverrides.horizontalSizeClass = .regular
        try await shoot(window, name: "N7-wide")
        #expect(!router.compact)
        #expect(router.shownID == "composer-queue")
        window.frame.size.width = 400
        controller.traitOverrides.horizontalSizeClass = .compact
        try await shoot(window, name: "N8-narrow-again")
        #expect(router.column == .detail)
        #expect(router.shownID == "composer-queue")

        // The inspector keeps standing over a resize, as a column and as a sheet.
        window.frame.size.width = 1180
        controller.traitOverrides.horizontalSizeClass = .regular
        router.inspector = .git
        try await shoot(window, name: "N9-wide-git")
        window.frame.size.width = 400
        controller.traitOverrides.horizontalSizeClass = .compact
        try await shoot(window, name: "N10-narrow-git")
        #expect(router.inspector == .git)
        window.frame.size.width = 1180
        controller.traitOverrides.horizontalSizeClass = .regular
        try await shoot(window, name: "N11-wide-git-again")
        #expect(router.inspector == .git)
        router.inspector = nil
        window.frame.size.width = 400
        controller.traitOverrides.horizontalSizeClass = .compact
        try await shoot(window, name: "N12-narrow-chat")

        // The system's own way back tells the router.
        let split = try #require(Self.split(in: controller))
        let stack = try #require(split.viewController(for: .primary)?.navigationController ?? Self.stack(in: split))
        stack.popViewController(animated: false)
        try await shoot(window, name: "N13-back")
        #expect(router.column == .sidebar)
    }

    private static func split(in controller: UIViewController) -> UISplitViewController? {
        (controller as? UISplitViewController) ?? controller.children.lazy.compactMap(split(in:)).first
    }

    private static func stack(in controller: UIViewController) -> UINavigationController? {
        (controller as? UINavigationController) ?? controller.children.lazy.compactMap(stack(in:)).first
    }

    private func shoot(_ window: UIWindow, name: String) async throws {
        try await Task.sleep(for: .milliseconds(2000))
        try window.saveDesign(name)
    }
}
