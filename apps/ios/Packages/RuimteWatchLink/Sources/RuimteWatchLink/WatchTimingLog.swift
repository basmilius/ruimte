import Foundation

/// How long one command took on one side. It names the kind of command and its outcome, never what a request says.
public struct WatchTiming: Codable, Equatable, Identifiable, Sendable {
    public enum Side: String, WatchWord {
        case phone
        case watch
        case unknown
    }

    public enum Stage: String, WatchWord {
        /// The command was given, by the clock of the watch.
        case command
        /// This side began on it.
        case start
        /// The iPhone has a link to the machine, or the watch has the iPhone in reach.
        case linkUp = "link-up"
        /// The machine answered the iPhone, or the iPhone answered the watch.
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
    public let side: Side
    /// Whether the iPhone app was on screen, which a locked iPhone never is.
    public var foreground: Bool?
    public private(set) var marks: [Mark] = []
    public var outcome: String?
    public var id: String { "\(side.rawValue):\(commandID)" }

    public init(commandID: String, kind: String, side: Side, foreground: Bool? = nil) {
        self.commandID = commandID
        self.kind = kind
        self.side = side
        self.foreground = foreground
    }

    public mutating func mark(_ stage: Stage, at date: Date) { marks.append(Mark(stage: stage, at: date)) }

    public var startedAt: Date? { marks.first?.at }

    /// Seconds from the first mark to the first one of `stage`.
    public func seconds(to stage: Stage) -> TimeInterval? {
        guard let startedAt, let mark = marks.first(where: { $0.stage == stage }) else { return nil }
        return mark.at.timeIntervalSince(startedAt)
    }
}

/// The last timings of this side, kept on disk so a run that the system ended still shows how far it came.
@MainActor public final class WatchTimingLog {
    public static let limit = 40
    private let defaults: UserDefaults
    private let key: String
    /// Read anew every time, since the list a person clears and the one that records are two logs over one key.
    public private(set) var entries: [WatchTiming] {
        get {
            defaults.data(forKey: key)
                .flatMap { try? WatchLink.decode(ReadableEntries<WatchTiming>.self, from: $0).entries } ?? []
        }
        set { defaults.set(try? WatchLink.encode(newValue), forKey: key) }
    }

    public init(defaults: UserDefaults = .standard, key: String = "ruimte.watch.timings") {
        self.defaults = defaults
        self.key = key
    }

    public func change(_ timing: WatchTiming, _ change: (inout WatchTiming) -> Void) {
        let known = entries
        var next = known.first { $0.id == timing.id } ?? timing
        change(&next)
        entries = Array(([next] + known.filter { $0.id != next.id }).prefix(Self.limit))
    }

    /// Takes over the timings of the other side, which only the watch asks for.
    public func adopt(_ timings: [WatchTiming]) {
        let ids = Set(timings.map(\.id))
        entries = Array(
            (timings + entries.filter { !ids.contains($0.id) })
                .sorted { ($0.startedAt ?? .distantPast) > ($1.startedAt ?? .distantPast) }.prefix(Self.limit))
    }

    public func clear() { entries = [] }
}
