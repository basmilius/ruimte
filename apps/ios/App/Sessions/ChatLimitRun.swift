import Foundation
import RuimtePulsar

/// One request a limit refused.
struct ChatLimitFailure: Equatable, Identifiable {
    /// What the thread knows of a sub-agent.
    struct Agent: Equatable {
        let name: String
        let startedAt: Double
        let failed: Bool
    }

    /// The first note that says so.
    let id: String
    let at: Double
    let text: String
    /// Every item of the thread this says it for, which draws no row of its own.
    var itemIDs: [String]
    /// The call of the sub-agent whose request it was.
    var toolUseID: String?
    /// The chat's own turn the limit stopped.
    var turn: ChatTurnItem?
    /// The sub-agent of the request, or the one whose end woke `turn`; nil while the thread does not hold it.
    var agent: Agent?

    /// Whether the sub-agent of the request still shows that it failed over it. One that was started again since says
    /// nothing about this request.
    var agentFailed: Bool { agent.map { $0.failed && $0.startedAt <= at } ?? false }
}

/// A run of requests a limit refused, gathered on one line of the thread. The rules are those of
/// `chat/logic/limit-run.ts` in `@adecore/agents-react`, which `AdecorePortTests` holds these to.
struct ChatLimitRun: Equatable {
    static let usage = "usage"
    static let overload = "overload"

    let id: String
    /// The word of the machine for the kind of limit; nil while no item names it.
    private(set) var limit: String?
    private(set) var failures: [ChatLimitFailure]
    /// What opens it, or all that has to close for it to close.
    private(set) var toggleIDs: [String]
    /// Whether the turn went on after its own refused request.
    private(set) var recovered = false

    static func rowID(_ firstNote: String) -> String { "limit-\(firstNote)" }

    init(limit: String?, failure: ChatLimitFailure, recovered: Bool) {
        id = Self.rowID(failure.id)
        self.limit = limit
        failures = [failure]
        toggleIDs = [id]
        self.recovered = recovered
    }

    /// Every error text once, in the order they came.
    var texts: [String] {
        failures.reduce(into: []) { texts, failure in
            if !texts.contains(failure.text) { texts.append(failure.text) }
        }
    }

    /// How many sub-agents failed, or nil when it cannot be told so. A refused request does not fail its agent: one
    /// that still runs or finished after it counts as a request, and so does one the thread does not hold.
    var agentsRefused: Int? {
        let others = failures.filter { $0.turn == nil }
        guard !others.isEmpty, others.allSatisfy(\.agentFailed) else { return nil }
        return Set(others.map(\.toolUseID)).count
    }

    /// Two runs as one. A spent plan also refuses requests in the words of a busy model, so it names the whole run.
    func joined(with next: ChatLimitRun) -> ChatLimitRun {
        var run = self
        run.limit = [limit, next.limit].contains(Self.usage) ? Self.usage : limit ?? next.limit
        run.failures += next.failures
        run.recovered = recovered && next.recovered
        return run
    }

    fileprivate func addingNotices(_ notices: [String]) -> ChatLimitRun {
        var run = self
        for index in run.failures.indices where run.failures[index].turn != nil {
            run.failures[index].itemIDs += notices
        }
        return run
    }

    fileprivate func naming(_ agents: [String: ChatLimitFailure.Agent], opened: [String]) -> ChatLimitRun {
        var run = self
        run.failures = failures.map { failure in
            var failure = failure
            failure.agent = (failure.toolUseID ?? failure.turn?.taskToolUseId).flatMap { agents[$0] }
            return failure
        }
        if !opened.isEmpty { run.toggleIDs = opened }
        return run
    }
}

/// The items of a turn that only say a limit refused a request.
struct ChatLimitRefusals {
    /// By the item that draws the line.
    private(set) var runs: [String: ChatLimitRun] = [:]
    /// The items that repeat another: the turn's own refusal comes as an answer, a note about the request and the error
    /// of the turn.
    private(set) var repeated: Set<String> = []

    // How a machine from before `ChatNoteItem.limit` wrote a refused request, by the kind of limit it surely was.
    private static let unmarked: [String: String?] = [
        "The request failed: rate limit": nil, "The request failed: overloaded": ChatLimitRun.overload,
    ]
    private static let requestFailed = "The request failed: "
    // What a machine writes in a turn that takes up one a limit stopped.
    private static let triedAgain = "Tried again after the model was overloaded"
    private static let retryNotices: Set<String> = ["Resumed after the usage limit reset", triedAgain]

    /// The kind of limit that refused a request, which an older machine did not always name.
    private struct Refusal {
        let limit: String?

