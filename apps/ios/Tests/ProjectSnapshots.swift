import Foundation
import RuimtePulsar
import RuimteTransport
import SwiftUI
import Testing
import UIKit

@testable import Ruimte

/// Renders the projects of the iPad's sidebar (two machines, one offline) from fixtures to PNG files for review, in light
/// and dark. Runs only when `RUIMTE_PROJECT_SNAPSHOTS` names a folder (`TEST_RUNNER_RUIMTE_PROJECT_SNAPSHOTS` through
/// `xcodebuild`), since it waits on layout.
@Suite(.serialized) @MainActor struct ProjectSnapshots {
    private nonisolated static let folder = ProcessInfo.processInfo.environment["RUIMTE_PROJECT_SNAPSHOTS"]

    @Test(.enabled(if: folder != nil)) func projects() async throws {
        let connections = MachineConnections(monitorPaths: false)
        defer { connections.disconnectAll() }
        let runtime = AppRuntime(connections: connections)
        let offlineSince = (Calendar.current.date(bySettingHour: 6, minute: 12, second: 0, of: .now) ?? .now)
        let mac = machine("mac", name: "MacBook Pro")
        let studio = machine("studio", name: "Studio", lastSeen: offlineSince)
        runtime.machines = [mac, studio]
        let groups = ProjectOverview.groups(
            open: [
                row(mac, "score", name: "score-engine", color: "#7c3aed"), row(mac, "ruimte", name: "ruimte"),
                row(mac, "site", name: "site", color: "#16a34a"),
                row(studio, "mix", name: "mix-renders", connected: false),
            ],
            chats: [row(mac, "chats", name: "Chats", scratch: true)],
            reach: { $0.id == studio.id ? .offline : .connected(relayed: false) },
            activity: { id in
                switch id.projectID {
                case "score": ProjectActivity(views: 6, chats: 4, needsYou: 2, working: 1)
                case "ruimte": ProjectActivity(views: 3, chats: 1, working: 1)
                case "chats": ProjectActivity(views: 6, chats: 6)
                default: ProjectActivity(views: 2)
                }
            },
            git: { id in
                switch id.projectID {
                case "score": ProjectGitLine(branch: "s12-cache", changed: 3, added: 126, deleted: 4)
                case "ruimte": ProjectGitLine(branch: "main", changed: 0)
                case "site": ProjectGitLine(branch: "redesign-hero", changed: 2, added: 8, deleted: 2)
                default: nil
                }
            })
        let page = MobileSidebarPage { ProjectGroupsList(runtime: runtime, groups: groups) }
        try await saveInBothStyles(
            page.navigationTitle("Projects").navigationBarTitleDisplayMode(.large).stackedPage(), to: Self.folder,
            name: "projects")
    }

    private func machine(_ id: String, name: String, lastSeen: Date? = nil) -> Machine {
        Machine(
            id: "snapshot-\(id)-\(UUID().uuidString)", name: name, icon: nil, publicKey: DeviceKey().publicKey,
            brokerUrl: nil, lastSeenAt: lastSeen.map { Int64($0.timeIntervalSince1970 * 1000) })
    }

    private func row(
        _ machine: Machine, _ id: String, name: String, color: String? = nil, scratch: Bool = false,
        connected: Bool = true
    ) -> UnifiedProjectRow {
        UnifiedProjectRow(
            machine: machine,
            summary: ProjectRowWire.summary(id, name: name, scratch: scratch, color: color ?? "").projectSummary,
            connected: connected)
    }
}
