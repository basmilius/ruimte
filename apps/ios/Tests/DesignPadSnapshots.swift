import Foundation
import RuimtePulsar
import RuimteTransport
import SwiftUI
import Testing
import UIKit

@testable import Ruimte

/// Renders the iPad's home in landscape (the Inbox, a chat with Git in its inspector, a canvas with the sidebar
/// collapsed, the palette and Needs you as a popover) against machines that answer from the design's sample data.
/// Runs only on an iPad and when `RUIMTE_DESIGN_SNAPSHOTS` names a folder.
@Suite(.serialized) @MainActor struct DesignPadSnapshots {
    private nonisolated static let folder = ProcessInfo.processInfo.environment["RUIMTE_DESIGN_SNAPSHOTS"]

    @Test(.enabled(if: folder != nil)) func pad() async throws {
        // The iPhone's renders come from the other suites; the iPad's frame only draws on an iPad.
        guard MobileDevice.isPad else { return }
        let domain = "DesignPadSnapshots.\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: domain))
        defer { defaults.removePersistentDomain(forName: domain) }
        let design = DesignMachines(
            order: ["MacBook Pro", "Mac mini"],
            answers: [
                "MacBook Pro": { request, payload in
                    DesignOutsideSample.answer(request, payload) ?? DesignPagesSample.answer(request, payload)
                        ?? DesignSample.macBook(request, payload)
                },
                "Mac mini": DesignSample.macMini,
            ],
            offline: [])
        defer { design.shutdown() }
        let projects = UnifiedProjects(defaults: defaults)
        let now = NowModel()
        let router = PadRouter()
        // The window stands beyond a portrait screen, where the split view would hide its sidebar by itself.
        router.sidebar = .all

        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        // The design's iPad is an 11-inch one in landscape. A test cannot turn the simulator, but a window may be
        // larger than its screen, and it draws whole.
        window.frame = CGRect(x: 0, y: 0, width: 1180, height: 820)
        window.windowLevel = .alert + 1
        window.overrideUserInterfaceStyle = .dark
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
        try save(window, name: "D1")

        let ruimte = try #require(projects.open.first { $0.summary.projectId == "ruimte" })
        router.openProject(ruimte.workspace(design.runtime), view: "composer-queue")
        router.inspector = .git
        try await Task.sleep(for: .milliseconds(3000))
        try save(window, name: "D2")

        router.inspector = nil
        router.needsYou = true
        try await Task.sleep(for: .milliseconds(2000))
        try save(window, name: "D5")
        router.needsYou = false
        try await Task.sleep(for: .milliseconds(800))

        router.sidebar = .detailOnly
        UserDefaults.standard.set(true, forKey: Settings.canvasMinimap.name)
        defer { UserDefaults.standard.removeObject(forKey: Settings.canvasMinimap.name) }
        router.show(view: "main")
        try await Task.sleep(for: .milliseconds(3000))
        try save(window, name: "D3")
        UserDefaults.standard.removeObject(forKey: Settings.canvasMinimap.name)

        // The project itself, pushed in the sidebar with all its views.
        router.sidebar = .all
        router.openProject(ruimte.workspace(design.runtime))
        try await Task.sleep(for: .milliseconds(2000))
        try save(window, name: "D-project")
        router.browsing = false
        router.detail = .now
        try await Task.sleep(for: .milliseconds(1000))
        router.palette = true
        router.paletteQuery = "comp"
        try await Task.sleep(for: .milliseconds(2500))
        try save(window, name: "D4")
        router.palette = false
        try await Task.sleep(for: .milliseconds(800))
        // Machines: the list and the machine beside it under one bar, then with the sidebar hidden.
        router.detail = .machines
        try await Task.sleep(for: .milliseconds(2000))
        try save(window, name: "D-machines")
        router.sidebar = .detailOnly
        try await Task.sleep(for: .milliseconds(1500))
        try save(window, name: "D-machines-hidden")
        router.sidebar = .all
        print("design-unanswered \(design.unanswered.sorted())")
        for (type, problem) in design.invalid { print("design-invalid \(type): \(problem)") }
    }

    private func save(_ window: UIWindow, name: String) throws {
        let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in
            window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
        let folder = URL(fileURLWithPath: try #require(Self.folder), isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try #require(image.pngData()).write(to: folder.appendingPathComponent("\(name).png"))
    }
}
