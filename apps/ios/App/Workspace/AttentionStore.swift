import Foundation
import OSLog
import Observation
import RuimtePulsar
import RuimteTransport
import SwiftUI

/// What one session's status is made of. The word follows `sessionStatus` in `packages/contracts`, so a machine that
/// restarted reads the same on the desktop. Only a live agent's word this app does not know differs: idle here, no
/// status there.
struct SessionReading: Equatable {
    /// The agent record the CLI's hooks wrote, which outlives the CLI itself.
    var agent: SessionAgent?
    var shellExited = false
    /// Whether this client holds an attachment. Only a terminal page attaches, never this store, so it stays false
    /// here; counting the attachments of other clients would call a shell someone opened on the desktop running.
    var attached = false

    var status: AgentStatus? {
        let recorded = AgentStatus.of(agent?.status ?? "")
        if agent?.live == true {
            return recorded
        }
        // The daemon marks the record when the CLI went down with the shell, and it outlives the shell.
        if recorded == .exited {
            return .exited
        }
        if shellExited {
            return .error
        }
        return attached ? .running : nil
    }
}

extension AgentStatus {
    /// The status of an agent record, or idle: a record without one, and a word a newer machine knows and this app
    /// does not, both mean nothing is waiting here.
    static func of(_ status: String) -> AgentStatus { AgentStatus(rawValue: status) ?? .idle }
}

struct ChatAgentIdentity: Hashable {
    let provider: String
    let model: String
    /// Nil for the CLI's own account.
    var account: String?
}

/// Where a chat works and how far it got, for an agent that stands in no view and so has no node to say it.
struct ChatRun: Hashable {
    let provider: String
    let cwd: String
    /// Whether its CLI runs, in a turn or between two.
    let running: Bool
    let turns: Int
}

/// The requests a chat waits on, with the CLI it runs, which decides whether a denial can carry a message.
struct ChatWait: Equatable {
    let provider: String
    let requests: [ChatInfoRequestsItem]
}

struct ChatActivity: Hashable {
    struct Background: Hashable {
        let description: String
        /// Epoch milliseconds.
        let startedAt: Double
        /// A command rather than a monitor.
        var shell = false
        /// When a scheduled wakeup fires, in epoch milliseconds; nil for a command or a monitor.
        var wakesAt: Double?

        /// What a person reads for it; a wakeup in their words rather than the CLI's.
        var name: String { wakesAt == nil ? description : String(localized: "Scheduled wakeup") }
    }

    var queued = 0
    var background: [Background] = []

    var isEmpty: Bool { queued == 0 && background.isEmpty }
}

extension ChatActivity {
    init(info: ChatInfo) {
        self.init(
            // One sent into the running turn is on its way to the agent, not waiting for its turn.
            queued: (info.queue ?? []).count { $0.steering != true },
            background: (info.background ?? []).map {
                Background(
                    description: $0.description, startedAt: $0.startedAt, shell: $0.kind == .shell,
                    wakesAt: ChatBackground.wakesAt($0.id))
            })
    }
}

@MainActor @Observable
final class AttentionStore {
    private static let log = Logger(subsystem: "app.ruimte.mobile", category: "attention")

