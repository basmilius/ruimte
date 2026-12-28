import Foundation

public enum WatchOutcome: String, WatchWord {
    case done
    /// The request is gone: someone answered it on another device, or the agent took it back.
    case answered
    /// The request says something else than what the watch showed.
    case changed
    /// The command reached the iPhone too late.
    case expired
    /// The machine sent only part of what an approval covers.
    case incomplete
    /// Nothing here answers it: a terminal, a request with several questions, or a chat that is gone.
    case refused
    /// The iPhone could not reach the machine, and sent nothing.
    case offline
    /// The machine refused it, or the iPhone failed before it sent anything.
    case failed
    /// It left for the machine and no answer came back.
    case unconfirmed
    case signedOut = "signed-out"
    /// The iPhone app is older than the command.
    case unsupported
    case unknown
}

/// The end of a chat in prose, with bold, italic and inline code as Markdown. The watch keeps it only while its page is
/// open.
public struct WatchChat: Codable, Equatable, Sendable {
    /// What the person sent last.
    public var asked: String?
    /// What the agent said last since then.
    public var answered: String?
    /// Whether the answer holds more than is here: it was cut, or had code, a table or a picture.
    public var shortened: Bool
    public var running: Bool

    public init(asked: String? = nil, answered: String? = nil, shortened: Bool = false, running: Bool = false) {
        self.asked = asked
        self.answered = answered
        self.shortened = shortened
        self.running = running
    }
}

public struct WatchReply: Codable, Equatable, Sendable {
    public let version: Int
    public let commandID: String
    public let outcome: WatchOutcome
    /// How the command named by `WatchNow.settling` ended.
    public var settled: WatchOutcome?
    public var snapshot: WatchSnapshot?
    public var chat: WatchChat?
    /// Only from a debug build.
    public var timings: [WatchTiming]?

    public init(
        commandID: String, outcome: WatchOutcome, settled: WatchOutcome? = nil, snapshot: WatchSnapshot? = nil,
        chat: WatchChat? = nil, timings: [WatchTiming]? = nil
    ) {
        version = WatchLink.version
        self.commandID = commandID
        self.outcome = outcome
        self.settled = settled
        self.snapshot = snapshot
        self.chat = chat
        self.timings = timings
    }
}
