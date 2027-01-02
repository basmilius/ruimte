import Foundation
import Observation
import RuimtePulsar
import RuimteShared
import RuimteTransport

/// One conversation below a chat: the call that opened it and what that call called it.
struct SubagentCrumb: Hashable, Identifiable {
    let toolUseID: String
    let description: String
    /// The chat that made the call, for one below another agent; nil for the chat the page belongs to.
    var chatID: String?
    /// The row it was opened from, for a chat that does not hold that row in the messages it loaded.
    var row: ChatSubagentItem?
    /// Two chats can hold a call of the same id.
    var id: String { "\(chatID ?? "")/\(toolUseID)" }

    init(_ agent: ChatSubagentItem) {
        self.init(toolUseID: agent.toolUseId, description: ChatSubagents.title(agent), row: agent)
    }

    init(toolUseID: String, description: String, chatID: String? = nil, row: ChatSubagentItem? = nil) {
        self.toolUseID = toolUseID
        self.description = description
        self.chatID = chatID
        self.row = row
    }

    /// The row moves on while the agent works, and it stays the same conversation.
    static func == (lhs: Self, rhs: Self) -> Bool { lhs.id == rhs.id && lhs.description == rhs.description }

    func hash(into hasher: inout Hasher) { hasher.combine(id) }
}

/// The state a sub-agent's entry shows in front of its title: the words of the wire, plus the cancelled and the paused
/// that only a task's own record still tells apart from a failure and a run.
enum SubagentStatusWord: String {
    case running, paused, done, failed, cancelled

    /// Every word the wire has, so a status added to `ChatSubagentStatusSchema` stops compiling here.
    init(_ status: ChatSubagentStatus) {
        switch status {
        case .running: self = .running
        case .done: self = .done
        case .failed: self = .failed
        }
    }

    var title: String {
        switch self {
        case .running: String(localized: "Running")
        case .paused: String(localized: "Paused")
        case .done: String(localized: "Done")
        case .failed: String(localized: "Failed")
        case .cancelled: String(localized: "Canceled")
        }
    }

    var icon: String {
        switch self {
        case .running: "loader-circle"
        case .paused: "circle-pause"
        case .done: "circle-check"
        case .failed: "circle-x"
        case .cancelled: "circle-slash"
        }
    }

    var look: AgentWorkLook {
        switch self {
        case .running: .running
        case .done: .done
        case .failed: .failed
        case .paused, .cancelled: .stopped
        }
    }
}

/// What a task's row says its agent is doing: the task's own state, or that the agent waits on a person while the
/// task runs.
enum TaskRowState: String, Equatable {
    case running, waiting, paused, done, failed, cancelled

    var settled: Bool { self == .done || self == .failed || self == .cancelled }

    var look: AgentWorkLook {
        switch self {
        case .running, .waiting: .running
        case .done: .done
        case .failed: .failed
        case .paused, .cancelled: .stopped
        }
    }
}

/// What the Stop of an agent at work does: a task stops the node working on it, `native` has the CLI stop its own
/// sub-agent, and one the CLI cannot stop is only marked stopped, so it may keep working until the chat's process ends.
enum SubagentStop: Equatable {
    /// The task of the agent with this id, so a row that moved to another one no longer offers the same stop.
    case task(String)
    case native, mark

    var title: String {
        switch self {
        case .task: String(localized: "Stop task")
        case .native: String(localized: "Stop")
        case .mark: String(localized: "Mark as stopped")
        }
    }
}

enum ChatSubagents {
    // An entry shows two lines at most, so a report of many kilobytes is never flattened whole.
    private static let previewCharacters = 400

    static func title(_ agent: ChatSubagentItem) -> String {
        [agent.description, agent.summary ?? "", agent.subagentType ?? ""].first { !$0.isEmpty }
            ?? String(localized: "Sub-agent")
    }

    static func canOpen(_ agent: ChatSubagentItem) -> Bool {
        !agent.toolUseId.isEmpty
    }