    private(set) var statuses: [String: AgentStatus] = [:]
    private(set) var unseen = Set<String>()
    private(set) var waits: [String: ChatWait] = [:]
    /// Chats between turns whose CLI still runs sub-agents or a workflow in the background (`ChatInfo.delegating`).
    private(set) var delegating = Set<String>()
    private(set) var agents: [String: ChatAgentIdentity] = [:]
    private(set) var runs: [String: ChatRun] = [:]
    /// The agents each chat started, in the short form its info has of them.
    private(set) var subagents: [String: [ChatInfoSubagentsItem]] = [:]
    /// When each chat that is a fork was made, in epoch milliseconds.
    private(set) var forkedAt: [String: Double] = [:]
    /// What each chat is called by its CLI, for one no project names.
    private(set) var titles: [String: String] = [:]
    private(set) var activity: [String: ChatActivity] = [:]
    private(set) var heldTasks: [String: HeldTasks] = [:]
    /// Chats whose last turn failed or stopped on a limit.
    private(set) var stops: [String: NodeStop] = [:]
    /// When this client saw a session stop, or when the machine raised its mark, in epoch milliseconds.
    private var stoppedAt: [String: Double] = [:]
    /// When the machine says a session's last turn ended, in epoch milliseconds.
    private var endedAt: [String: Double] = [:]
    /// When a person last read a session, on any device, in epoch milliseconds.
    private(set) var readAt: [String: Double] = [:]
    /// The machine keeps every turn that ended, so nothing is marked from statuses seen here.
    private var marksTurns = false
    private var pushEntries: [String: PushAttentionEntry] = [:]
    private var readings: [String: SessionReading] = [:]
    /// When the machine began keeping entries a client may mark nodes from; nil for a machine that never says, whose
    /// entries only ever concerned notifications and would otherwise all turn into marks after an update.
    private var marksFrom: Double?
    private var pendingReads = Set<String>()
    var onRead: ((String, Double) async -> Void)?
    /// Told the nodes the machine holds unread each time a fresh link asked for them.
    var onUnread: ((Set<String>) async -> Void)?
    private var focused: [String: Int] = [:]
    private let client: any MachineRequesting
    @ObservationIgnored private lazy var live = LiveResource(
        client: client,
        events: [
            .apply(.pushAttention, as: PushAttentionEntry.self) { [weak self] in self?.receivePush($0) },
            .apply(.sessionStatus, as: SessionStatusEvent.self) { [weak self] event in
                self?.read(event.sessionId) { $0.agent = event.agent }
            },
            .apply(.sessionExit, as: SessionExitEvent.self) { [weak self] event in
                self?.read(event.sessionId) { $0.shellExited = true }
            },
            .apply(.chatStatus, as: ChatStatusEvent.self) { [weak self] event in
                self?.receive(chat: event.chatId, info: event.info)
            },
            .apply(.chatEvent, as: ChatEventEnvelope.self) { [weak self] envelope in
                guard case .info(let event) = envelope.event else { return }
                self?.receive(chat: envelope.chatId, info: event.info)
            },
        ],
        connection: { [weak self] connected in
            guard connected else { return }
            self?.pushEntries.removeAll()
            self?.marksFrom = nil
        }, read: { [weak self] in await self?.refresh() })

    init(client: any MachineRequesting) { self.client = client }
    isolated deinit { stop() }

    func start() { live.start() }

    func stop() { live.stop() }

    func focus(_ id: String) {
        focused[id, default: 0] += 1
        unseen.remove(id)
        markSeen(id)
    }
    func blur(_ id: String) { focused[id] = max(0, focused[id, default: 0] - 1) }
    func needsYou(_ id: String) -> Bool { statuses[id] == .needsYou }

    /// What came in for an open page behind another app was not read until now.
    func returned() {
        for (id, pages) in focused where pages > 0 { markSeen(id) }
    }

    /// When a session last stopped running, in epoch milliseconds. The machine's end of a turn outranks what was seen
    /// here, except while the session waits: that stop is later than the last turn.
    var finishedAt: [String: Double] {
        stoppedAt.merging(endedAt.filter { statuses[$0.key] != .needsYou }) { _, ended in ended }
    }

    /// The record of the agent that runs or ran in a terminal; nil for a plain shell.
    func agent(inTerminal id: String) -> SessionAgent? { readings[id]?.agent }

    /// The sessions the machine lists whose shell has not ended.
    var runningShells: Set<String> { Set(readings.filter { !$0.value.shellExited }.keys) }
    /// Every shell the machine listed, the ended ones too, whose screen it still holds.
    var knownShells: Set<String> { Set(readings.keys) }

    /// Folds one field of a session's reading in and writes the word that reading now derives. A session the client
    /// knows nothing about reads as idle, which is the mark the desktop draws for no status at all: none.
    func read(_ id: String, _ change: (inout SessionReading) -> Void) {
        guard !id.isEmpty else { return }
        var reading = readings[id] ?? SessionReading()
        change(&reading)
        readings[id] = reading
        update(id, status: reading.status ?? .idle)
    }

    func update(_ id: String, status: AgentStatus) {
        guard !id.isEmpty else { return }
        let previous = statuses[id]
        // An `@Observable` write tells every reader even when the value is equal, and every status event lands here.
        guard previous != status else { return }
        statuses[id] = status
        if previous == .running, status != .running {
            if !marksTurns || status == .needsYou { stoppedAt[id] = Date.now.timeIntervalSince1970 * 1000 }
            if !marksTurns, focused[id, default: 0] == 0 { unseen.insert(id) }
        }
    }