        init?(_ note: ChatNoteItem) {
            if let marked = note.limit {
                limit = marked.kind.rawValue
            } else if let known = unmarked[note.text] {
                limit = known
            } else {
                return nil
            }
        }
    }

    init() {}

    init(turn: ChatTurnItem?, items: [ChatItem]) {
        guard items.contains(where: { $0.noteItem?.level == .error }) else { return }
        let ending = Self.ending(of: turn, items: items)
        // The first note of the two keeps its place and its id, so the row stays the same one once the turn ends.
        let last = ending.map { $0.request ?? $0.note }
        let repeats =
            ending.map { ending in
                items.filter { $0.id != last?.id && ($0.id == ending.note.id || Self.repeats($0, ending.note)) }
                    .map(\.id)
            } ?? []
        repeated = Set(repeats)
        // The error itself, when the limit its turn names is not what it is about.
        let otherEnd =
            ending == nil && turn?.state == .error
            ? items.last { Self.ownError($0).map { !$0.text.hasPrefix(Self.requestFailed) } ?? false }?.id : nil

        for case .note(let note) in items
        where note.level == .error && note.signIn == nil && !repeated.contains(note.id) && note.id != otherEnd {
            guard let refusal = Refusal(note) else { continue }
            let stopped = note.id == last?.id
            runs[note.id] = ChatLimitRun(
                limit: stopped ? turn?.limit?.kind.rawValue : refusal.limit,
                failure: ChatLimitFailure(
                    id: note.id, at: note.createdAt, text: stopped ? ending?.note.text ?? note.text : note.text,
                    itemIDs: [note.id] + (stopped ? repeats : []), toolUseID: note.parentToolUseId,
                    turn: stopped ? turn : nil),
                // Without a mark it can be the request of a sub-agent, and the end of the turn says nothing about that
                // one.
                recovered: turn?.state == .done && note.limit != nil && note.parentToolUseId == nil)
        }
    }

    private func contains(_ id: String) -> Bool { runs[id] != nil || repeated.contains(id) }

    /// Whether a turn did nothing before the limit stopped it, so the line about the limit is all there is to say of it.
    func areAll(of turn: ChatTurnItem, work: [ChatItem]) -> Bool {
        guard work.contains(where: { runs[$0.id]?.failures.contains { $0.turn?.id == turn.id } == true }) else {
            return false
        }
        return work.allSatisfy { item in
            if contains(item.id) { return true }
            guard let note = item.noteItem else { return false }
            return note.level == .info && note.said != true && note.message == nil
        }
    }

    /// Takes in the notices that a turn is a retry, for a turn whose header or line says so; `items` are its work.
    /// Answers the ids of the notices, which draw no row of their own then.
    mutating func takeRetryNotices(_ items: [ChatItem]) {
        let notices = items.compactMap { item -> String? in
            guard let note = item.noteItem, note.level == .info, Self.retryNotices.contains(note.text) else {
                return nil
            }
            return note.id
        }
        guard !notices.isEmpty else { return }
        repeated.formUnion(notices)
        runs = runs.mapValues { $0.addingNotices(notices) }
    }

    /// Whether the rows right above a turn already gathered why the agent went on: the refused request of the sub-agent
    /// that failed, or the overload the machine tries again after. Any other reason is on no line, so the turn keeps its
    /// header.
    @MainActor static func woke(
        _ turn: ChatTurnItem, items: [ChatItemState], above: [ChatTimelineEntry], thread: [ChatItemState]
    ) -> Bool {
        guard turn.limit != nil else { return false }
        let failures = above.reversed().prefix { $0.limit != nil }.reversed().flatMap { $0.limit?.failures ?? [] }
        guard !failures.isEmpty else { return false }
        if turn.taskFailed == true, let task = turn.taskToolUseId {
            // The line says that the agent failed only as long as its item does.
            let agent = agents(thread)[task]
            return failures.contains { failure in
                guard failure.toolUseID == task else { return false }
                var failure = failure
                failure.agent = agent
                return failure.agentFailed
            }
        }
        return failures.last { $0.turn != nil }?.turn?.limit?.kind == .overload
            && items.contains { $0.item.noteItem.map { $0.level == .info && $0.text == triedAgain } ?? false }
    }