    /// The sub-agents the composer's chip speaks for, as `activeSubagents` in `@adecore/agent-contracts` picks them:
    /// every running one, the ones since the person last wrote, and the rest of a turn that still has one running.
    static func activity(_ items: [ChatItem]) -> [ChatSubagentItem] {
        let lastMessage = items.lastIndex { $0.userItem != nil } ?? -1
        let lastMessageAt = lastMessage < 0 ? nil : items[lastMessage].createdAt
        let rows = items.enumerated().compactMap { index, item in item.subagentItem.map { (index, $0) } }
        let turns = Set(rows.compactMap { $0.1.status == .running ? $0.1.turnId : nil })
        return rows.filter { index, agent in
            if agent.status == .running || index > lastMessage { return true }
            if let lastMessageAt, let finishedAt = agent.finishedAt, finishedAt > lastMessageAt { return true }
            return agent.turnId.map(turns.contains) ?? false
        }.map(\.1)
    }

    /// The task a row stands for, whose id the daemon wrote into the row's own, as `taskIdOfRow` reads it.
    static func taskID(_ agent: ChatSubagentItem) -> String? {
        taskID(id: agent.id, origin: agent.origin?.rawValue)
    }

    static func taskID(id: String, origin: String?) -> String? {
        guard origin == "ruimte", id.hasPrefix("task-") else { return nil }
        let task = String(id.dropFirst(5))
        return task.isEmpty ? nil : task
    }

    /// A row as its task stands now: who works on it and how it ended. The row a fork copied never learns either, and
    /// the row of the chat that gave the task may lag. It names no agent while nobody can tell who has the task.
    @MainActor static func current(_ agent: ChatSubagentItem, in tasks: TaskStore?, forkedAt: Double?)
        -> ChatSubagentItem
    {
        current(agent, task: taskID(agent).flatMap { tasks?.task($0) }, forkedAt: forkedAt)
    }

    static func current(_ agent: ChatSubagentItem, task: AgentTask?, forkedAt: Double?) -> ChatSubagentItem {
        let childID = AgentCall(agent).agent(task: task, forkedAt: forkedAt)?.id
        guard task != nil || childID != agent.childId else { return agent }
        let status: ChatSubagentStatus =
            switch task?.status {
            case .open: .running
            case .done: .done
            case .failed, .cancelled: .failed
            case .unknown, nil: agent.status
            }
        return ChatSubagentItem(
            id: agent.id, createdAt: agent.createdAt, turnId: agent.turnId, kind: agent.kind,
            toolUseId: agent.toolUseId, description: agent.description, subagentType: agent.subagentType,
            model: agent.model, prompt: agent.prompt, background: agent.background, status: status,
            stopped: agent.stopped, startedAt: agent.startedAt, finishedAt: task.map(\.settledAt) ?? agent.finishedAt,
            summary: agent.summary,
            result: task?.result?.text ?? agent.result, usage: agent.usage, lastTool: agent.lastTool,
            outputFile: agent.outputFile, itemsTruncated: agent.itemsTruncated, native: agent.native,
            origin: agent.origin, childId: childID,
            parentToolUseId: agent.parentToolUseId)
    }

    @MainActor static func childWaiting(_ agent: ChatSubagentItem, attention: AttentionStore?) -> Bool {
        guard let id = agent.childId, let attention else { return false }
        return attention.needsYou(id) || attention.waits[id] != nil
    }

    /// A stopped agent and a cancelled task are a failed row on the wire, and a paused one a running row. The row says that
    /// its agent was stopped; the other two only the task itself still says.
    static func statusWord(_ agent: ChatSubagentItem, task: AgentTask?) -> SubagentStatusWord {
        if agent.status == .failed, agent.stopped == true || task?.status == .cancelled { return .cancelled }
        if agent.status == .running, task?.status == .open, task?.paused != nil { return .paused }
        return SubagentStatusWord(agent.status)
    }

    static func taskRowState(_ agent: ChatSubagentItem, task: AgentTask?, childWaiting: Bool) -> TaskRowState {
        switch statusWord(agent, task: task) {
        case .running: return childWaiting ? .waiting : .running
        case .paused: return .paused
        case .done: return .done
        case .failed: return .failed
        case .cancelled: return .cancelled
        }
    }