    /// A chat's info, from `chat.list`, `chat.status` or the chat's own events, which all carry what it waits on.
    func receive(chat id: String, info: ChatInfo) {
        guard !id.isEmpty else { return }
        update(id, status: AgentStatus.of(info.status))
        let requests = info.requests ?? []
        let wait = requests.isEmpty ? nil : ChatWait(provider: info.provider, requests: requests)
        if waits[id] != wait { waits[id] = wait }
        let delegates = info.status == AgentStatus.idle.rawValue && info.delegating == true
        if delegates != delegating.contains(id) {
            if delegates { delegating.insert(id) } else { delegating.remove(id) }
        }
        let stop = NodeStop(info)
        if stops[id] != stop { stops[id] = stop }
        let going = ChatActivity(info: info)
        let kept = going.isEmpty ? nil : going
        if activity[id] != kept { activity[id] = kept }
        let held = HeldTasks(info)
        if heldTasks[id] != held { heldTasks[id] = held }
        let run = ChatRun(
            provider: info.provider, cwd: info.cwd, running: info.running, turns: Int(info.usage.turns))
        if runs[id] != run { runs[id] = run }
        let started = info.subagents.flatMap { $0.isEmpty ? nil : $0 }
        if subagents[id] != started { subagents[id] = started }
        if forkedAt[id] != info.forkOf?.at { forkedAt[id] = info.forkOf?.at }
        if titles[id] != info.suggestedTitle { titles[id] = info.suggestedTitle }
        let provider = info.provider
        if !provider.isEmpty {
            let model = info.model ?? ""
            let identity = ChatAgentIdentity(
                provider: provider, model: model.isEmpty ? info.selection.model : model, account: info.account)
            if agents[id] != identity { agents[id] = identity }
        }
    }

    func markSeen(_ id: String) {
        guard UIApplication.shared.applicationState == .active,
            let entry = pushEntries[id], entry.issuedAt > entry.readThrough
        else { return }
        let issuedAt = Double(entry.issuedAt)
        let key = "\(id):\(issuedAt)"
        guard pendingReads.insert(key).inserted else { return }
        Task { [weak self] in
            guard let self else { return }
            defer { pendingReads.remove(key) }
            do {
                _ = try await client.request(
                    .pushRead, payload: .object(["nodeId": .string(id), "issuedAt": .number(issuedAt)]))
                receivePush(
                    PushAttentionEntry(nodeId: id, issuedAt: Int64(issuedAt), readThrough: Int64(issuedAt)))
            } catch { report("Could not mark a session as read", error) }
        }
    }

    private func receivePush(_ entry: PushAttentionEntry) {
        let id = entry.nodeId
        guard !id.isEmpty else { return }
        let previous = pushEntries[id]
        let issued = max(entry.issuedAt, previous?.issuedAt ?? 0)
        let read = max(entry.readThrough, previous?.readThrough ?? 0)
        let ended = [entry.finishedAt, previous?.finishedAt].compactMap { $0 }.max()
        let looked = [entry.readAt, previous?.readAt].compactMap { $0 }.max()
        pushEntries[id] = PushAttentionEntry(
            nodeId: id, issuedAt: issued, readThrough: read, finishedAt: ended, readAt: looked)
        if let ended { endedAt[id] = Double(ended) }
        if let looked, readAt[id] != Double(looked) { readAt[id] = Double(looked) }
        if read > 0 {
            if read >= issued { unseen.remove(id) }
            if read > (previous?.readThrough ?? 0) {
                Task { await onRead?(id, Double(read)) }
            }
        }
        // A turn that ended, a task that failed or a wake the machine gave up on while nobody was connected.
        if let marksFrom, Double(issued) >= marksFrom {
            stoppedAt[id] = max(stoppedAt[id] ?? 0, Double(issued))
            if read < issued, focused[id, default: 0] == 0 { unseen.insert(id) }
        }
        if focused[id, default: 0] > 0 { markSeen(id) }
    }

    private var unreadPushIDs: Set<String> {
        guard let marksFrom else { return [] }
        return Set(
            pushEntries.values.filter { Double($0.issuedAt) >= marksFrom && $0.readThrough < $0.issuedAt }
                .map(\.nodeId))
    }

