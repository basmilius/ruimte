import RuimtePulsar
import RuimteTransport
import SwiftUI
import Testing
import UIKit

@testable import Ruimte

/// Renders what has to fit a small width: the terminal's keys and its held command, the sheet with the whole command,
/// and Home with every machine away. Runs only when `RUIMTE_DESIGN_SNAPSHOTS` names a folder.
@Suite(.serialized) @MainActor struct DesignNarrowSnapshots {
    @Test(.enabled(if: designSnapshotFolder != nil)) func narrow() async throws {
        let command = "docker compose --profile dev up --build --remove-orphans && bun run --cwd apps/server dev"
        let held = TerminalHeldCommand(command: command, enabled: true) {}
        try await shoot(
            NavigationStack {
                TerminalScreen(client: ScriptedMachine(), sessionID: "dev", title: "Dev server", held: held)
            }, name: "S1-terminal")
        try await shoot(TerminalHeldSheet(held: held) {}, name: "S2-held")

        let connections = MachineConnections(monitorPaths: false)
        defer { connections.disconnectAll() }
        let runtime = AppRuntime(connections: connections, deviceKey: DeviceKey())
        runtime.machines = ["MacBook Pro", "Mac mini"].map {
            Machine(id: $0, name: $0, icon: nil, publicKey: DeviceKey().publicKey, brokerUrl: nil, lastSeenAt: nil)
        }
        let now = NowModel()
        now.reconcile(runtime: runtime)
        defer { now.stop() }
        try await shoot(
            NavigationStack {
                HomePage(
                    runtime: runtime, projects: UnifiedProjects(), now: now, scheduled: ScheduledModel(),
                    home: HomeModel(),
                    doors: HomeDoors(
                        open: { _ in }, openRoutine: { _ in }, openProject: { _ in }, openConversation: { _ in },
                        addMachine: {}))
            }, name: "S3-home-offline")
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
        try window.saveDesign(name)
    }
}
