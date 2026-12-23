#if DEBUG
    import Foundation

    /// Where a session runs. The watch keeps it, so the iPhone may forget the whole call in between.
    public struct VoiceProbeSession: Codable, Sendable {
        public let machineID: String
        public let sceneID: String
        public let sessionID: String

        public init(machineID: String, sceneID: String, sessionID: String) {
            self.machineID = machineID
            self.sceneID = sceneID
            self.sessionID = sessionID
        }
    }

    /// What the voice trial on the watch asks of the iPhone, apart from `WatchCommand` so neither reads as the other.
    public struct VoiceProbeAsk: Codable, Sendable {
        public enum Kind: String, Codable, Sendable { case start, stop }

        public let voiceProbe: Kind
        public let sdp: String?
        public let session: VoiceProbeSession?

        public init(_ kind: Kind, sdp: String? = nil, session: VoiceProbeSession? = nil) {
            voiceProbe = kind
            self.sdp = sdp
            self.session = session
        }
    }

    public struct VoiceProbeAnswer: Codable, Sendable {
        public var sdp: String?
        public var session: VoiceProbeSession?
        public var problem: String?
        /// Where the iPhone stands, for the log on the watch.
        public var note: String?

        public init(
            sdp: String? = nil, session: VoiceProbeSession? = nil, problem: String? = nil, note: String? = nil
        ) {
            self.sdp = sdp
            self.session = session
            self.problem = problem
            self.note = note
        }
    }
#endif
