import Foundation
import RuimtePulsar
import RuimteTransport
import UIKit

/// Sends one message to a chat over a link held no longer than that, as a reply on a notification does. A message that
/// did not land waits in the chat's draft.
@MainActor struct ChatSender {
    enum Outcome: Equatable {
        case sent
        /// In the chat's draft. `uncertain` when it left the phone and no answer came back, so the machine may have it.
        case drafted(uncertain: Bool)
        case lost
    }

    typealias Link =
        @MainActor (
            _ machineID: String, _ work: @escaping @MainActor (any MachineRequesting) async throws -> Void
        ) async throws -> Void

    /// An intent in the background gets about thirty seconds.
    static let limit = Duration.seconds(25)

    let link: Link
    var draftRoot: URL?
    var sleep: @Sendable (Duration) async throws -> Void = { try await Task.sleep(for: $0) }

    /// `id` goes along as the message's own, so the machine takes a repeat for the one it already has.
    func send(_ text: String, machineID: String, chatID: String, id: String) async -> Outcome {
        let attempt = NotificationAnswerAttempt()
        let link = link
        let result = await WatchLimit.run(Self.limit, sleep: sleep) { () -> Result<Void, any Error> in
            do {
                try await link(machineID) { client in
                    try await Self.request(text, chatID: chatID, id: id, client: client, attempt: attempt)
                }
                return .success(())
            } catch { return .failure(error) }
        }
        let failure: any Error
        switch result {
        case .success?: return .sent
        case .failure(let error)?: failure = error
        case nil: failure = MachineClientError.timeout("send")
        }
        let uncertain = NotificationAnswerProblem(failure, sent: attempt.sent) == .uncertain
        let kept = await NotificationReply.keep(
            text, uncertain: uncertain,
            in: ChatDraftInbox.draft(machineID: machineID, chatID: chatID, root: draftRoot))
        return kept ? .drafted(uncertain: uncertain) : .lost
    }

    private static func request(
        _ text: String, chatID: String, id: String, client: any MachineRequesting, attempt: NotificationAnswerAttempt
    ) async throws {
        let list = try await client.request(.chatList, payload: .object(["omitCommands": .bool(true)])).decoded(
            as: ChatListResult.self)
        guard list.chats.contains(where: { $0.chatId == chatID }) else { throw NotificationAnswerProblem.unsent }
        // Work left behind by the time limit ends here, since its text is in the draft by now.
        try Task.checkCancellation()
        attempt.sent = true
        _ = try await client.request(
            .chatSend,
            payload: .object(["chatId": .string(chatID), "text": .string(text), "requestId": .string(id)]))
        AppUsage.count(.messageSent)
    }
}

extension ChatSender {
    /// Over the runtime's own sessions, in an app that may have been started for this alone.
    init(runtime: AppRuntime) {
        self.init(link: { machineID, work in
            await runtime.start()
            guard let session = runtime.session(machineID: machineID) else { throw PushCryptoError.unknownMachine }
            let scene = "shortcut-" + UUID().uuidString
            runtime.connections.setScene(scene, foreground: true)
            session.retain()
            defer {
                session.release()
                runtime.connections.setScene(scene, foreground: false)
            }
            try await session.waitForConnection()
            try await work(session.rpc)
        })
    }
}
