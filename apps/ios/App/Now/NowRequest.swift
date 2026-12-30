import Foundation
import Observation
import RuimtePulsar
import RuimteTransport

/// An approval or a question a chat waits on, as `ChatInfo.requests` summarizes it, so a card on Now shows and answers
/// it without attaching the chat.
struct NowRequest: Hashable, Identifiable {
    struct Approval: Hashable {
        let toolName: String
        let subject: String
        let description: String?
        /// Why it asks, such as where a path that leaves the chat's folders leads. The path and the diff do not say so.
        let reason: String?
        let path: String?
        let files: Int
        /// Only the lines the change takes out and puts in, each with its `-` or `+`.
        let diff: String?
        let command: String?
        /// The diff or the command was cut short; the whole call is in the chat.
        let truncated: Bool
        /// The label of the rule Always allow remembers, nil where the CLI cannot remember one.
        let allowAlways: String?

        /// What the diff or the command does not show, in words. The machine sends the diff of the first file alone.
        func missing(inChat opens: Bool) -> String? {
            if files > 1, diff != nil {
                return opens
                    ? String(localized: "This shows 1 of \(files) files. The rest is in the chat.")
                    : String(localized: "This shows 1 of \(files) files.")
            }
            guard truncated else { return nil }
            return opens
                ? String(localized: "This is shortened. The rest is in the chat.")
                : String(localized: "This is shortened.")
        }
    }

    struct Question: Hashable {
        let id: String
        let text: String
        let choices: [Choice]
        let multiSelect: Bool
    }

    struct Choice: Hashable {
        let label: String
        let description: String
    }

    enum Kind: Hashable {
        case approval(Approval)
        case questions([Question])
    }

    let requestID: String
    let itemID: String
    let createdAt: Double
    let kind: Kind
    var id: String { requestID }

    /// Nil for a kind this app does not know, or a summary without the part its kind needs.
    init?(_ value: ChatInfoRequestsItem) {
        guard !value.requestId.isEmpty else { return nil }
        requestID = value.requestId
        itemID = value.itemId
        createdAt = value.createdAt
        switch value.kind {
        case "approval":
            guard let approval = value.approval else { return nil }
            kind = .approval(
                Approval(
                    toolName: approval.toolName, subject: approval.subject,
                    description: approval.description.flatMap { $0.isEmpty ? nil : $0 },
                    reason: approval.reason.flatMap { $0.isEmpty ? nil : $0 },
                    path: approval.path, files: Int(approval.files ?? 1),
                    diff: approval.diff.flatMap { $0.isEmpty ? nil : $0 }, command: approval.command,
                    truncated: approval.truncated == true,
                    allowAlways: approval.canAllowAlways
                        ? approval.allowAlways?.label ?? String(localized: "Always allow") : nil))
        case "question":
            let questions = (value.question?.questions ?? []).map { question in
                Question(
                    id: question.id, text: question.question,
                    choices: question.choices.map { Choice(label: $0.label, description: $0.description) },
                    multiSelect: question.multiSelect)
            }
            guard !questions.isEmpty else { return nil }
            kind = .questions(questions)
        default:
            return nil
        }
    }

    var approval: Approval? {
        if case .approval(let approval) = kind { return approval }
        return nil
    }

    /// The question a card answers itself. A request with several questions is answered in the chat, one at a time.
    var inlineQuestion: Question? {
        if case .questions(let questions) = kind, questions.count == 1 { return questions[0] }
        return nil
    }

    /// Every question of the request; none for an approval.
    var questions: [Question] {
        if case .questions(let questions) = kind { return questions }
        return []
    }

    /// The first line of a card: what the agent wants to do, or what it asks.
    var headline: String {
        switch kind {
        case .approval(let approval):
            if let path = approval.path {
                return approval.files > 1
                    ? String(localized: "Edit \(approval.files) files") : String(localized: "Edit \(path)")
            }
            if approval.command != nil { return String(localized: "Run a command") }
            return approval.subject.isEmpty ? approval.toolName : "\(approval.toolName) \(approval.subject)"
        case .questions(let questions):
            return questions.count == 1 ? questions[0].text : String(localized: "\(questions.count) questions")
        }
    }

    /// What a card leads with: the agent's own words for an approval where it gave them, such as "Run the runtime
    /// tests", otherwise the headline.
    var wants: String {
        if let description = approval?.description { return description }
        return headline
    }

    /// What stands above the code of an approval: the file a diff lands in, which the diff itself does not name, or the
    /// agent's words where there is no code. Nil for a command, which says itself.
    var lead: String? {
        guard let approval else { return wants }
        if approval.diff != nil {
            guard approval.files > 1, let path = approval.path else { return headline }
            return "\(headline)\n\(path)"
        }
        return approval.command == nil ? wants : nil
    }

