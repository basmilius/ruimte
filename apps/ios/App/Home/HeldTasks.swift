import Foundation
import RuimtePulsar
import RuimteTransport
import SwiftUI

/// The messages of a chat at rest that go out only once a person says so: after a question the agent ended its reply
/// with, a pause, a stop or an error. One the agent never got waits for them whatever the list does.
struct HeldTasks: Hashable {
    struct Message: Hashable, Identifiable {
        let id: String
        let text: String
        /// Not one sent into the turn that ran.
        let isTask: Bool
    }

    let messages: [Message]
    /// The turn whose reply ended with a question.
    let askedIn: String?

    /// Nil while nothing is held.
    init?(_ info: ChatInfo) {
        guard info.activeTurnId == nil, info.resumeAt == nil else { return nil }
        let held = info.queuePaused == true || info.queueStops == true || info.queueAsked != nil
        messages = (info.queue ?? [])
            .filter { $0.undelivered != nil || (held && $0.steering != true) }
            .map { message in
                let names = (message.attachments ?? []).map(\.name).joined(separator: ", ")
                return Message(
                    id: message.id, text: message.text.isEmpty ? names : message.text, isTask: message.steering != true)
            }
        askedIn = info.queueAsked?.turnId
        if messages.isEmpty { return nil }
    }

    var line: String { String(localized: "\(messages.count) tasks wait") }

    /// The paragraph a reply ends with, which holds the question it asks; nil where a block of code or UI ends it.
    static func closingQuestion(_ reply: String) -> String? {
        let paragraphs = reply.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: /\n\s*\n/)
        guard let last = paragraphs.last, !last.hasSuffix("```") else { return nil }
        return String(last)
    }
}

/// The chat that holds them, on its machine.
@MainActor struct HeldTasksChat {
    let client: any MachineRequesting
    let chatID: String
    let run: ChatRun?
    let account: String?

    init(session: SharedMachineSession, chatID: String) {
        self.init(
            client: session.rpc, chatID: chatID, run: session.attention.runs[chatID],
            account: session.attention.agents[chatID]?.account)
    }

    init(client: any MachineRequesting, chatID: String, run: ChatRun?, account: String?) {
        self.client = client
        self.chatID = chatID
        self.run = run
        self.account = account
    }

    var canGoOn: Bool { client.machineAnswers(.chatStopQueue) }

    func question() async throws -> String? {
        try await load()
        let attachment = client.acquireAttachment(.chat, id: chatID)
        let result: Result<JSONValue, any Error>
        do {
            result = .success(try await attachment.snapshot(payload: payload(["historyLimit": .number(60)])))
        } catch { result = .failure(error) }
        await withTaskCancellationShield { await attachment.release() }
        for item in try result.get().decoded(as: ChatAttachResult.self).items.reversed() {
            if case .assistant(let reply) = item, reply.parentToolUseId.present == nil, !reply.text.isEmpty {
                return HeldTasks.closingQuestion(reply.text)
            }
        }
        return nil
    }

    func goOn(_ held: HeldTasks) async throws {
        try await load()
        if held.messages.contains(where: \.isTask) {
            _ = try await client.request(.chatStopQueue, payload: payload(["stops": .bool(false)]))
        } else if let first = held.messages.first {
            _ = try await client.request(.chatSendNow, payload: payload(["messageId": .string(first.id)]))
        }
    }

    func remove(_ held: HeldTasks) async throws {
        try await load()
        for message in held.messages {
            do {
                _ = try await client.request(.chatUnqueue, payload: payload(["messageId": .string(message.id)]))
            } catch let error as MachineClientError where error.code == .requestNotFound {
                // Another device removed it first.
            }
        }
    }

    /// The machine puts a chat at rest out of memory, and one that is not in it answers nothing.
    private func load() async throws {
        guard let run else { return }
        var fields: [String: JSONValue] = ["cwd": .string(run.cwd), "provider": .string(run.provider)]
        if let account { fields["account"] = .string(account) }
        _ = try await client.request(.chatCreate, payload: payload(fields))
    }

    private func payload(_ fields: [String: JSONValue]) -> JSONValue {
        .object(fields.merging(["chatId": .string(chatID)]) { $1 })
    }
}

/// An earlier question of Home whose tasks go no further by themselves: what its agent asked, what waits, and what to
/// do with it.
struct HeldTasksCard: View {
    let held: HeldTasks
    let chat: HeldTasksChat
    let connected: Bool
    @State private var question: String?
    @State private var sending = false
    @State private var problem: String?

    private static let shown = 4

    var body: some View {
        Group {
            if held.askedIn != nil, let question {
                MarkdownMessage(text: question, parsesAtOnce: true).font(.subheadline)
            }
            Text(verbatim: held.line).font(.caption).foregroundStyle(MobileStyle.muted)
            VStack(alignment: .leading, spacing: MobileSpacing.xSmall) {
                ForEach(held.messages.prefix(Self.shown)) { message in
                    Text(verbatim: message.text).font(.subheadline).foregroundStyle(MobileStyle.muted).lineLimit(1)
                }
                if held.messages.count > Self.shown {
                    Text("\(held.messages.count - Self.shown) more").font(.caption).foregroundStyle(MobileStyle.faint)
                }
            }
            HStack(spacing: MobileSpacing.small) {
                Button("Remove tasks") { send(chat.remove) }.buttonStyle(.mobileCapsule)
                Spacer(minLength: 0)
                if chat.canGoOn {
                    MobileSendButton(title: String(localized: "Go on"), sending: sending) { send(chat.goOn) }
                }
            }
            .disabled(!connected || sending)
            MobileRequestProblem(error: problem, connected: connected, font: .caption)
        }
        .task(id: connected ? held.askedIn : nil) {
            guard connected, held.askedIn != nil else { return }
            // Without the question the card still says what waits and what to do with it.
            if let text = try? await chat.question(), !Task.isCancelled { question = text }
        }
    }

    private func send(_ action: @escaping @MainActor (HeldTasks) async throws -> Void) {
        sending = true
        problem = nil
        Task {
            do { try await action(held) } catch { problem = error.localizedDescription }
            sending = false
        }
    }
}
