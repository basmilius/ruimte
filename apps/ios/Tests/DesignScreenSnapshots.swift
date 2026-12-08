import Foundation
import RuimtePulsar
import RuimteTransport
import SwiftUI
import Testing
import UIKit

@testable import Ruimte

/// Renders the iPhone's home per tab, Search with and without text among them, to PNG files to hold beside the
/// design. Runs only when `RUIMTE_DESIGN_SNAPSHOTS` names a folder (`TEST_RUNNER_RUIMTE_DESIGN_SNAPSHOTS` through
/// `xcodebuild`), since it waits on layout. Its machines never connect, so they stand offline.
@Suite(.serialized) @MainActor struct DesignScreenSnapshots {
    private nonisolated static let folder = ProcessInfo.processInfo.environment["RUIMTE_DESIGN_SNAPSHOTS"]

    @Test(.enabled(if: folder != nil)) func home() async throws {
        let domain = "DesignScreenSnapshots.\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: domain))
        defer { defaults.removePersistentDomain(forName: domain) }
        let mac = machine("mac", name: "MacBook Pro")
        let studio = machine("studio", name: "Studio")
        for (machine, names) in [(mac, ["Ruimte", "ADE CORE", "site"]), (studio, ["mix-renders"])] {
            let summaries = names.enumerated().map { index, name in
                JSONValue.object([
                    "projectId": .string(name.lowercased()), "name": .string(name),
                    "folder": .string("/work/\(name)"), "lastOpenedAt": .number(Double(100 - index)),
                    "closedAt": .null, "available": .bool(true),
                ])
            }
            defaults.set(try JSONValue.array(summaries).encoded(), forKey: "ruimte.ios.projects.\(machine.id)")
            defaults.set(machine.publicKey, forKey: "ruimte.ios.projects.\(machine.id).publicKey")
        }
        let connections = MachineConnections(monitorPaths: false)
        defer { connections.shutdown() }
        let runtime = AppRuntime(connections: connections)
        runtime.machines = [mac, studio]
        let projects = UnifiedProjects(defaults: defaults)
        projects.reconcile(machines: [mac, studio], connect: nil)
        let router = PhoneRouter()

        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.windowLevel = .alert + 1
        window.overrideUserInterfaceStyle = .dark
        window.rootViewController = UIHostingController(
            rootView: PhoneHome(
                runtime: runtime, projects: projects, now: NowModel(), router: router, showSettings: {},
                addMachine: {}))
        window.isHidden = false
        defer { window.isHidden = true }
        try await Task.sleep(for: .milliseconds(800))

        let shots: [(String, PhoneTab, String)] = [
            ("I1-inbox", .inbox, ""), ("P1-projects", .projects, ""), ("R-routines", .routines, ""),
            ("M1-machines", .machines, ""), ("Z1-search", .search, ""), ("Z2-search-relea", .search, "relea"),
        ]
        for (name, tab, query) in shots {
            router.tab = tab
            router.searchQuery = query
            try await Task.sleep(for: .milliseconds(1200))
            let fields = allViews(window).compactMap { $0 as? UISearchTextField }.filter {
                $0.window != nil && !$0.isHidden
            }
            print("design-snapshot \(name): search fields \(fields.map { $0.convert($0.bounds, to: window) })")
            try save(window, name: name)
        }
    }

    private func allViews(_ view: UIView) -> [UIView] { [view] + view.subviews.flatMap(allViews) }

    private func save(_ window: UIWindow, name: String) throws {
        let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in
            window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
        let folder = URL(fileURLWithPath: try #require(Self.folder), isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try #require(image.pngData()).write(to: folder.appendingPathComponent("\(name).png"))
    }

    private func machine(_ id: String, name: String) -> Machine {
        Machine(
            id: "design-\(id)-\(UUID().uuidString)", name: name, icon: nil, publicKey: DeviceKey().publicKey,
            brokerUrl: nil, lastSeenAt: Int64(Date.now.addingTimeInterval(-3_600).timeIntervalSince1970 * 1000))
    }
}
