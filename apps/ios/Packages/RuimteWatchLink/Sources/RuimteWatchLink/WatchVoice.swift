import Foundation

/// Where a Voice session runs. The watch keeps it, so the iPhone may forget the whole call in between.
public struct WatchVoiceSession: Codable, Equatable, Sendable {
    public let machineID: String
    public let sceneID: String
    public let sessionID: String

    public init(machineID: String, sceneID: String, sessionID: String) {
        self.machineID = machineID
        self.sceneID = sceneID
        self.sessionID = sessionID
    }
}

/// What Voice on the watch asks of the iPhone, apart from `WatchCommand` so neither reads as the other.
public struct WatchVoiceAsk: Codable, Equatable, Sendable {
    public enum Kind: String, Codable, Sendable { case start, stop }

    public let voice: Kind
    public let sdp: String?
    public let session: WatchVoiceSession?

    public static func start(sdp: String) -> WatchVoiceAsk { WatchVoiceAsk(voice: .start, sdp: sdp, session: nil) }
    public static func stop(_ session: WatchVoiceSession) -> WatchVoiceAsk {
        WatchVoiceAsk(voice: .stop, sdp: nil, session: session)
    }
}

public struct WatchVoiceAnswer: Codable, Equatable, Sendable {
    public enum Problem: String, WatchWord {
        case signedOut = "signed-out"
        /// No machine in reach has Voice on, or only ones that end a session with the iPhone's link.
        case noMachine = "no-machine"
        case refused
        case unknown
    }

    public var sdp: String?
    public var session: WatchVoiceSession?
    public var problem: Problem?

    public init(sdp: String? = nil, session: WatchVoiceSession? = nil, problem: Problem? = nil) {
        self.sdp = sdp
        self.session = session
        self.problem = problem
    }
}