    /// Asks for all three at once and takes each answer in as it arrives, so an event behind it is never overwritten by
    /// an older list. Tasks of this actor start in order, and the machine answers the first two in that order.
    private func refresh() async {
        let known = Set(statuses.keys)
        let attention = Task { await readAttention() }
        let sessions = Task { await readSessions() }
        let chats = Task { await readChats() }
        await withTaskCancellationHandler {
            let answered = await attention.value
            // Both are waited for before either is looked at, or a failed list would leave the other writing after a stop.
            let shells = await sessions.value
            let talks = await chats.value
            if let shells, let talks, !Task.isCancelled {
                // One that started while the lists were on their way may be in neither, and only its event told of it.
                prune(to: shells.union(talks).union(Set(statuses.keys).subtracting(known)))
            }
            // Last, since it asks iOS for its notifications, which may take long to answer and holds up nothing here.
            // A read that was called off holds what the machine said on an earlier link.
            guard answered, !Task.isCancelled else { return }
            // Gathered only now, or a push that came in during the lists would count as read and lose its notification.
            await onUnread?(Set(pushEntries.values.filter { $0.readThrough < $0.issuedAt }.map(\.nodeId)))
        } onCancel: {
            attention.cancel()
            sessions.cancel()
            chats.cancel()
        }
    }

    private func readAttention() async -> Bool {
        do {
            let snapshot = try await client.request(.pushAttention, payload: .object([:]))
                .decoded(as: PushAttentionResult.self)
            guard !Task.isCancelled else { return false }
            marksFrom = snapshot.marksFrom.map(Double.init)
            marksTurns = snapshot.turns == true
            for entry in snapshot.entries { receivePush(entry) }
            return true
        } catch {
            report("Could not read what is unread", error)
            return false
        }
    }

    /// The ids of the sessions the machine has, or nil when it could not be read.
    private func readSessions() async -> Set<String>? {
        do {
            let sessions = try await client.request(.sessionList, payload: .object([:]))
                .decoded(as: SessionListResult.self)
            guard !Task.isCancelled else { return nil }
            for session in sessions.sessions {
                read(session.sessionId) {
                    $0.agent = session.agent.present
                    $0.shellExited = session.exited
                }
            }
            return Set(sessions.sessions.map(\.sessionId))
        } catch {
            report("Could not read the state of the sessions", error)
            return nil
        }
    }

    /// The ids of the chats the machine has, or nil when it could not be read.
    private func readChats() async -> Set<String>? {
        do {
            let chats = try await client.request(.chatList, payload: .object(["omitCommands": .bool(true)])).decoded(
                as: ChatListResult.self)
            guard !Task.isCancelled else { return nil }
            for chat in chats.chats {
                receive(chat: chat.chatId, info: chat)
            }
            return Set(chats.chats.map(\.chatId))
        } catch {
            report("Could not read the state of the chats", error)
            return nil
        }
    }

    /// Lets go of every node the machine no longer has. Written back only when an entry went, since every write tells
    /// every reader.
    private func prune(to ids: Set<String>) {
        if let kept = Self.pruned(statuses, to: ids) { statuses = kept }
        if let kept = Self.pruned(waits, to: ids) { waits = kept }
        if !delegating.isSubset(of: ids) { delegating.formIntersection(ids) }
        if let kept = Self.pruned(agents, to: ids) { agents = kept }
        if let kept = Self.pruned(runs, to: ids) { runs = kept }
        if let kept = Self.pruned(subagents, to: ids) { subagents = kept }
        if let kept = Self.pruned(titles, to: ids) { titles = kept }
        if let kept = Self.pruned(activity, to: ids) { activity = kept }
        if let kept = Self.pruned(heldTasks, to: ids) { heldTasks = kept }
        if let kept = Self.pruned(stops, to: ids) { stops = kept }
        let timed = ids.union(pushEntries.keys)
        if let kept = Self.pruned(stoppedAt, to: timed) { stoppedAt = kept }
        if let kept = Self.pruned(endedAt, to: timed) { endedAt = kept }
        if let kept = Self.pruned(readAt, to: timed) { readAt = kept }
        if let kept = Self.pruned(readings, to: ids) { readings = kept }
        let marked = ids.union(unreadPushIDs)
        if !unseen.isSubset(of: marked) { unseen.formIntersection(marked) }
    }

    /// A read that was called off or lost its link says nothing here, since the next link reads again.
    private func report(_ failure: String, _ error: any Error) {
        guard !Task.isCancelled, error as? MachineClientError != .disconnected else { return }
        Self.log.error("\(failure, privacy: .public): \(error.localizedDescription, privacy: .public)")
    }

    /// The entries under `ids`, or nil when that is every entry.
    private static func pruned<Value>(_ entries: [String: Value], to ids: Set<String>) -> [String: Value]? {
        let kept = entries.filter { ids.contains($0.key) }
        return kept.count == entries.count ? nil : kept
    }
}
