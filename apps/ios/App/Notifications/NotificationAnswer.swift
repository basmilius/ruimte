import Foundation
import RuimtePulsar
import RuimteTransport
@preconcurrency import UserNotifications

/// What a person did on a notification.
enum NotificationResponse: Equatable, Sendable {
    case open
    case decision(NotificationDecision)
    case reply(String)

    /// Nil for a dismissal, a reply without words and an action this app does not know.
    init?(action: String, text: String?) {
        if action == UNNotificationDefaultActionIdentifier || action == NotificationCategory.open {
            self = .open
        } else if action == NotificationCategory.reply {
            let text = text?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            guard !text.isEmpty else { return nil }
            self = .reply(text)
        } else if let decision = NotificationDecision(actionIdentifier: action) {
            self = .decision(decision)
        } else {
            return nil
        }
    }
}

/// Why an answer given on a notification did not land, as far as the phone can tell.
enum NotificationAnswerProblem: Error, Equatable {
    case expired
    case answered
    case unsent
    /// It left the phone and no reply came back, so the machine may have it.
    case uncertain

    /// Nil when the same answer came in before: that one says how it went.
    init?(_ error: Error, sent: Bool) {
        if let problem = error as? Self {
            self = problem
            return
        }
        switch error as? PushCryptoError {
        case .replay: return nil
        case .expired: self = .expired
        default:
            if error.machineCode == .requestNotFound {
                self = .answered
            } else if case .server? = error as? MachineClientError {
                self = .unsent
            } else {
                self = sent ? .uncertain : .unsent
            }
        }
    }

    /// `drafted` is whether the text of a reply is in the chat's draft; without it the notification is the only place
    /// left that holds it.
    func message(for response: NotificationResponse, drafted: Bool) -> String {
        if case .reply(let text) = response {
            if !drafted { return String(localized: "Your reply was not sent: \(text)") }
            return self == .uncertain
                ? String(localized: "Your reply may not have arrived. It is a draft in the chat.")
                : String(localized: "Your reply was not sent. It is a draft in the chat.")
        }
        switch self {
        case .expired: return String(localized: "This request has expired. Open the chat to see where it stands.")
        case .answered: return String(localized: "This request was already answered.")
        case .unsent: return String(localized: "Your answer did not arrive. Open the chat to answer there.")
        case .uncertain: return String(localized: "Your answer may not have arrived. Open the chat to check.")
        }
    }
}

/// Whether an answer has left the phone, which outlives a send that is cut off by its time limit.
@MainActor final class NotificationAnswerAttempt {
    var sent = false
}

/// Sends one answer and follows it up: `landed` only once the machine took it, `failed` with the reason otherwise.
@MainActor struct NotificationAnswerDelivery {
    let send: @MainActor (NotificationAnswerAttempt) async throws -> Void
    let landed: @MainActor () async -> Void
    let failed: @MainActor (NotificationAnswerProblem) async -> Void

    func run() async {
        let attempt = NotificationAnswerAttempt()
        do {
            try await send(attempt)
        } catch {
            if let problem = NotificationAnswerProblem(error, sent: attempt.sent) { await failed(problem) }
            return
        }
        await landed()
    }
}

enum NotificationReply {
    /// The push's own id goes along as the message's, so the machine takes a repeat for the one it already has.
    static func payload(alert: PushAlertContent, pushID: String, text: String) throws -> JSONValue {
        guard alert.kind == .turn, alert.target == .chat else { throw PushCryptoError.invalid }
        return try WireRequest.chatSend.validatePayload(
            .object([
                "chatId": .string(alert.nodeId), "text": .string(text),
                "requestId": .string("push-reply-\(pushID)"),
            ]))
    }

    /// Puts the text above what the chat's draft holds: in the composer a person has open, or in the saved draft.
    @MainActor static func keep(_ text: String, uncertain: Bool, in composition: ChatComposition) async -> Bool {
        guard !composition.restoreFailed else { return false }
        do { try composition.takeBack(ChatDraftRecord(text: text), uploads: []) } catch { return false }
        if uncertain { composition.deliveryUncertain = true }
        await composition.flush()
        return composition.storageProblem == nil
    }
}

enum NotificationAnswerNotice {
    /// A tap opens `route`. A notice about a node carries its key, so opening the chat takes the notice away.
    static func content(title: String, message: String, route: NotificationDestination, seenKey: String?)
        -> UNMutableNotificationContent
    {
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = message
        content.sound = .default
        content.threadIdentifier = route.machineID.isEmpty ? "ruimte" : route.machineID
        content.userInfo[NotificationKeys.route] = route.userInfo
        if let seenKey { content.userInfo[NotificationKeys.seenKey] = seenKey }
        return content
    }
}

extension NotificationDestination {
    var userInfo: [String: String] { ["machine": machineID, "node": nodeID, "target": target] }

    /// Nil on a push, whose node is in its sealed envelope.
    init?(userInfo: [AnyHashable: Any]) {
        guard let route = userInfo[NotificationKeys.route] as? [String: String], let machine = route["machine"],
            let node = route["node"], let target = route["target"]
        else { return nil }
        self.init(machineID: machine, nodeID: node, target: target)
    }
}
