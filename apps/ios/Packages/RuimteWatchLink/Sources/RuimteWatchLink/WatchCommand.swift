import Foundation

/// What the watch may ask of the iPhone. The list is the whole of it: the iPhone carries no other request to a machine.
public struct WatchCommand: Codable, Equatable, Sendable {
    public enum Action: Equatable, Sendable {
        case now(WatchNow)
        case approve(WatchApprove)
        case answer(WatchAnswer)
        case send(WatchSend)
        /// Reads the end of one chat.
        case chat(WatchChatRead)
        /// Has the iPhone open where something waits, which touches no machine.
        case show(WatchShow)
        /// A command of a newer watch, or one that does not read.
        case unsupported(String)
    }

    public let version: Int
    /// Chosen by the watch per tap, so a command that arrives twice runs once.
    public let id: String
    public let issuedAt: Date
    public let expiresAt: Date
    public let action: Action

    public init(
        id: String = UUID().uuidString, action: Action, issuedAt: Date,
        lasting window: TimeInterval = WatchLink.answerWindow
    ) {
        version = WatchLink.version
        self.id = id
        self.action = action
        self.issuedAt = issuedAt
        expiresAt = issuedAt.addingTimeInterval(window)
    }

    private enum CodingKeys: String, CodingKey {
        case version, id, issuedAt, expiresAt, kind, body
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        version = try container.decodeIfPresent(Int.self, forKey: .version) ?? 1
        id = try container.decode(String.self, forKey: .id)
        issuedAt = try container.decode(Date.self, forKey: .issuedAt)
        expiresAt = try container.decode(Date.self, forKey: .expiresAt)
        let kind = try container.decode(String.self, forKey: .kind)
        // A body with a word this version lacks, such as another decision, is a command it must not guess at.
        action = (try? Self.action(kind, in: container)) ?? .unsupported(kind)
    }

    private static func action(_ kind: String, in container: KeyedDecodingContainer<CodingKeys>) throws -> Action {
        switch kind {
        case "now": .now(try container.decode(WatchNow.self, forKey: .body))
        case "approve": .approve(try container.decode(WatchApprove.self, forKey: .body))
        case "answer": .answer(try container.decode(WatchAnswer.self, forKey: .body))
        case "send": .send(try container.decode(WatchSend.self, forKey: .body))
        case "chat": .chat(try container.decode(WatchChatRead.self, forKey: .body))
        case "show": .show(try container.decode(WatchShow.self, forKey: .body))
        default: .unsupported(kind)
        }
    }

    public var kind: String {
        switch action {
        case .now: "now"
        case .approve: "approve"
        case .answer: "answer"
        case .send: "send"
        case .chat: "chat"
        case .show: "show"
        case .unsupported(let kind): kind
        }
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(version, forKey: .version)
        try container.encode(id, forKey: .id)
        try container.encode(issuedAt, forKey: .issuedAt)
        try container.encode(expiresAt, forKey: .expiresAt)
        try container.encode(kind, forKey: .kind)
        switch action {
        case .now(let body): try container.encode(body, forKey: .body)
        case .approve(let body): try container.encode(body, forKey: .body)
        case .answer(let body): try container.encode(body, forKey: .body)
        case .send(let body): try container.encode(body, forKey: .body)
        case .chat(let body): try container.encode(body, forKey: .body)
        case .show(let body): try container.encode(body, forKey: .body)
        case .unsupported: break
        }
    }
}

public struct WatchNow: Codable, Equatable, Sendable {
    /// Reads only this machine, which is quicker; nil reads every machine.
    public var machineID: String?
    /// A command whose outcome the watch never heard. One the iPhone never got is refused from then on.
    public var settling: String?

    public init(machineID: String? = nil, settling: String? = nil) {
        self.machineID = machineID
        self.settling = settling
    }
}

/// The request a decision is about, as the watch showed it.
public struct WatchRequestReference: Codable, Equatable, Sendable {
    public let machineID: String
    public let chatID: String
    public let requestID: String
    public let revision: String

    public init(machineID: String, chatID: String, requestID: String, revision: String) {
        self.machineID = machineID
        self.chatID = chatID
        self.requestID = requestID
        self.revision = revision
    }

    /// Nil for a request the watch cannot answer.
    public init?(_ request: WatchRequest) {
        guard let chatID = request.chatID, let requestID = request.requestID, let revision = request.revision else {
            return nil
        }
        self.init(machineID: request.machineID, chatID: chatID, requestID: requestID, revision: revision)
    }
}

/// Always allow is no decision here: a lasting rule is given where it can be read back.
public enum WatchDecision: String, Codable, Equatable, Sendable {
    case allow
    case deny
}

public struct WatchApprove: Codable, Equatable, Sendable {
    public let request: WatchRequestReference
    public let decision: WatchDecision

    public init(request: WatchRequestReference, decision: WatchDecision) {
        self.request = request
        self.decision = decision
    }
}

public struct WatchAnswer: Codable, Equatable, Sendable {
    public let request: WatchRequestReference
    public let questionID: String
    public let text: String

    public init(request: WatchRequestReference, questionID: String, text: String) {
        self.request = request
        self.questionID = questionID
        self.text = text
    }
}

public struct WatchSend: Codable, Equatable, Sendable {
    public let machineID: String
    public let chatID: String
    public let text: String

    public init(machineID: String, chatID: String, text: String) {
        self.machineID = machineID
        self.chatID = chatID
        self.text = text
    }
}

public struct WatchChatRead: Codable, Equatable, Sendable {
    public let machineID: String
    public let chatID: String

    public init(machineID: String, chatID: String) {
        self.machineID = machineID
        self.chatID = chatID
    }
}

public struct WatchShow: Codable, Equatable, Sendable {
    public let machineID: String
    public let nodeID: String
    public let terminal: Bool

    public init(machineID: String, nodeID: String, terminal: Bool) {
        self.machineID = machineID
        self.nodeID = nodeID
        self.terminal = terminal
    }
}
