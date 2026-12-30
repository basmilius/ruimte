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
        /// Sent into the turn that ran, and the agent never got it.
        let isMissed: Bool
    }

    /// What holds the messages, to tell one hold from another.
    struct Hold: Hashable {
        let paused: Bool
        let stops: Bool
        /// The turn whose reply ended with a question.
        let askedIn: String?

        init(_ info: ChatInfo) {
            paused = info.queuePaused == true
            stops = info.queueStops == true
            askedIn = info.queueAsked?.turnId
        }

        var holds: Bool { paused || stops || askedIn != nil }
    }

    let messages: [Message]
    let hold: Hold

    /// Nil while nothing is held.
    init?(_ info: ChatInfo) {
        guard info.activeTurnId == nil, info.resumeAt == nil else { return nil }
        let hold = Hold(info)
        messages = (info.queue ?? [])
            .filter { $0.undelivered != nil || (hold.holds && $0.steering != true) }
            .map { message in
                let names = (message.attachments ?? []).map(\.name).joined(separator: ", ")
                return Message(
                    id: message.id, text: message.text.isEmpty ? names : message.text,
                    isMissed: message.undelivered != nil)
            }
        self.hold = hold
        if messages.isEmpty { return nil }
    }

    var line: String { String(localized: "\(messages.count) tasks wait") }

    /// What a reply asks at its end, and the labels of the choices it offers.
    struct ClosingQuestion: Equatable {
        var text: String?
        var options: [String] = []
    }

    /// The paragraph a reply ends with holds its question. Beside choices that is the one before them, unless the one
    /// after them asks.
    static func closingQuestion(_ reply: ChatAssistantItem) -> ClosingQuestion {
        let units = reply.text.utf16
        for block in (reply.ui ?? []).reversed() where reply.uiAnswers?[block.id] == nil {
            let options = block.nodes.flatMap(choiceLabels)
            if options.isEmpty { continue }
            let after = lastParagraph(String(Substring(units.dropFirst(Int(block.end)))))
            if let after, after.contains("?") { return ClosingQuestion(text: after, options: options) }
            let before = lastParagraph(String(Substring(units.prefix(Int(block.start)))))
            return ClosingQuestion(text: before ?? after, options: options)
        }
        return ClosingQuestion(text: lastParagraph(reply.text))
    }

    private static func choiceLabels(_ node: JSONValue) -> [String] {
        let children = node["children"]?.arrayValue ?? []
        guard node["type"]?.stringValue == "Choice" else { return children.flatMap(choiceLabels) }
        let label = children.compactMap { $0["fallback"]?.stringValue }.joined()
            .split(whereSeparator: \.isWhitespace).joined(separator: " ")
        return label.isEmpty ? [] : [label]
    }

    /// Nil where a block of code ends it.
    private static func lastParagraph(_ text: String) -> String? {
        let paragraphs = text.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: /\n\s*\n/)
        guard let last = paragraphs.last, !last.hasSuffix("```") else { return nil }
        return String(last)
    }
}

/// The hold a card shows, as its chat was read at `seq`.
struct HeldTasksRead: Equatable {
    let hold: HeldTasks.Hold
    let seq: Int64?
    let question: HeldTasks.ClosingQuestion?
}

/// Something else holds the tasks by now than what the person saw.
struct HeldTasksChanged: LocalizedError {
    var errorDescription: String? {
        String(localized: "These tasks now wait for something else. Check them and tap Continue again.")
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

    func read() async throws -> HeldTasksRead {
        try await load()
        let attachment = client.acquireAttachment(.chat, id: chatID)
        let result: Result<JSONValue, any Error>
        do {
            result = .success(try await attachment.snapshot(payload: payload(["historyLimit": .number(60)])))
        } catch { result = .failure(error) }
        await withTaskCancellationShield { await attachment.release() }
        let chat = try result.get().decoded(as: ChatAttachResult.self)
        let hold = HeldTasks.Hold(chat.info)
        return HeldTasksRead(hold: hold, seq: chat.seq, question: hold.askedIn == nil ? nil : question(in: chat.items))
    }

    private func question(in items: [ChatItem]) -> HeldTasks.ClosingQuestion? {
        for item in items.reversed() {
            if case .assistant(let reply) = item, reply.parentToolUseId.present == nil, !reply.text.isEmpty {
                return HeldTasks.closingQuestion(reply)
            }
        }
        return nil
    }

    /// Lets go of the hold the person saw, which the chat had at `seq`.
    func goOn(_ held: HeldTasks, seq: Int64?) async throws {
        let missed = held.messages.filter(\.isMissed)
        if let first = missed.first {
            // `chat.sendNow` takes no seq, so the hold is read right before it.
            guard try await read().hold == held.hold else { throw HeldTasksChanged() }
            if missed.count > 1 {
                // The queue skips a message the agent never got, so without a pause the tasks would go out ahead of the
                // next one.
                _ = try await client.request(.chatStopQueue, payload: payload(["stops": .bool(true)]))
            }
            _ = try await client.request(.chatSendNow, payload: payload(["messageId": .string(first.id)]))
            return
        }
        try await load()
        var fields: [String: JSONValue] = ["stops": .bool(false)]
        if let seq { fields["seq"] = .number(Double(seq)) }
        do {
            _ = try await client.request(.chatStopQueue, payload: payload(fields))
        } catch let error as MachineClientError where error.code == .requestNotFound {
            throw HeldTasksChanged()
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
    @State private var read: HeldTasksRead?
    @State private var sending = false
    @State private var problem: String?

    private static let shown = 4

    /// Nil while the chat was read under another hold than the card shows; the machine tells of that one next.
    private var current: HeldTasksRead? { read.flatMap { $0.hold == held.hold ? $0 : nil } }

    var body: some View {
        Group {
            if let question = current?.question {
                if let text = question.text { MarkdownMessage(text: text, parsesAtOnce: true).font(.subheadline) }
                ForEach(Array(question.options.enumerated()), id: \.offset) { _, option in
                    Text(verbatim: "\u{2022} \(option)").font(.subheadline)
                }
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
                    MobileSendButton(title: String(localized: "Continue"), sending: sending) {
                        send { try await chat.goOn($0, seq: current?.seq) }
                    }
                    .disabled(current == nil)
                }
            }
            .disabled(!connected || sending)
            MobileRequestProblem(error: problem, connected: connected, font: .caption)
        }
        .task(id: connected ? held.hold : nil) {
            guard connected else { return }
            await readAgain()
        }
    }

    private func readAgain() async {
        if let next = try? await chat.read(), !Task.isCancelled { read = next }
    }

    private func send(_ action: @escaping @MainActor (HeldTasks) async throws -> Void) {
        sending = true
        problem = nil
        Task {
            do { try await action(held) } catch {
                problem = error.localizedDescription
                if error is HeldTasksChanged { await readAgain() }
            }
            sending = false
        }
    }
}
