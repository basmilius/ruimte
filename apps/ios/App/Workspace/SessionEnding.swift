import Foundation
import RuimtePulsar
import RuimteTransport

/// Taking a chat or a terminal out of a project ends it on the machine, as the desktop does once a person deletes its
/// node or view: a chat with `chat.kill`, so its CLI stops and its thread, attachments and bookmarks go, and a terminal
/// with `session.kill`, so its shell and whatever runs in it end. The agents they opened go with them. A turn only stops
/// with `chat.cancel`, and the chat stays.
enum SessionEnding {
    struct Session: Codable, Hashable, Sendable {
        enum Kind: String, Codable, Sendable { case chat, terminal }

        let kind: Kind
        let id: String
    }

    static func sessions(in item: ProjectItem, kind: String) -> [String] {
        if item.kind == kind { return [item.id] }
        return item.nodes.filter { $0.kind == kind }.map(\.id)
    }

    static func chats(in item: ProjectItem) -> [String] { sessions(in: item, kind: "chat") }
    static func terminals(in item: ProjectItem) -> [String] { sessions(in: item, kind: "terminal") }

    /// What a delete says about the sessions going with it, ahead of what it says about the rest; nil without any.
    static func warning(chats: Int, terminals: Int = 0, agents: Int?) -> String? {
        var parts: [String] = []
        if chats > 0 {
            parts.append(String(localized: "Its \(chats) chats end on this machine, and their conversations are gone."))
        }
        if terminals > 0 {
            parts.append(
                String(localized: "Its \(terminals) terminals end on this machine, with everything running in them."))
        }
        guard !parts.isEmpty else { return nil }
        if agents != 0 { parts.append(ChatSubagents.endsAgentsWarning(agents)) }
        return parts.joined(separator: " ")
    }

    struct Question: Equatable {
        var chats: [String] = []
        var terminals: [String] = []
        var warning: String?

        var sessions: [Session] {
            chats.map { Session(kind: .chat, id: $0) } + terminals.map { Session(kind: .terminal, id: $0) }
        }
    }

    @MainActor static func question(for item: ProjectItem, client: any MachineRequesting) async -> Question {
        await question(for: [item], client: client)
    }

    /// One question for several items taken away at once, as a selection of nodes is.
    @MainActor static func question(for items: [ProjectItem], client: any MachineRequesting) async -> Question {
        let chats = items.flatMap(chats(in:))
        let terminals = items.flatMap(terminals(in:))
        guard !chats.isEmpty || !terminals.isEmpty else { return Question() }
        let agents = await ChatSubagents.agentsEnded(with: chats + terminals, client: client)
        return Question(
            chats: chats, terminals: terminals,
            warning: warning(chats: chats.count, terminals: terminals.count, agents: agents))
    }

    /// Ends one session. One the machine no longer has is ended already, so that refusal is no failure.
    @MainActor static func end(_ session: Session, client: any MachineRequesting) async throws {
        do {
            switch session.kind {
            case .chat: _ = try await client.request(.chatKill, payload: .object(["chatId": .string(session.id)]))
            case .terminal:
                _ = try await client.request(.sessionKill, payload: .object(["sessionId": .string(session.id)]))
            }
        } catch MachineClientError.server(code: "chat-not-found", message: _) {
        } catch MachineClientError.server(code: "session-not-found", message: _) {}
    }
}
