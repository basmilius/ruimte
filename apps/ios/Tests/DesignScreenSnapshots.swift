import Foundation
import RuimtePulsar
import RuimteTransport
import SwiftUI
import Testing
import UIKit

@testable import Ruimte

/// Renders the iPhone's home per tab against machines that answer from the design's sample data (`DesignMachines`),
/// to PNG files to hold beside the design. Runs only when `RUIMTE_DESIGN_SNAPSHOTS` names a folder
/// (`TEST_RUNNER_RUIMTE_DESIGN_SNAPSHOTS` through `xcodebuild`), since it waits on layout.
@Suite(.serialized) @MainActor struct DesignScreenSnapshots {
    private nonisolated static let folder = ProcessInfo.processInfo.environment["RUIMTE_DESIGN_SNAPSHOTS"]

    @Test(.enabled(if: folder != nil)) func home() async throws {
        let domain = "DesignScreenSnapshots.\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: domain))
        defer { defaults.removePersistentDomain(forName: domain) }
        let design = DesignMachines(
            order: ["MacBook Pro", "Mac mini"],
            answers: ["MacBook Pro": DesignSample.macBook, "Mac mini": DesignSample.macMini],
            offline: ["Studio", "Old MacBook Air"])
        defer { design.shutdown() }
        for machine in design.machines {
            guard let known = DesignSample.offlineProjects[machine.name] else { continue }
            let summaries = known.map { id, name in
                JSONValue.object([
                    "projectId": .string(id), "name": .string(name), "color": .string("#6f6f78"),
                    "folder": .string("/work/\(id)"), "lastOpenedAt": .number(1), "closedAt": .null,
                    "available": .bool(true),
                ])
            }
            defaults.set(try JSONValue.array(summaries).encoded(), forKey: "ruimte.ios.projects.\(machine.id)")
            defaults.set(machine.publicKey, forKey: "ruimte.ios.projects.\(machine.id).publicKey")
        }
        let projects = UnifiedProjects(defaults: defaults)
        let now = NowModel()
        let router = PhoneRouter()

        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.windowLevel = .alert + 1
        window.overrideUserInterfaceStyle = .dark
        window.rootViewController = UIHostingController(
            rootView: PhoneHome(
                runtime: design.runtime, projects: projects, now: now, router: router, showSettings: {},
                addMachine: {}))
        window.isHidden = false
        defer { window.isHidden = true }
        projects.reconcile(runtime: design.runtime)
        now.reconcile(runtime: design.runtime)
        // Until both machines answered what the Inbox and Projects show, or ten seconds passed.
        for _ in 0..<50 where now.board.needsYou.count < 2 || projects.open.count < 5 {
            try await Task.sleep(for: .milliseconds(200))
        }
        print("design-loaded needs-you \(now.board.needsYou.map(\.title)), open \(projects.open.map(\.summary.name))")
        try await Task.sleep(for: .milliseconds(1000))

        let shots: [(String, PhoneTab, String)] = [
            ("I1", .inbox, ""), ("P1", .projects, ""), ("I7", .routines, ""), ("M1", .machines, ""),
            ("Z1", .search, ""), ("Z2", .search, "relea"),
        ]
        for (name, tab, query) in shots {
            router.tab = tab
            router.searchQuery = query
            try await Task.sleep(for: .milliseconds(1500))
            try save(window, name: name)
        }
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
