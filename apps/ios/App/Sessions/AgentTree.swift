import Foundation
import RuimtePulsar
import RuimteShared

/// `delegating` is an agent whose own turn is over while the agents or commands it started go on.
enum TreeAgentState: String {
    case running, delegating, waiting, paused, done, failed, cancelled

    init(_ word: SubagentStatusWord) {
        switch word {
        case .running: self = .running
        case .paused: self = .paused
        case .done: self = .done
        case .failed: self = .failed
        case .cancelled: self = .cancelled
        }
    }

    var settled: Bool { self == .done || self == .failed || self == .cancelled }

    var title: String {
        switch self {
        case .running: SubagentStatusWord.running.title
        case .delegating: String(localized: "Working in the background")
        case .waiting: String(localized: "Waiting for you")
        case .paused: SubagentStatusWord.paused.title
        case .done: SubagentStatusWord.done.title
        case .failed: SubagentStatusWord.failed.title
        case .cancelled: SubagentStatusWord.cancelled.title
        }
    }
}

/// Which agent a row means now. The one answer every row, page, list and Stop goes by.
enum RowAgent: Equatable {
    /// The row names the agent that has the task.
    case known(String)
    /// The row is a fork's copy and its task is not known here, so the agent it names may have handed the task on.
    case unknown
    /// The task went to another agent than the row names. Only the row of the chat that gave it follows the task.
    case handedOver(to: String, giver: String)

    /// Nil while nobody can tell.
    var id: String? {
        switch self {
        case .known(let id), .handedOver(let id, _): id
        case .unknown: nil
        }
    }
}

/// The row of the chat that started an agent: whole in the chat's own thread, and the short form its machine sends of
/// every other chat.
struct AgentCall {
    let id: String
    let toolUseID: String
    let title: String
    let status: ChatSubagentStatus
    let stopped: Bool
    let origin: String?
    /// The agent the row names, which may be out of date: `agent(task:forkedAt:)` says who it means.
    fileprivate let childID: String?
    let parentToolUseID: String?
    /// Whether the CLI itself can stop it.
    let native: Bool
    var item: ChatSubagentItem?

    init(_ item: ChatSubagentItem) {
        id = item.id
        toolUseID = item.toolUseId
        title = ChatSubagents.title(item)
        status = item.status
        stopped = item.stopped == true
        origin = item.origin?.rawValue
        childID = item.childId
        parentToolUseID = item.parentToolUseId
        native = item.native?.agentId?.isEmpty == false
        self.item = item
    }

    init(_ summary: ChatInfoSubagentsItem) {
        id = summary.id
        toolUseID = summary.toolUseId
        title = summary.title
        status = summary.status
        stopped = summary.stopped == true
        origin = summary.origin?.rawValue
        childID = summary.childId
        parentToolUseID = summary.parentToolUseId
        native = summary.native?.agentId.isEmpty == false
    }

    /// The row a chat has for an open task its short form leaves out: that names only so many, and the machine finds
    /// the row by this id all the same.
    init(open task: AgentTask) {
        id = "task-\(task.id)"
        toolUseID = id
        title = task.title
        status = .running
        stopped = false
        origin = "ruimte"
        childID = task.childId
        parentToolUseID = nil
        native = false
    }

    var taskID: String? { ChatSubagents.taskID(id: id, origin: origin) }

    /// Nil for an agent the CLI runs itself.
    func agent(task: AgentTask?, forkedAt: Double?) -> RowAgent? {
        guard let childID else { return nil }
        guard let task else { return copied(forkedAt: forkedAt) ? .unknown : .known(childID) }
        return task.childId == childID ? .known(childID) : .handedOver(to: task.childId, giver: task.parentId)
    }

    /// Whether the chat got this row when it was forked at `forkedAt`. The short form has no time, so in a fork each of
    /// its rows may be one.
    private func copied(forkedAt: Double?) -> Bool { forkedAt.map { (item?.startedAt ?? 0) <= $0 } ?? false }
    var word: SubagentStatusWord { status == .failed && stopped ? .cancelled : SubagentStatusWord(status) }
}

struct TreeAgent: Identifiable {
    /// The chat or terminal of its own, or the call of one the CLI runs itself.
    let id: String
    let title: String
    let state: TreeAgentState
    /// What it waits on a person for.
    var ask: NowRequest?
    /// What a failed one left behind.
    var failure: String?
    /// 0 when nothing says it.
    var startedAt: Double = 0
    var endedAt: Double?
    /// When the limit lifts that a paused one stopped on.
    var resumesAt: Double?
    /// The chat whose row it stands for.
    let openedBy: String
    /// The call its conversation is read by in the chat that started it.
    var toolUseID: String?
    /// The row stopping it goes by; nil when the chat that started it has none that follows it.
    var call: AgentCall?
    let agents: [TreeAgent]