    /// The runs of refused requests of a thread, each on one line, also where a run goes on over several turns. A run no
    /// item names the limit of stays the notes it came as.
    @MainActor static func gathered(
        _ rows: [ChatTimelineEntry], thread: [ChatItemState], expandedGroups: Set<String>
    ) -> [ChatTimelineEntry] {
        guard rows.contains(where: { $0.limit != nil }) else { return rows }
        let agents = agents(thread)
        return rows.reduce(into: [ChatTimelineEntry]()) { $0.appendJoining($1) }.flatMap { row in
            guard let run = row.limit else { return [row] }
            guard run.limit != nil else {
                return row.items.map { ChatTimelineEntry(id: $0.id, kind: .message, items: [$0]) }
            }
            // Two rows a person could open can become one, once an answer between them turns out to repeat the error.
            let opened = run.failures.map { ChatLimitRun.rowID($0.id) }.filter(expandedGroups.contains)
            var row = row
            row.limit = run.naming(agents, opened: opened)
            row.expanded = !opened.isEmpty
            return [row]
        }
    }

    /// The items and turns that draw no row of their own because a `limit` row says it, by id, each with the id of that
    /// row. A turn whose header the thread still draws is not in it.
    @MainActor static func rowIDs(_ rows: [ChatTimelineEntry]) -> [String: String] {
        let headed = Set(
            rows.compactMap { row in
                switch row.kind {
                case .turnStart, .turnFold: row.items.first?.id
                case .activity: row.turnID
                default: nil
                }
            })
        var found: [String: String] = [:]
        for row in rows {
            for failure in row.limit?.failures ?? [] {
                for id in failure.itemIDs { found[id] = row.id }
                if let turn = failure.turn, !headed.contains(turn.id) { found[turn.id] = row.id }
            }
        }
        return found
    }

    @MainActor private static func agents(_ thread: [ChatItemState]) -> [String: ChatLimitFailure.Agent] {
        thread.reduce(into: [:]) { agents, record in
            guard let agent = record.item.subagentItem else { return }
            // One somebody stopped did not fail, as the counter of a turn has it too.
            agents[agent.toolUseId] = ChatLimitFailure.Agent(
                name: agent.description, startedAt: agent.startedAt,
                failed: agent.status == .failed && agent.stopped != true)
        }
    }

    private static func ownError(_ item: ChatItem) -> ChatNoteItem? {
        guard let note = item.noteItem, note.level == .error, note.parentToolUseId == nil else { return nil }
        return note
    }

    private static func repeats(_ item: ChatItem, _ ending: ChatNoteItem) -> Bool {
        guard let reply = item.assistantItem, item.parentToolUseID == nil else { return false }
        return reply.text.trimmingCharacters(in: .whitespacesAndNewlines)
            == ending.text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// The note about the request that `ending`, the error of the turn, says again. A note without a mark can be the one
    /// of a sub-agent, so it counts only right after the answer in the words of that error, which a machine writes
    /// together.
    private static func request(of ending: ChatNoteItem, items: [ChatItem]) -> ChatNoteItem? {
        guard let end = items.firstIndex(where: { $0.id == ending.id }) else { return nil }
        let answer = items.lastIndex { repeats($0, ending) }
        let marked = items[..<end].lastIndex { ownError($0)?.limit != nil }
        guard let index = marked ?? answer.map({ $0 + 1 }), index < end, let request = ownError(items[index]),
            Refusal(request) != nil
        else { return nil }
        // A machine that marks a refusal leaves the mark off an error that is about something else.
        if request.limit != nil && ending.limit == nil { return nil }
        // After work of the chat the error can be about a later request than the one of the note.
        let wentOn = items[(index + 1)..<end].contains { item in
            if item.parentToolUseID != nil || item.subagentItem != nil || repeats(item, ending) { return false }
            return item.noteItem == nil || (marked != nil && ownError(item) != nil)
        }
        return wentOn ? nil : request
    }

    /// The error a limit ended the turn with, and the request it says again, or nil for a turn that ended on anything
    /// else.
    private static func ending(of turn: ChatTurnItem?, items: [ChatItem]) -> (
        note: ChatNoteItem, request: ChatNoteItem?
    )? {
        guard let turn, turn.state == .error, turn.limit != nil,
            let note = items.lazy.reversed().compactMap(ownError).first, note.signIn == nil
        else { return nil }
        if let request = request(of: note, items: items) { return (note, request) }
        // An older machine named a limit on every error of a turn while a window of the plan was spent.
        let before = items.lazy.reversed().compactMap(ownError)
            .first { $0.id != note.id && $0.text.hasPrefix(requestFailed) }
        guard Refusal(note) != nil, before.map({ Refusal($0) != nil }) ?? true else { return nil }
        return (note, nil)
    }
}

extension [ChatTimelineEntry] {
    /// Adds a row, or takes its refused requests into the line right above it.
    mutating func appendJoining(_ row: ChatTimelineEntry) {
        guard let run = row.limit, let above = last?.limit else {
            append(row)
            return
        }
        self[count - 1].limit = above.joined(with: run)
        self[count - 1].items += row.items
    }
}