    static func pausedWords(_ task: AgentTask?, now: Date, locale: FormatLocale = .current) -> String {
        guard let until = task?.paused?.until else {
            return String(localized: "paused", comment: "A task of an agent, lowercase")
        }
        let time = Format.moment(Date(timeIntervalSince1970: until / 1000), now: now, in: locale)
        return String(localized: "paused until \(time)", comment: "%@ is a time, or a day and a time")
    }

    static func failedWords(_ duration: String?) -> String {
        duration.map { String(localized: "failed after \($0)", comment: "%@ is how long an agent worked") }
            ?? String(localized: "failed", comment: "On the line of a call, lowercase")
    }

    /// What a closed line says behind the name: the tool the agent is at, or the first line of what it found.
    static func aside(_ agent: ChatSubagentItem) -> String {
        let text = agent.status == .running ? agent.lastTool ?? agent.summary : agent.result ?? agent.summary
        let line =
            ChatThought.stripMarkdown(String((text ?? "").prefix(previewCharacters)))
            .split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }.first { !$0.isEmpty } ?? ""
        return line == title(agent) ? "" : line
    }

    /// When a task was given and settled. Its own record says so first; the row copies those, but may lag behind it.
    static func taskSpan(_ agent: ChatSubagentItem, task: AgentTask?) -> (startedAt: Double, finishedAt: Double?) {
        (task?.createdAt ?? agent.startedAt, task?.settledAt ?? agent.finishedAt)
    }

    /// How long a settled task took; nil while it runs and for one that knows no start or end.
    static func taskDuration(_ agent: ChatSubagentItem, task: AgentTask?, state: TaskRowState) -> String? {
        let span = taskSpan(agent, task: task)
        guard state.settled, span.startedAt > 0, let finishedAt = span.finishedAt, finishedAt >= span.startedAt
        else { return nil }
        return Format.elapsedShort(milliseconds: finishedAt - span.startedAt)
    }

    /// What a settled sub-agent's line says on its right: how long it took, and that it failed.
    static func outcome(_ agent: ChatSubagentItem) -> String {
        let duration = agent.finishedAt.map { Format.elapsedShort(milliseconds: $0 - agent.startedAt) }
        switch statusWord(agent, task: nil) {
        case .failed: return failedWords(duration)
        case .cancelled: return duration ?? String(localized: "canceled", comment: "A task of an agent, lowercase")
        default: return duration ?? String(localized: "done", comment: "How an agent ended, lowercase")
        }
    }

    /// The report a `SubagentHandback` call carries in `input.message`, or nil for any other item.
    static func handbackReport(_ item: ChatItem) -> String? {
        guard let tool = item.toolItem, tool.name == "SubagentHandback",
            let message = tool.input["message"]?.stringValue,
            !message.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        else { return nil }
        return message
    }

    /// While the chat's turn runs that turn may still wait on a subagent of the CLI's own, so stopping the turn is the
    /// only offer then. A fork copies the rows of the tasks its original gave, and a stop from there would end the agent
    /// of the original, so there is none for a task of another chat nor for a copied row whose task is not known. There
    /// is none either for a task that was handed over, since an older machine stops the agent on the row.
    static func stop(
        _ call: AgentCall, task: AgentTask?, in chatID: String, forkedAt: Double?, turnRunning: Bool
    ) -> SubagentStop? {
        guard call.status == .running else { return nil }
        if call.origin == "ruimte" {
            guard case .known(let childID) = call.agent(task: task, forkedAt: forkedAt),
                task.map({ $0.parentId == chatID && $0.status == .open }) ?? true
            else { return nil }
            return .task(childID)
        }
        if call.native { return .native }
        return turnRunning ? nil : .mark
    }

    /// The time on the right of an entry: how long it has run so far, or when it ended, with the date once that was
    /// not today.
    static func entryTime(_ agent: ChatSubagentItem, task: AgentTask?, now: Date, locale: FormatLocale = .current)
        -> String?
    {
        let (startedAt, finishedAt) = taskSpan(agent, task: task)
        if agent.status == .running {
            return startedAt > 0 ? Format.elapsedShort(milliseconds: now.timeIntervalSince1970 * 1000 - startedAt) : nil
        }
        guard let finishedAt, finishedAt > 0 else { return nil }
        return Format.moment(Date(timeIntervalSince1970: finishedAt / 1000), now: now, in: locale)
    }

    /// What the bar over a sub-agent's conversation says of it beside its state and its time.
    static func facts(_ agent: ChatSubagentItem, locale: FormatLocale = .current) -> [String] {
        var facts: [String] = []
        if let model = agent.model, !model.isEmpty { facts.append(ModelName.fromSlug(model)) }
        if let type = agent.subagentType, !type.isEmpty { facts.append(type) }
        if agent.background {
            facts.append(String(localized: "background", comment: "A sub-agent that runs in the background, lowercase"))
        }
        if let tokens = agent.usage?.totalTokens, tokens > 0 {
            let count = Format.tokens(Double(tokens), in: locale)
            facts.append(String(localized: "\(count) tokens", comment: "%@ is a compact number, like 12K"))
        }
        if let calls = agent.usage?.toolUses, calls > 0 {
            facts.append(String(localized: "\(Int(calls)) tool calls"))
        }
        return facts
    }

    static func stopsTaskWarning(_ agents: Int?) -> String {
        let warning = String(
            localized:
                "Stops the agent and its task, without telling the chat that gave it. The node stays on the canvas."
        )
        return agents == 0 ? warning : "\(warning) \(endsAgentsWarning(agents))"
    }

    static func stopsSubagentsWarning(_ agents: Int?) -> String {
        let warning = String(localized: "Stops the turn and marks the chat's own sub-agents as stopped.")
        return "\(warning) \(endsAgentsWarning(agents))"
    }

    static func endsAgentsWarning(_ agents: Int?) -> String {
        guard let agents else {
            return String(
                localized: "Also stops the agents it started. Their nodes and work stay on the canvas.")
        }
        return String(
            localized:
                "Also ends the \(agents) agents it opened. Their nodes and work so far stay on the canvas.")
    }

    /// The live agents these nodes opened, counted once; nil when the machine did not answer for one of them.
    @MainActor static func agentsEnded(with nodeIDs: [String], client: any MachineRequesting) async -> Int? {
        var ended = Set<String>()
        for nodeID in nodeIDs {
            guard
                let result = try? await client.request(.agentChildren, payload: .object(["nodeId": .string(nodeID)]))
            else { return nil }
            ended.formUnion(result.list("nodeIds").compactMap(\.stringValue))
        }
        return ended.subtracting(nodeIDs).count
    }

    /// The newest page laid over what is held. A page that shares nothing with it means more happened than one page
    /// holds, so what is held is dropped for it rather than shown with a hole.
    static func mergeNewest(current: [ChatItem], cursor: String?, page: [ChatItem], pageCursor: String?)
        -> (items: [ChatItem], cursor: String?, replaced: Bool)
    {
        let known = Dictionary(current.enumerated().map { ($0.element.id, $0.offset) }, uniquingKeysWith: { $1 })
        if !current.isEmpty, !page.contains(where: { known[$0.id] != nil }) {
            return (page, pageCursor, true)
        }
        var items = current
        for item in page {
            if let index = known[item.id] { items[index] = item } else { items.append(item) }
        }
        return (items, current.isEmpty ? pageCursor : cursor, current.isEmpty)
    }
}

