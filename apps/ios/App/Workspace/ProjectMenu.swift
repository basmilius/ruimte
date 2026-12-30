import RuimtePulsar
import SwiftUI

/// What a long press on a project offers, wherever the project is listed.
struct ProjectMenu: View {
    let row: UnifiedProjectRow
    /// Opens the project, with a sheet or page of it on top where one was asked for.
    let open: (ProjectSheet?) -> Void
    let close: () -> Void

    var body: some View {
        if row.recent {
            Button(String(localized: "Open project"), lucideIcon: "folder-open") { open(nil) }
        } else {
            OpenInNewWindowButton(place: ScenePlace(machineID: row.id.machineID, projectID: row.id.projectID))
            if row.summary.isChats {
                Button(String(localized: "New chat"), lucideIcon: "message-square-plus") { open(.newChat) }
            } else {
                Button(String(localized: "New view"), lucideIcon: "plus") { open(.newView) }
                Divider()
                Button(String(localized: "Files"), lucideIcon: "folder") { open(.files) }
                Button(String(localized: "Git"), lucideIcon: "git-branch") { open(.git) }
                Button(String(localized: "Launches"), lucideIcon: "rocket") { open(.launches) }
                Divider()
                Button(String(localized: "Project settings"), lucideIcon: "settings-2") { open(.settings) }
                Button(String(localized: "Close project…"), lucideIcon: "x", role: .destructive, action: close)
            }
        }
    }
}

/// Asks before a project closes, closes it on its machine and says when that failed.
struct ProjectClosing: ViewModifier {
    let runtime: AppRuntime
    let projects: UnifiedProjects
    @Binding var closing: UnifiedProjectRow?
    @State private var problem: String?

    func body(content: Content) -> some View {
        content
            .alert(
                String(localized: "Close this project?"), isPresented: $closing.isPresent(), presenting: closing
            ) { row in
                Button(String(localized: "Close project"), role: .destructive) { close(row) }
                Button(String(localized: "Cancel"), role: .cancel) {}
            } message: { _ in
                Text("Its terminals and chats stop on the machine, unless another window has it open.")
            }
            .alert("Could not close the project", isPresented: $problem.isPresent()) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(verbatim: problem ?? "")
            }
    }

    private func close(_ row: UnifiedProjectRow) {
        Task {
            do {
                _ = try await runtime.session(for: row.machine).rpc.request(
                    .projectClose, payload: .object(["projectId": .string(row.id.projectID)]))
                await projects.refresh()
            } catch {
                problem = error.localizedDescription
            }
        }
    }
}

/// The symbol of the machine a project is on, at the end of its row in a list over several machines.
struct ProjectMachineMark: View {
    let machine: Machine
    let session: SharedMachineSession

    var body: some View {
        LucideIcon(name: session.icons.icon?.value ?? machine.icon?.value ?? "server", size: 14)
            .foregroundStyle(MobileStyle.faint)
            .accessibilityElement()
            .accessibilityLabel(Text(verbatim: session.endpoint.label ?? machine.name))
    }
}
