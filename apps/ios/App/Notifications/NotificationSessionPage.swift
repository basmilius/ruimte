import RuimtePulsar
import RuimteTransport
import SwiftUI

struct NotificationSessionPage: View {
    let runtime: AppRuntime
    let destination: NotificationDestination
    @State private var lease: MachineNavigationLease?
    @State private var session: SharedMachineSession?
    @State private var target = "unknown"
    @State private var work = RemotePageState()
    /// Once up, a screen stays through a reconnect, which it rides out itself; taking it down lost the keyboard, the
    /// scroll position and the terminal with it.
    @State private var screenShown = false
    private var screenUp: Bool { session?.connected == true && ["chat", "terminal"].contains(target) }
    var body: some View {
        Group {
            if let session, session.connected || screenShown {
                if target == "chat" {
                    ChatScreen(
                        client: session.rpc, chatID: destination.nodeID, title: String(localized: "Chat"),
                        session: session)
                } else if target == "terminal" {
                    TerminalScreen(
                        client: session.rpc, sessionID: destination.nodeID, title: String(localized: "Terminal"))
                } else if let problem = work.problem {
                    ContentUnavailableView(
                        String(localized: "Session unavailable"), lucideIcon: "triangle-alert",
                        description: Text(problem))
                } else {
                    MobileLoadingRow(String(localized: "Finding session"))
                }
            } else if let problem = work.problem {
                ContentUnavailableView(
                    String(localized: "Machine unavailable"), lucideIcon: "triangle-alert",
                    description: Text(problem))
            } else if let session, !MachineLost.retrying(failedAttempts: session.failedAttempts) {
                ContentUnavailableView {
                    Label(String(localized: "Machine unavailable"), lucideIcon: "triangle-alert")
                } description: {
                    Text("Could not reconnect to your machine.")
                } actions: {
                    Button("Try again") { session.reconnect() }
                }
            } else {
                MobileLoadingRow(String(localized: "Connecting to your machine"))
            }
        }
        .modifier(MobilePageSurface())
        .onChange(of: screenUp, initial: true) { _, up in
            if up { screenShown = true }
        }
        .task {
            guard lease == nil else { return }
            guard let shared = runtime.session(machineID: destination.machineID) else {
                work.problem = String(
                    localized: "This machine is no longer in your account. Refresh your machines and try again.")
                return
            }
            session = shared
            lease = MachineNavigationLease(shared)
            // A view from the project widget that no open project holds can only still be a session, so it is looked up.
            target = destination.target == "view" ? "unknown" : destination.target
            await shared.markSeen(destination.nodeID)
        }
        .task(id: session?.generation) {
            guard let session, session.connected, target == "unknown" else { return }
            // Nothing here is on screen yet, so the page draws its own spinner and this read shows none.
            await work.read(loaded: true) { stillTheLatest in
                let chats = try await session.rpc.request(.chatList, payload: .object(["omitCommands": .bool(true)]))
                    .decoded(as: ChatListResult.self).chats
                try stillTheLatest()
                if chats.contains(where: { $0.chatId == destination.nodeID }) {
                    target = "chat"
                    return
                }
                let terminals = try await session.rpc.request(.sessionList).decoded(as: SessionListResult.self)
                    .sessions
                try stillTheLatest()
                guard terminals.contains(where: { $0.sessionId == destination.nodeID }) else {
                    // A node that is in neither list is why this read found nothing, so it reads as the failure.
                    throw TransportFailure.invalid(String(localized: "This session has ended or was removed."))
                }
                target = "terminal"
            }
        }
    }
}