/// Holds on a sub-agent's conversation per machine connection. The machine keeps one hold per connection, so the
/// last page on this device that lets go is the only one that tells it.
@MainActor
enum SubagentWatches {
    private static var counts: [String: Int] = [:]

    static func key(_ client: any MachineRequesting, chatID: String, toolUseID: String) -> String {
        "\(ObjectIdentifier(client).hashValue)\n\(chatID)\n\(toolUseID)"
    }

    static func acquire(_ key: String) { counts[key, default: 0] += 1 }

    /// Whether this was the last hold on the conversation.
    static func release(_ key: String) -> Bool {
        let next = (counts[key] ?? 1) - 1
        counts[key] = next > 0 ? next : nil
        return next <= 0
    }
}

/// Keeps a paged subagent conversation current across updates and reconnects.
@MainActor @Observable
final class SubagentConversation {
    enum Status { case loading, ready, failed }
    enum Change {
        case replaced([ChatItem])
        case updated([ChatItem])
        case prepended([ChatItem])
    }

    static let pageSize = 60

    private(set) var status = Status.loading
    private(set) var items: [ChatItem] = []
    private(set) var cursor: String?
    private(set) var live = false
    private(set) var loadingEarlier = false
    private(set) var error: String?
    /// Why the page before did not load, until it does or the newest page is read again.
    private(set) var earlierFailure: String?
    /// The requests of a delegated chat that still wait, answered in that chat, which `delegatedChat` names.
    private(set) var pending: [ChatItem] = []
    private(set) var delegatedChat: (chatID: String, provider: String)?
    /// Draws the interactive blocks of a delegated chat, the only ones the machine compiled.
    private(set) var uiModels: ChatUiModels?
    /// Where the agent works, which may be a worktree of its own.
    private(set) var cwd: String?
    @ObservationIgnored var onChange: (Change) -> Void = { _ in }
    @ObservationIgnored private let client: any MachineRequesting
    @ObservationIgnored private let chatID: String
    @ObservationIgnored private let toolUseID: String
    @ObservationIgnored private let machineID: String
    @ObservationIgnored private let limit: Int
    // Only the event and the link: the watch is a flag of the read itself, counted by `SubagentWatches`, and the
    // reads wait in their own queue.
    @ObservationIgnored private lazy var feed = LiveResource(
        client: client,
        events: [
            .apply(.chatSubagentChanged, as: ChatSubagentChangedEvent.self) { [weak self] event in
                guard let self, event.chatId == chatID, event.toolUseId == toolUseID else { return }
                refresh()
            }
        ],
        connection: { [weak self] connected in
            guard let self else { return }
            watched = false
            guard connected else { return }
            enqueue { await self.readNewest() }
        })
    @ObservationIgnored private var queue: Task<Void, Never>?
    @ObservationIgnored private var refreshWaiting = false
    @ObservationIgnored private var earlierWaiting = false
    /// A page that failed is not asked for again on its own; a scroll would ask on every frame.
    @ObservationIgnored private var failedCursor: String?
    @ObservationIgnored private var holding = false
    /// Whether the machine follows the conversation for this link; a read that failed set nothing up.
    @ObservationIgnored private var watched = false

