import Foundation
import RuimtePulsar
import RuimteTransport

/// What a fork becomes: a chat node on a canvas, or a chat view of its own.
enum ChatForkShape: String, CaseIterable, Identifiable {
    case node, view
    var id: Self { self }
    var label: String { self == .node ? String(localized: "A node beside it") : String(localized: "A new view") }
}

/// Where a fork goes on after, as the sheet words it.
struct ChatForkPoint: Equatable {
    let turnID: String
    let number: Int
    let total: Int
    let last: Bool
    /// False while older history is not loaded, so the numbers would count only part of the conversation.
    let counted: Bool
    let prompt: String?

    /// Which turn, as the From row of the fork sheet names it.
    var turn: String {
        last
            ? String(localized: "Latest turn")
            : counted ? String(localized: "Turn \(number) of \(total)") : String(localized: "This turn")
    }

    var label: String {
        let place =
            last
            ? String(localized: "After the last turn")
            : counted ? String(localized: "After turn \(number) of \(total)") : String(localized: "After this turn")
        guard let prompt else { return place }
        let short = prompt.count > 60 ? String(prompt.prefix(57)) + "..." : prompt
        return String(
            localized: "\(place): \"\(short)\"", comment: "Where a fork goes on, then the prompt of that turn")
    }
}

/// A message the person sent, or a turn the machine opened with the results of tasks: the places the message
/// index jumps to.
struct ChatMessageMark: Identifiable, Equatable {
    enum Kind: Equatable { case person, wake }
    let id: String
    let kind: Kind
    let text: String
    let createdAt: Double
    let turnID: String?
}

/// The fork rules of the desktop client. Its refusals read the same English as `fork.refusal.*`, `fork.point.*` and
/// `fork.branch.*` in `apps/client/src/i18n/locales/en/chat.json`, kept in step with them by hand.
enum ChatForking {
    static let titleMax = 120

    /// Whether a machine's CLI keeps a conversation that a fork goes on with: the `fork` capability its `provider.list`
    /// entry reports. Only a machine can say what its CLIs do, so a new CLI needs no update of this app. A machine from
    /// before 0.31 sends no `fork`, and there Claude and Codex forked.
    static func canFork(_ provider: ProviderInfo) -> Bool {
        provider.capabilities.fork ?? ["claude", "codex"].contains(provider.kind)
    }

    /// Why a chat cannot be forked after this turn right now, or nil when it can. `cliCanFork` is what the machines'
    /// lists say of the chat's CLI.
    static func refusal(info: ChatInfo?, turn: ChatItem?, cliCanFork: Bool) -> String? {
        guard let info, let turn = turn?.turnItem else {
            return String(localized: "This turn is not in the conversation")
        }
        guard cliCanFork else {
            return String(localized: "This agent cannot fork its conversation")
        }
        guard info.agentSessionId != nil else {
            return String(localized: "Nothing to fork yet. Send a message first.")
        }
        if turn.state == .running || info.activeTurnId != nil {
            return String(localized: "Wait for the turn to end")
        }
        return nil
    }

    static func summaryRefusal(info: ChatInfo?, originalPresent: Bool) -> String? {
        if !originalPresent { return String(localized: "Original no longer in this project") }
        if info?.activeTurnId != nil { return String(localized: "Wait for the turn to end") }
        return nil
    }

    static func turns(_ items: [ChatItem]) -> [ChatTurnItem] { items.compactMap(\.turnItem) }

