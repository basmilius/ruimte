import RuimtePulsar
import RuimteTransport
import SwiftUI
import Testing
import UIKit

@testable import Ruimte

/// Renders what has to fit a small width: the terminal's keys and its held command, the sheet with the whole command,
/// and the Inbox with every machine away. Runs only when `RUIMTE_DESIGN_SNAPSHOTS` names a folder.
@Suite(.serialized) @MainActor struct DesignNarrowSnapshots {
    private nonisolated static let folder = ProcessInfo.processInfo.environment["RUIMTE_DESIGN_SNAPSHOTS"]

    @Test(.enabled(if: folder != nil)) func narrow() async throws {
        let command = "docker compose --profile dev up --build --remove-orphans && bun run --cwd apps/server dev"
        let held = TerminalHeldCommand(command: command, enabled: true) {}
        try await shoot(
            NavigationStack {
                TerminalScreen(client: ScriptedMachine(), sessionID: "dev", title: "Dev server", held: held)
            }, name: "S1-terminal")
        try await shoot(TerminalHeldSheet(held: held) {}, name: "S2-held")

        let connections = MachineConnections(monitorPaths: false)
        defer { connections.shutdown() }
        let runtime = AppRuntime(connections: connections, deviceKey: DeviceKey())
        runtime.machines = ["MacBook Pro", "Mac mini"].map {
            Machine(id: $0, name: $0, icon: nil, publicKey: DeviceKey().publicKey, brokerUrl: nil, lastSeenAt: nil)
        }
        let now = NowModel()
        now.reconcile(runtime: runtime)
        defer { now.stop() }
        try await shoot(
            NavigationStack {
                InboxPage(
                    runtime: runtime, now: now, scheduled: ScheduledModel(), open: { _ in }, openProject: { _ in },
                    addMachine: {}
                )
                .navigationTitle("Inbox")
            }, name: "S3-inbox-offline")
        try await shoot(
            NavigationStack { MachinesPage(runtime: runtime, addMachine: {}, open: { _ in }) },
            name: "S4-machines-offline")
    }

    private func shoot(_ page: some View, name: String) async throws {
        let window = UIWindow.showing(
            UIHostingController(rootView: page.foregroundStyle(MobileStyle.text)),
            size: CGSize(width: 375, height: 812))
        window.overrideUserInterfaceStyle = .dark
        defer { window.close() }
        try await Task.sleep(for: .milliseconds(1200))
        let folder = URL(fileURLWithPath: try #require(Self.folder), isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try #require(window.snapshot().pngData()).write(to: folder.appendingPathComponent("\(name).png"))
    }
}