    init(
        client: any MachineRequesting, chatID: String, toolUseID: String, machineID: String = "local",
        limit: Int = SubagentConversation.pageSize
    ) {
        self.client = client
        self.chatID = chatID
        self.toolUseID = toolUseID
        self.machineID = machineID
        self.limit = limit
    }

    private var watchKey: String { SubagentWatches.key(client, chatID: chatID, toolUseID: toolUseID) }

    func start() {
        guard !feed.isStarted else { return }
        holding = true
        SubagentWatches.acquire(watchKey)
        feed.start()
    }

    func stop() {
        feed.stop()
        queue?.cancel()
        // A cancelled read never runs, so it does not clear its own flag.
        refreshWaiting = false
        earlierWaiting = false
        guard holding else { return }
        holding = false
        guard SubagentWatches.release(watchKey) else { return }
        let payload = JSONValue.object([
            "chatId": .string(chatID), "toolUseId": .string(toolUseID), "limit": .number(1), "watch": .bool(false),
        ])
        Task { [client] in _ = try? await client.request(.chatSubagent, payload: payload) }
    }

    /// The newest page again; calls that arrive while one waits become that one.
    func refresh() {
        guard !refreshWaiting else { return }
        refreshWaiting = true
        enqueue {
            self.refreshWaiting = false
            await self.readNewest()
        }
    }

    /// Reads a conversation that did not load again, and says so meanwhile.
    func retry() {
        if status == .failed { status = .loading }
        refresh()
    }

    func retryEarlier() {
        failedCursor = nil
        earlierFailure = nil
        loadEarlier()
    }