    /// What a row says of the request where only one line fits, such as a widget.
    var summary: String {
        switch kind {
        case .approval(let approval):
            if let path = approval.path, approval.files <= 1 {
                String(localized: "Edit \((path as NSString).lastPathComponent)")
            } else {
                headline
            }
        case .questions: String(localized: "Asks a question")
        }
    }

    func approvePayload(chatID: String, decision: ApprovalDecision, message: String? = nil) -> JSONValue {
        var values: [String: JSONValue] = [
            "chatId": .string(chatID), "requestId": .string(requestID), "decision": .string(decision.rawValue),
        ]
        let message = message?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if decision == .deny, !message.isEmpty { values["message"] = .string(message) }
        return .object(values)
    }

    func answerPayload(chatID: String, answers: [String: String]) -> JSONValue {
        .object([
            "chatId": .string(chatID), "requestId": .string(requestID),
            "answers": .object(answers.mapValues(JSONValue.string)),
        ])
    }
}

/// What a person has started on a card and not sent yet.
struct NowRequestDraft: Equatable {
    /// The choices picked so far of a question that takes several.
    var selected: [String] = []
    var reply = ""
    var replying = false
    /// The answers to the questions before the one on the card, of a request with several and no chat to answer it in.
    var given: [String: String] = [:]

    /// Takes the answer along to the next question, and hands back all of them once it was the last.
    mutating func take(_ answer: [String: String], of request: NowRequest) -> [String: String]? {
        let all = given.merging(answer) { $1 }
        guard request.questions.contains(where: { all[$0.id] == nil }) else { return all }
        self = NowRequestDraft(given: all)
        return nil
    }

    mutating func toggle(_ label: String) {
        if let index = selected.firstIndex(of: label) {
            selected.remove(at: index)
        } else {
            selected.append(label)
        }
    }

    /// The answer the card sends for `question`: a choice tapped on a question that takes one goes at once, the typed
    /// reply when the field is open, and the picked choices of a question that takes several. Nil while nothing would
    /// be an answer.
    func answer(_ question: NowRequest.Question, choice: String? = nil) -> [String: String]? {
        let value: String
        if let choice, !question.multiSelect {
            value = choice
        } else if replying || question.choices.isEmpty {
            value = reply.trimmingCharacters(in: .whitespacesAndNewlines)
        } else {
            value = question.choices.map(\.label).filter(selected.contains).joined(separator: ", ")
        }
        return value.isEmpty ? nil : [question.id: value]
    }
}

/// Answers sent from cards on Now. A card goes once the machine drops its request, whoever answered it; one answered
/// here goes at once, so it does not wait for the `chat.status` that settles it.
@MainActor @Observable
final class NowAnswers {
    var drafts: [String: NowRequestDraft] = [:]
    private(set) var sending: Set<String> = []
    private(set) var problems: [String: String] = [:]
    private(set) var answered: Set<String> = []
    @ObservationIgnored private let feedback: @MainActor (AnswerFeedback) -> Void

    init(feedback: @escaping @MainActor (AnswerFeedback) -> Void = AnswerFeedback.play) {
        self.feedback = feedback
    }

    /// With the chat, since a CLI may count its requests from the same number in every chat.
    static func key(machineID: String, chatID: String, requestID: String) -> String {
        "\(machineID):\(chatID):\(requestID)"
    }

    static func key(_ entry: ProjectViewEntry, _ request: NowRequest?) -> String {
        key(machineID: entry.target.machineID, chatID: entry.requestChatID, requestID: request?.requestID ?? "")
    }

    func send(_ type: WireRequest, payload: JSONValue, key: String, client: any MachineRequesting) async {
        guard !sending.contains(key) else { return }
        sending.insert(key)
        problems[key] = nil
        defer { sending.remove(key) }
        do {
            _ = try await client.request(type, payload: payload)
            UsageCounter.answering(type).map(AppUsage.count)
            settle(key)
            feedback(.success)
        } catch let error as MachineClientError where error.code == .requestNotFound {
            // Someone else answered first, on the desktop or as the parent agent.
            settle(key)
            feedback(.error)
        } catch {
            problems[key] = error.localizedDescription
            feedback(.error)
        }
    }

    func keep(_ live: Set<String>) {
        answered.formIntersection(live)
        drafts = drafts.filter { live.contains($0.key) }
        problems = problems.filter { live.contains($0.key) }
    }

    private func settle(_ key: String) {
        answered.insert(key)
        drafts[key] = nil
    }
}
