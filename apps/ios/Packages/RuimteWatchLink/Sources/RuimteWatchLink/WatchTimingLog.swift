import Foundation

/// How long one command of the watch took on the iPhone. It names the kind of command and its outcome, never what a request says.
public struct WatchTiming: Codable, Equatable, Identifiable, Sendable {
    public enum Stage: String, WatchWord {
        /// The command was given, by the clock of the watch.
        case command
        /// The iPhone began on it.
        case start
        /// The iPhone has a link to the machine.
        case linkUp = "link-up"
        /// The machine answered the iPhone.
        case answered
        case outcome
        case unknown
    }

    public struct Mark: Codable, Equatable, Sendable {
        public let stage: Stage
        public let at: Date
    }

    public let commandID: String
    public let kind: String
    /// Whether the iPhone app was on screen, which a locked iPhone never is.
    public var foreground: Bool?
    public private(set) var marks: [Mark] = []
    public var outcome: String?
    public var id: String { commandID }

    public init(commandID: String, kind: String, foreground: Bool? = nil) {
        self.commandID = commandID
        self.kind = kind
        self.foreground = foreground
    }

    public mutating func mark(_ stage: Stage, at date: Date) { marks.append(Mark(stage: stage, at: date)) }

    public var startedAt: Date? { marks.first?.at }
}

/// The last timings, kept on disk so a run that the system ended still shows how far it came.
@MainActor public final class WatchTimingLog {
    public static let limit = 40
    private static let key = "ruimte.watch.timings"
    private let defaults: UserDefaults
    /// Read anew every time, since the page that shows them and the relay that records are two logs over one key.
    public private(set) var entries: [WatchTiming] {
        get {
            defaults.data(forKey: Self.key)
                .flatMap { try? WatchLink.decode(ReadableEntries<WatchTiming>.self, from: $0).entries } ?? []
        }
        set { defaults.set(try? WatchLink.encode(newValue), forKey: Self.key) }
    }

    public init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    public func change(_ timing: WatchTiming, _ change: (inout WatchTiming) -> Void) {
        let known = entries
        var next = known.first { $0.id == timing.id } ?? timing
        change(&next)
        entries = Array(([next] + known.filter { $0.id != next.id }).prefix(Self.limit))
    }
}
