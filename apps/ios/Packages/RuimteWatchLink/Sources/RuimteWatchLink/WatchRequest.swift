import Foundation

/// One thing that waits on a person, which is one page on the watch.
public struct WatchRequest: Codable, Equatable, Identifiable, Sendable {
    public enum Kind: String, WatchWord {
        case approval
        case question
        /// Waits in a terminal, which nothing outside that terminal answers.
        case terminal
        /// Waits on something only the iPhone shows, such as several questions at once or a card.
        case phone
        case unknown
    }

    public let id: String
    public let kind: Kind
    public let machineID: String
    /// Where the request stands in a project, which the iPhone opens.
    public let nodeID: String
    /// The chat that asks, which can be a sub-agent of the one at `nodeID`.
    public var chatID: String?
    public var requestID: String?
    /// What the request said when the iPhone read it. The iPhone refuses a decision on any other text.
    public var revision: String?
    public let title: String
    public let project: String
    public var provider: String?
    public var waitingSince: Date?
    public var approval: WatchApproval?
    public var question: WatchQuestion?
    /// How many questions wait together when that is more than one.
    public var questions: Int?
    /// What a card asks, in the iPhone's words. The watch only shows it: what a yes covers fits no watch.
    public var line: String?

    /// `cardID` only tells the cards of one chat apart, since a card has no request to answer from here.
    public init(
        kind: Kind, machineID: String, nodeID: String, chatID: String? = nil, requestID: String? = nil,
        cardID: String? = nil, revision: String? = nil, title: String, project: String, provider: String? = nil,
        waitingSince: Date? = nil, approval: WatchApproval? = nil, question: WatchQuestion? = nil,
        questions: Int? = nil, line: String? = nil
    ) {
        id = [machineID, nodeID, requestID ?? cardID].compactMap { $0 }.joined(separator: ":")
        self.kind = kind
        self.machineID = machineID
        self.nodeID = nodeID
        self.chatID = chatID
        self.requestID = requestID
        self.revision = revision
        self.title = title
        self.project = project
        self.provider = provider
        self.waitingSince = waitingSince
        self.approval = approval
        self.question = question
        self.questions = questions
        self.line = line
    }

    /// The same request without the words that make it large, which leaves it to the iPhone.
    var withoutContent: WatchRequest {
        WatchRequest(
            kind: .phone, machineID: machineID, nodeID: nodeID, chatID: chatID, requestID: requestID,
            title: String(title.prefix(200)), project: String(project.prefix(200)), provider: provider,
            waitingSince: waitingSince, line: line)
    }
}

public struct WatchApproval: Codable, Equatable, Sendable {
    /// The agent's own words for what it wants to do.
    public var summary: String?
    public let tool: String
    public var subject: String?
    public var command: String?
    public var path: String?
    public var files: Int?
    /// Only the lines the change takes out and puts in, each with its `-` or `+`.
    public var diff: String?
    /// Why it asks, such as where a path outside the chat's folders leads.
    public var reason: String?
    /// Whether everything the approval covers is here. Without it a person can only deny.
    public let complete: Bool

    public init(
        summary: String? = nil, tool: String, subject: String? = nil, command: String? = nil, path: String? = nil,
        files: Int? = nil, diff: String? = nil, reason: String? = nil, complete: Bool
    ) {
        self.summary = summary
        self.tool = tool
        self.subject = subject
        self.command = command
        self.path = path
        self.files = files
        self.diff = diff
        self.reason = reason
        self.complete = complete
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        summary = try container.decodeIfPresent(String.self, forKey: .summary)
        tool = try container.decodeIfPresent(String.self, forKey: .tool) ?? ""
        subject = try container.decodeIfPresent(String.self, forKey: .subject)
        command = try container.decodeIfPresent(String.self, forKey: .command)
        path = try container.decodeIfPresent(String.self, forKey: .path)
        files = try container.decodeIfPresent(Int.self, forKey: .files)
        diff = try container.decodeIfPresent(String.self, forKey: .diff)
        reason = try container.decodeIfPresent(String.self, forKey: .reason)
        complete = try container.decodeIfPresent(Bool.self, forKey: .complete) ?? false
    }
}

public struct WatchQuestion: Codable, Equatable, Sendable {
    public let id: String
    public let text: String
    public let choices: [String]
    public let several: Bool

    public init(id: String, text: String, choices: [String], several: Bool) {
        self.id = id
        self.text = text
        self.choices = choices
        self.several = several
    }

    /// The answer for the picked choices, in the order they are listed; nil when none is picked.
    public func answer(picking picked: Set<String>) -> String? {
        let kept = choices.filter(picked.contains)
        return kept.isEmpty ? nil : kept.joined(separator: ", ")
    }
}
