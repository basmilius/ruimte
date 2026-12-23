import Foundation
import RuimtePulsar
import RuimteTransport
import RuimteWatchLink

/// The Inbox as the relay keeps it for the watch: live while the app is on screen, and read on demand when the watch
/// wakes the app.
@MainActor final class WatchInbox {
    /// Leaves room in the background time of a command for the machine's answers.
    static let connectTimeout: Duration = .seconds(12)
    static let readTimeout: Duration = .seconds(18)

    let model = NowModel()
    private unowned let runtime: AppRuntime
    private var holds = 0
    /// The link each machine was last read on, and when.
    private var reads: [String: (generation: Int, at: Date)] = [:]
    private var reading: Set<String> = []
    /// Per machine, whether it runs Voice for a watch, as it last said.
    private var voices: [String: Bool] = [:]

    init(runtime: AppRuntime) { self.runtime = runtime }

    func hold() {
        holds += 1
        reconcile()
    }

    func release() {
        holds = max(0, holds - 1)
        guard holds == 0 else { return }
        model.stop()
        for id in reads.keys { reads[id]?.generation = -1 }
    }

    func reconcile() {
        if holds > 0 { model.reconcile(runtime: runtime) }
    }

    /// Whether what the model holds of a machine was read on the link that is up now.
    private func isCurrent(_ machineID: String) -> Bool {
        guard let session = model.feeds[machineID]?.session, session.connected else { return false }
        return reads[machineID]?.generation == session.generation
    }

    /// Reads the machines whose link is new, for a change in the connections while the app is on screen.
    func readNewLinks() async {
        await read(model.feeds.filter { $0.value.session.connected && !isCurrent($0.key) }.map(\.key))
    }

    /// `progress` runs after each machine that answered, since one out of reach takes the whole `connectTimeout`.
    func read(_ machineIDs: [String], progress: @escaping @MainActor () -> Void = {}) async {
        await withTaskGroup(of: Void.self) { group in
            for id in machineIDs { group.addTask { await self.read(id, progress: progress) } }
        }
    }

    private func read(_ machineID: String, progress: @MainActor () -> Void) async {
        await read(machineID)
        if !Task.isCancelled, isCurrent(machineID) { progress() }
    }

    private func read(_ machineID: String) async {
        guard let feed = model.feeds[machineID], reading.insert(machineID).inserted else { return }
        defer { reading.remove(machineID) }
        let session = feed.session
        do {
            try await session.waitForConnection(timeout: Self.connectTimeout)
            let generation = session.generation
            await feed.refresh()
            guard feed.loaded else { return }
            let shells = try await session.rpc.request(.sessionList, payload: .object([:]))
                .decoded(as: SessionListResult.self)
            let chats = try await session.rpc.request(.chatList, payload: .object([:])).decoded(as: ChatListResult.self)
            // The attention store reads these by itself and never says when, so its answers are awaited here.
            for shell in shells.sessions {
                session.attention.read(shell.sessionId) {
                    $0.agent = shell.agent.present
                    $0.shellExited = shell.exited
                }
            }
            for chat in chats.chats { session.attention.receive(chat: chat.chatId, info: chat) }
            voices[machineID] = await WatchVoiceRelay.offers(session.rpc)
            reads[machineID] = (generation, .now)
        } catch {}
    }

    /// A machine in `unread` was not asked or did not answer yet, so it is online if the watch last had it so.
    func snapshot(last: WatchSnapshot?, unread: Set<String> = []) -> WatchSnapshot {
        let current = Set(runtime.machines.map(\.id).filter(isCurrent))
        let machines = runtime.machines.map { machine in
            WatchMachine(
                id: machine.id, name: machine.name,
                online: current.contains(machine.id)
                    || unread.contains(machine.id) && last?.machine(machine.id)?.online ?? true,
                readAt: current.contains(machine.id)
                    ? .now : reads[machine.id]?.at ?? last?.machine(machine.id)?.readAt,
                voice: voices[machine.id] ?? last?.machine(machine.id)?.voice)
        }
        return WatchState.snapshot(board: model.board, machines: machines, read: current, last: last, at: .now)
    }

    func forget() {
        reads.removeAll()
        voices.removeAll()
    }
}