    static func point(items: [ChatItem], turnID: String, counted: Bool) -> ChatForkPoint? {
        let all = turns(items)
        guard let index = all.firstIndex(where: { $0.id == turnID }) else { return nil }
        let asked = items.lazy.compactMap(\.userItem).first { $0.turnId == turnID }
        let text = asked?.text ?? all[index].label ?? ""
        let prompt = text.split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }.first { !$0.isEmpty }
        return ChatForkPoint(
            turnID: turnID, number: index + 1, total: all.count, last: index == all.count - 1, counted: counted,
            prompt: prompt)
    }

    /// The shapes the sheet offers, the default first: a view forks into a view, a node into a node or a view.
    static func shapes(origin: ChatForkShape?) -> [ChatForkShape] {
        switch origin {
        case .node: [.node, .view]
        case .view: [.view]
        case nil: []
        }
    }

    /// Where and when a fork began: "Forked after turn 3, 09:24". The turn is counted only over a thread read from its
    /// start, since a later page would count from wherever the reader is; `moment` writes the time.
    static func forkLine(forkOf: ChatInfoForkOf?, turnIDs: [String], complete: Bool, moment: (Double) -> String)
        -> String?
    {
        guard let forkOf else { return nil }
        let time = moment(forkOf.at)
        if complete, let index = turnIDs.firstIndex(of: forkOf.turnId) {
            return String(localized: "Forked after turn \(index + 1), \(time)")
        }
        return String(localized: "Forked at \(time)")
    }

    /// Whether a chat is a view of its own or a node on a canvas, and the name it goes by; nil when it is not in
    /// the project.
    static func origin(in views: [StoredView], chatID: String) -> (shape: ChatForkShape, title: String)? {
        for view in views {
            if case .chat(let chat) = view, chat.id == chatID {
                return (.view, chat.name)
            }
            if let node = view.nodes.first(where: { $0.id == chatID && $0.kind == .chat }) {
                return (.node, node.title)
            }
        }
        return nil
    }

    static func branchRefusal(_ branch: String, taken: [String]) -> String? {
        let name = branch.trimmingCharacters(in: .whitespaces)
        if name.isEmpty { return String(localized: "Name the branch") }
        if taken.contains(name) { return String(localized: "Name already taken") }
        return nil
    }

    /// The `chat.fork` payload. Only what differs from the original is sent, so an older field set stays valid.
    static func payload(
        chatID: String, turnID: String, title: String, shape: ChatForkShape?, origin: ChatForkShape?,
        worktree: (branch: String, filesAfterTurn: Bool)?, original: (provider: String, selection: JSONValue),
        chosen: (provider: String, selection: JSONValue)
    ) -> JSONValue {
        var values: [String: JSONValue] = [
            "chatId": .string(chatID), "turnId": .string(turnID),
            "title": .string(String(title.trimmingCharacters(in: .whitespacesAndNewlines).prefix(titleMax))),
        ]
        if shape == .view && origin == .node { values["asView"] = .bool(true) }
        let switching = chosen.provider != original.provider
        if switching { values["provider"] = .string(chosen.provider) }
        if chosen.selection != .null && (switching || chosen.selection["model"] != original.selection["model"]) {
            values["selection"] = chosen.selection
        }
        if let worktree {
            values["worktree"] = .object([
                "branch": .string(worktree.branch.trimmingCharacters(in: .whitespaces))
            ])
            if worktree.filesAfterTurn { values["filesAfterTurn"] = .bool(true) }
        }
        return .object(values)
    }

    /// The forks that go on after each turn of this chat, among the chats a machine has loaded, in the order it
    /// lists them.
    static func forks(chats: [JSONValue], chatID: String) -> [String: [String]] {
        var forks: [String: [String]] = [:]
        for chat in chats where chat["forkOf"]?.text("chatId") == chatID {
            if let turn = chat["forkOf"]?["turnId"]?.stringValue {
                forks[turn, default: []].append(chat.text("chatId"))
            }
        }
        return forks
    }

    static func forksLabel(_ count: Int) -> String {
        String(localized: "\(count) forks after this turn")
    }

    @MainActor static func marks(entries: [ChatTimelineEntry]) -> [ChatMessageMark] {
        entries.compactMap { entry in
            guard let item = entry.items.first?.item else { return nil }
            if entry.kind == .message, let message = item.userItem {
                // A message of only attachments still has a place; its names stand in for the text.
                let text =
                    message.text.isEmpty
                    ? (message.attachments ?? []).map(\.name).joined(separator: ", ") : message.text
                return ChatMessageMark(
                    id: entry.id, kind: .person, text: text, createdAt: message.createdAt, turnID: message.turnId)
            }
            if entry.kind == .turnStart, let turn = item.turnItem, turn.taskIds?.isEmpty == false {
                return ChatMessageMark(
                    id: entry.id, kind: .wake, text: ChatPresentation.agentTurnLabel(turn), createdAt: turn.createdAt,
                    turnID: turn.id)
            }
            return nil
        }
    }

    /// A note that came as a summary, or any note of more than one line, shows its first line and folds the rest.
    static func noteParts(_ text: String) -> (head: String, rest: String) {
        guard let range = text.range(of: "\n") else { return (text, "") }
        return (
            String(text[..<range.lowerBound]), text[range.upperBound...].trimmingCharacters(in: .whitespacesAndNewlines)
        )
    }

    /// The line the machine writes when an extension changed the model or effort (`extensionSetChatNote` in the
    /// contracts), in the language of the app. Any other note, an older one of this kind included, reads as it came.
    static func noteText(_ text: String) -> String {
        guard let said = text.wholeMatch(of: /The extension "(.+)" set this chat to (.+)/) else { return text }
        return String(localized: "The extension \"\(String(said.1))\" set this chat to \(String(said.2))")
    }

    /// A note a child left while it waits on a question or an approval, whose way over leads to answering it; the
    /// prefix is `WAITING_NOTE_PREFIX` in the agent contracts.
    static func waitingNote(_ note: ChatNoteItem) -> Bool { note.id.hasPrefix("waiting-") }
}

/// Where the chats of a project stand and how to get there, for the rows of a timeline that lead to another chat.
@MainActor
struct ChatPlaces {
    let title: (String) -> String?
    let shape: (String) -> ChatForkShape?
    /// The task title of an agent this chat opened outside every view that has not settled, whose requests wait in
    /// this chat's composer; nil for every other chat.
    var waitingChild: (String) -> String? = { _ in nil }
    /// Waits until a chat a machine just made is in the project, and answers whether it arrived.
    let arrival: (String) async -> Bool
}

struct ChatForkRequest: Identifiable, Equatable {
    let turnID: String
    var id: String { turnID }
}