    var every: [TreeAgent] { [self] + below }
    var below: [TreeAgent] { agents.flatMap(\.every) }

    /// Whether it waits on an answer. A wait nothing is known of reads as a permission.
    var asksQuestion: Bool {
        if case .questions? = ask?.kind { true } else { false }
    }

    /// The first agent below this one a person should see: one that waits on them, else one that failed under an agent
    /// that settled. While that agent is still at work, the failure is its own to deal with.
    var trouble: TreeAgent? {
        below.first { $0.state == .waiting } ?? (state.settled ? below.first { $0.state == .failed } : nil)
    }

    /// Whether a row may fold away with the finished ones: nothing in it failed and nothing in it still goes on.
    var finished: Bool { every.allSatisfy { $0.state.settled && $0.state != .failed } }

    /// The second line: what it waits for, or why it failed.
    var reason: String? {
        switch state {
        case .waiting: ask?.wants ?? TreeAgentState.waiting.title
        case .failed: Self.firstLine(failure) ?? TreeAgentState.failed.title
        default: nil
        }
    }

    private static func firstLine(_ text: String?) -> String? {
        text?.split(separator: "\n").lazy
            .map { $0.replacing(#/^[#>*\s-]+/#, with: "").trimmingCharacters(in: .whitespaces) }
            .first { !$0.isEmpty }
    }

    /// How long it runs, ran or waits, or when a paused one goes on; nil when nothing says it.
    func time(now: Date, locale: FormatLocale = .current) -> String? {
        let clock = now.timeIntervalSince1970 * 1000
        if state == .paused {
            return resumesAt.map { Format.moment(Date(timeIntervalSince1970: $0 / 1000), now: now, in: locale) }
        }
        if state == .waiting, let since = ask?.createdAt, since > 0 {
            return Self.elapsed(max(0, clock - since), locale: locale)
        }
        guard startedAt > 0, !(state.settled && endedAt == nil) else { return nil }
        return Self.elapsed(max(0, (endedAt ?? clock) - startedAt), locale: locale)
    }

    /// Whole minutes from the first one on, so a row does not count seconds for hours.
    private static func elapsed(_ milliseconds: Double, locale: FormatLocale) -> String {
        let minute = 60_000.0
        let unit = milliseconds < minute ? 1 : milliseconds < 60 * minute ? minute : 60 * minute
        return Format.elapsedShort(milliseconds: (milliseconds / unit).rounded(.down) * unit, in: locale)
    }
}

/// The agents of a chat, each with the ones it started under it, in the order they were started, so a row never moves.
/// The rules are those of `chat/agents/agent-tree.ts` in the desktop client.
@MainActor struct AgentTree {
    /// What this client knows of the agents below the chat.
    struct Sources {
        var tasks: [String: AgentTask] = [:]
        var statuses: [String: AgentStatus] = [:]
        var waits: [String: ChatWait] = [:]
        /// Chats between turns that still run something in the background.
        var working: Set<String> = []
        var subagents: [String: [ChatInfoSubagentsItem]] = [:]
        /// When each chat that is a fork was made.
        var forkedAt: [String: Double] = [:]

        func agent(of call: AgentCall, in chatID: String) -> RowAgent? {
            call.agent(task: call.taskID.flatMap { tasks[$0] }, forkedAt: forkedAt[chatID])
        }
    }

    struct Counts: Equatable {
        var total = 0
        var done = 0
        var active = 0
        var waiting = 0
    }

    let agents: [TreeAgent]

    /// `items` are the rows of the chat's own thread; below those, the tasks and what the machine says of each chat.
    init(chatID: String, items: [ChatSubagentItem], sources: Sources) {
        let rows = items.map(AgentCall.init)
        // The walk may meet a fork's copy of a row before the chat that gave the task, so it goes again until it knows
        // every agent a chat gave its task to.
        var given: Set<String> = []
        while true {
            var builder = Builder(sources: sources, chatID: chatID, given: given)
            let walked = builder.own(chatID, rows: rows)
            guard builder.given != given else {
                agents = walked
                return
            }
            given = builder.given
        }
    }

    var counts: Counts {
        let states = agents.flatMap(\.every).map(\.state)
        return Counts(
            total: states.count, done: states.count { $0 == .done }, active: states.count { !$0.settled },
            waiting: states.count { $0 == .waiting })
    }

    /// The one state the chip shows for all of them.
    var summary: TreeAgentState {
        let states = Set(agents.flatMap(\.every).map(\.state))
        return [.waiting, .running, .delegating, .paused, .failed, .cancelled].first(where: states.contains) ?? .done
    }

    /// What the chip says: how far they got while several are at work, otherwise how many there are.
    var label: String {
        let counts = counts
        guard counts.active > 0, counts.total > 1 else {
            return ChatBackground.subagents(counts.active > 0 ? counts.active : counts.total)
        }
        let text = String(localized: "\(counts.done) of \(counts.total) sub-agents done")
        return counts.waiting > 0 ? "\(text), \(String(localized: "\(counts.waiting) need you"))" : text
    }
}

@MainActor private struct Builder {
    let sources: AgentTree.Sources
    /// What the open tasks say of the agents that gave them.
    let delegated: DelegatedWork
    var seen: Set<String>
    /// The agents that stand under the chat that gave them their task, so a copied row does not take them.
    private(set) var given: Set<String>
    /// The chats the walk is in now, the root first.
    private var path: [String]

    init(sources: AgentTree.Sources, chatID: String, given: Set<String>) {
        self.sources = sources
        self.given = given
        seen = [chatID]
        path = [chatID]
        delegated = DelegatedWork(
            tasks: sources.tasks.values,
            busy: { sources.statuses[$0] == .running || sources.working.contains($0) },
            waits: { sources.statuses[$0] == .needsYou || sources.waits[$0] != nil },
            known: { sources.statuses[$0] != nil })
    }

    private func task(of call: AgentCall) -> AgentTask? { call.taskID.flatMap { sources.tasks[$0] } }

    /// An agent the walk is in stays where it is, or two that gave each other a task would both drop out.
    private mutating func give(_ ids: some Sequence<String>) { given.formUnion(ids.filter { !path.contains($0) }) }

    /// Whether a fork copied this row and the agent stands under the chat that gave its task.
    private func standsElsewhere(_ call: AgentCall, in chatID: String) -> Bool {
        task(of: call).map { $0.parentId != chatID && given.contains($0.childId) } ?? false
    }

    mutating func own(_ chatID: String, rows: [AgentCall]) -> [TreeAgent] {
        give(
            rows.compactMap { row in
                task(of: row).map { $0.parentId == chatID } ?? true ? sources.agent(of: row, in: chatID)?.id : nil
            })
        let rows = rows.filter { !standsElsewhere($0, in: chatID) }
        let calls = Set(rows.map(\.toolUseID))
        // An agent that was given more work has a row for each task, and stands once in the place of its first.
        let latest = Dictionary(rows.compactMap { row in sources.agent(of: row, in: chatID)?.id.map { ($0, row) } }) {
            $1
        }
        return own(chatID, rows: rows, calls: calls, latest: latest, under: [])
    }

    /// `above` are the calls it stands under. A CLI may use a call id again, so two rows can name each other.
    private mutating func own(
        _ chatID: String, rows: [AgentCall], calls: Set<String>, latest: [String: AgentCall], under above: [String]
    ) -> [TreeAgent] {
        let parent = above.last
        var agents: [TreeAgent] = []
        for row in rows
        where Self.parent(of: row, among: calls) == parent && !above.contains(row.toolUseID) {
            guard let childID = sources.agent(of: row, in: chatID)?.id else {
                let below = own(chatID, rows: rows, calls: calls, latest: latest, under: above + [row.toolUseID])
                agents.append(native(row, openedBy: chatID, agents: below))
                continue
            }
            guard seen.insert(childID).inserted else { continue }
            let call = latest[childID] ?? row
            let task = task(of: call)
            var agent = node(childID, call: call, task: task, openedBy: chatID)
            // A fork copies the rows of the tasks its original gave. Only the original's follow the task, so only
            // there a stop is sure to reach the agent.
            if let task, task.parentId != chatID { agent.call = nil }
            agents.append(agent)
        }
        return agents
    }

    /// `since` is when the chat got the work it is on, so what it started for an earlier task is left out.
    private mutating func under(_ chatID: String, since: Double) -> [TreeAgent] {
        let summaries = (sources.subagents[chatID] ?? []).map(AgentCall.init)
        let rows = Dictionary(summaries.compactMap { call in call.taskID.map { ($0, call) } }) { $1 }
        // The rows of the agents whose task this client does not know. A known task says itself which agent has it.
        let untold = summaries.compactMap { call -> (id: String, call: AgentCall)? in
            guard task(of: call) == nil else { return nil }
            return sources.agent(of: call, in: chatID)?.id.map { ($0, call) }
        }
        let newestUntold = Dictionary(untold.map { ($0.id, $0.call) }) { $1 }
        let given = sources.tasks.values
            .filter { $0.parentId == chatID && ($0.status == .open || $0.createdAt >= since || rows[$0.id] != nil) }
            .sorted { ($0.createdAt, $0.id) < ($1.createdAt, $1.id) }
        let newest = Dictionary(given.map { ($0.childId, $0) }) { $1 }
        give(given.map(\.childId) + untold.map(\.id))
        var agents: [TreeAgent] = []
        for childID in Self.unique(given.map(\.childId)) {
            guard let task = newest[childID] else { continue }
            // A settled agent that runs again got a task this client has yet to hear of.
            if task.status != .open && newestUntold[childID]?.status == .running { continue }
            guard seen.insert(childID).inserted else { continue }
            let call = rows[task.id] ?? (task.status == .open ? AgentCall(open: task) : nil)
            agents.append(node(childID, call: call, task: task, openedBy: chatID))
        }
        for childID in Self.unique(untold.map(\.id)) where seen.insert(childID).inserted {
            agents.append(node(childID, call: newestUntold[childID], task: nil, openedBy: chatID))
        }
        // A machine dates a task and never a sub-agent of the CLI's own, so between the two there is no order to keep.
        // A row a fork copied stands with them: its task was given by another chat, or is not known at all.
        let rest = summaries.filter { call in
            switch sources.agent(of: call, in: chatID) {
            case nil: return call.taskID == nil
            case .unknown: return true
            case .known, .handedOver:
                return task(of: call).map { $0.parentId != chatID } ?? false
            }
        }
        return agents + own(chatID, rows: rest)
    }

    private mutating func node(_ id: String, call: AgentCall?, task: AgentTask?, openedBy: String) -> TreeAgent {
        let word = Self.word(call: call, task: task)
        let waits =
            (task.map { $0.status == .open } ?? (word == .running))
            && (sources.statuses[id] == .needsYou || sources.waits[id] != nil)
        let state: TreeAgentState =
            if waits {
                .waiting
            } else if word == .running && delegated.held.contains(id) {
                .paused
            } else if word == .running && delegates(id) {
                .delegating
            } else {
                TreeAgentState(word)
            }
        let title = task?.title ?? ""
        path.append(id)
        let agents = under(id, since: task?.createdAt ?? 0)
        path.removeLast()
        return TreeAgent(
            id: id, title: title.isEmpty ? call?.title ?? "" : title, state: state,
            ask: waits
                ? sources.waits[id]?.requests.compactMap(NowRequest.init).min { $0.createdAt < $1.createdAt } : nil,
            failure: state == .failed ? task?.result?.text ?? call?.item?.result : nil,
            startedAt: task?.createdAt ?? call?.item?.startedAt ?? 0,
            endedAt: task?.settledAt ?? call?.item?.finishedAt,
            resumesAt: state == .paused ? task?.paused?.until.map { Double($0) } : nil, openedBy: openedBy,
            toolUseID: call?.toolUseID ?? task.map { "task-\($0.id)" }, call: call,
            agents: agents)
    }

    private func native(_ call: AgentCall, openedBy: String, agents: [TreeAgent]) -> TreeAgent {
        TreeAgent(
            id: call.toolUseID, title: call.title, state: TreeAgentState(call.word),
            failure: call.status == .failed ? call.item?.result ?? call.item?.summary : nil,
            startedAt: call.item?.startedAt ?? 0, endedAt: call.item?.finishedAt, openedBy: openedBy,
            toolUseID: call.toolUseID.isEmpty ? nil : call.toolUseID, call: call, agents: agents)
    }

    /// Between two turns of its own, with agents it started or something in the background still going on.
    private func delegates(_ id: String) -> Bool {
        sources.statuses[id] == .idle
            && (sources.working.contains(id) || delegated.working.contains(id))
    }

    private static func word(call: AgentCall?, task: AgentTask?) -> SubagentStatusWord {
        guard let task else { return call?.word ?? .done }
        return switch task.status {
        case .open: task.paused == nil ? .running : .paused
        case .done: .done
        case .failed: .failed
        case .cancelled, .unknown: .cancelled
        }
    }

    private static func parent(of call: AgentCall, among calls: Set<String>) -> String? {
        call.parentToolUseID.flatMap { calls.contains($0) ? $0 : nil }
    }

    private static func unique(_ ids: [String]) -> [String] {
        var seen = Set<String>()
        return ids.filter { seen.insert($0).inserted }
    }
}

extension AgentTree.Sources {
    @MainActor init(tasks: TaskStore?, attention: AttentionStore?) {
        self.init(
            tasks: tasks?.heard ?? [:], statuses: attention?.statuses ?? [:], waits: attention?.waits ?? [:],
            working: attention.map { $0.delegating.union($0.activity.filter { !$0.value.background.isEmpty }.keys) }
                ?? [],
            subagents: attention?.subagents ?? [:], forkedAt: attention?.forkedAt ?? [:])
    }
}
