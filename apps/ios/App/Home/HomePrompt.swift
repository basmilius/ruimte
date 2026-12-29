import RuimtePulsar
import RuimteShared
import SwiftUI

/// The whole conversation behind Home, as a page of its own.
struct HomeConversation: Hashable {
    let machineID: String
    let chatID: String
}

struct HomeConversationPage: View {
    let runtime: AppRuntime
    let home: HomeModel
    let conversation: HomeConversation
    let open: (ProjectViewTarget) -> Void
    /// The link on which the machine had its chance to load the chat, which it puts away once it was quiet for a while.
    @State private var prepared: ObjectIdentifier?
    /// Why the machine did not load the chat, or a message did not go out.
    @State private var trouble: String?

    private var store: HomeStore? { home.machineID == conversation.machineID ? home.store : nil }
    /// The machine makes another chat where the view of this one went.
    private var chatID: String { store?.state?.chat?.chatID ?? conversation.chatID }

    var body: some View {
        if let session = runtime.session(machineID: conversation.machineID) {
            ChatScreen(
                client: session.rpc, chatID: chatID, title: String(localized: "Home"),
                isPrepared: prepared == ObjectIdentifier(session), blocksReady: store?.ready == true, session: session,
                home: links
            )
            // A new link brings a new session, whose chat this page has to hold instead of the old one.
            .id(HomeScreenID(session: ObjectIdentifier(session), chatID: chatID))
            .task(id: HomeLinkID(session: ObjectIdentifier(session), connected: store?.connected)) {
                if store?.connected == true {
                    prepared = nil
                    // The chat may still be read, and the page says why nothing can be sent.
                    try? await prepare()
                    guard !Task.isCancelled else { return }
                } else {
                    trouble = nil
                }
                prepared = ObjectIdentifier(session)
            }
        } else {
            ContentUnavailableView(String(localized: "This machine is gone"), lucideIcon: "server-off")
        }
    }

    private var links: ChatHome {
        ChatHome(
            projectID: { store?.state?.chat?.projectID },
            openNode: { projectID, viewID, nodeID in
                open(
                    ProjectViewTarget(
                        machineID: conversation.machineID, projectID: projectID, viewID: viewID, itemID: nodeID))
            },
            prepare: prepare, send: send, trouble: { trouble })
    }

    private func prepare() async throws {
        do {
            try await standing().wake()
            trouble = nil
        } catch {
            if !Task.isCancelled { trouble = HomeStore.message(for: error) }
            throw error
        }
    }

    private func send(_ model: ChatModel, _ delivery: ChatDelivery?) async {
        do {
            try await standing().send(delivery, in: model)
            trouble = nil
        } catch { trouble = error.localizedDescription }
    }

    private func standing() throws -> HomeStore {
        guard let store else { throw DraftFailure(String(localized: "Your Home is on another machine now.")) }
        return store
    }
}

/// What the page behind Home draws anew for: another chat, or another link to it.
private struct HomeScreenID: Hashable {
    let session: ObjectIdentifier
    let chatID: String
}

private struct HomeLinkID: Hashable {
    let session: ObjectIdentifier
    let connected: Bool?
}

/// The end of the last turn, short, for above the prompt box.
struct HomeAnswer: Equatable {
    /// How long an answer is news once its turn ended.
    static let freshSeconds: Double = 600

    let id: String
    let text: String
    /// The turn ended on this error instead of an answer.
    let failed: Bool

    /// Nil once it is old, and for a turn that said nothing yet.
    init?(items: [ChatItem], working: Bool, now: Date) {
        for item in items.reversed() {
            let said: (id: String, text: String, turnID: String?, at: Double, failed: Bool)
            switch item {
            case .user: return nil
            case .assistant(let answer) where answer.parentToolUseId.present == nil:
                said = (answer.id, answer.text, answer.turnId, answer.createdAt, false)
            case .note(let note) where note.level == .error:
                said = (note.id, note.text, note.turnId, note.createdAt, true)
            default: continue
            }
            guard !said.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { continue }
            // An answer starts long before its turn ends when the agent works on after its first words.
            let endedAt = Self.end(of: said.turnID, in: items) ?? said.at
            guard working || now.timeIntervalSince1970 - endedAt / 1000 < Self.freshSeconds else { return nil }
            id = said.id
            text = said.text
            failed = said.failed
            return
        }
        return nil
    }

    private static func end(of turnID: String?, in items: [ChatItem]) -> Double? {
        for case .turn(let turn) in items.reversed() where turn.id == turnID { return turn.endedAt }
        return nil
    }
}