    /// The page before; calls that arrive while one waits or runs become that one, since a scroll asks on every frame.
    func loadEarlier() {
        guard cursor != nil, cursor != failedCursor, !earlierWaiting else { return }
        earlierWaiting = true
        enqueue {
            defer { self.earlierWaiting = false }
            guard let cursor = self.cursor else { return }
            self.loadingEarlier = true
            defer { self.loadingEarlier = false }
            do {
                let page = try await self.ask(cursor: cursor, limit: Self.pageSize, watch: nil)
                guard !Task.isCancelled else { return }
                guard page.context?.chatId == self.delegatedChat?.chatID else { return await self.readNewest() }
                let older = page.items
                self.items = older + self.items
                self.readPending(page)
                self.cursor = page.history.cursor
                self.live = page.live
                self.onChange(.prepended(older))
            } catch let error as MachineClientError where error.code == .historyExpired {
                // The record was written again under this page; what it holds now is the only truth.
                self.items = []
                self.cursor = nil
                await self.readNewest()
            } catch is CancellationError {
            } catch {
                self.failedCursor = cursor
                self.earlierFailure = error.localizedDescription
            }
        }
    }

    private func readNewest() async {
        do {
            let page = try await ask(cursor: nil, limit: limit, watch: watched ? nil : true)
            guard !Task.isCancelled, holding else { return }
            watched = true
            let incoming = page.items
            let previous = Dictionary(items.map { ($0.id, $0) }, uniquingKeysWith: { $1 })
            // A task that went to another agent goes on in that agent's chat, which may start as a copy of this one.
            let handedOn = page.context?.chatId != delegatedChat?.chatID
            let merged = ChatSubagents.mergeNewest(
                current: handedOn ? [] : items, cursor: cursor, page: incoming, pageCursor: page.history.cursor)
            items = merged.items
            cursor = merged.cursor
            readPending(page)
            live = page.live
            status = .ready
            error = nil
            failedCursor = nil
            earlierFailure = nil
            if merged.replaced {
                onChange(.replaced(items))
            } else {
                onChange(.updated(incoming.filter { previous[$0.id] != $0 }))
            }
        } catch is CancellationError {
        } catch {
            if status == .ready, error as? MachineClientError == .disconnected { return }
            status = .failed
            self.error = error.localizedDescription
        }
    }

    private func ask(cursor: String?, limit: Int, watch: Bool?) async throws -> ChatSubagentPage {
        var payload: [String: JSONValue] = [
            "chatId": .string(chatID), "toolUseId": .string(toolUseID), "limit": .number(Double(limit)),
        ]
        if let cursor { payload["cursor"] = .string(cursor) }
        if let watch { payload["watch"] = .bool(watch) }
        return try await client.request(.chatSubagent, payload: .object(payload))
            .decoded(as: ChatSubagentPage.self)
    }

    /// Only a delegated chat answers its own requests; a request still waiting stays answerable after it left the
    /// newest page, which is why the machine names them apart.
    private func readPending(_ page: ChatSubagentPage) {
        let chatID = page.context?.chatId
        if let context = page.context, !context.cwd.isEmpty, context.cwd != cwd { cwd = context.cwd }
        let next = chatID.map { (chatID: $0, provider: page.context?.provider ?? "") }
        // Before the chat, whose timeline takes them as it is made.
        if chatID != uiModels?.chatID {
            uiModels = chatID.map { ChatUiModels(scopeID: machineID, chatID: $0, client: client, rereads: false) }
        }
        if next?.chatID != delegatedChat?.chatID || next?.provider != delegatedChat?.provider { delegatedChat = next }
        // `isPending` holds only what this app can answer; a request it cannot read is answered on the machine.
        let listed = page.pending?.arrayValue.map {
            $0.compactMap { try? $0.decoded(as: ChatItem.self) }.filter(\.isPending)
        }
        let waiting = chatID == nil ? [] : listed ?? items.filter(\.isPending)
        if waiting != pending { pending = waiting }
    }

    private func enqueue(_ work: @escaping @MainActor () async -> Void) {
        let previous = queue
        queue = Task { @MainActor in
            await previous?.value
            guard !Task.isCancelled else { return }
            await work()
        }
    }
}
