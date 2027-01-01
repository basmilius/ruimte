import Foundation
import RuimteWatchLink

/// What became of every command that could change something, by its id, so one that arrives twice runs once. It is
/// written before the command leaves for a machine, since the system may end the app at any moment in the background.
@MainActor final class WatchLedger {
    static let key = "ruimte.watch.commands"
    /// Far longer than a command stays valid, so one that is forgotten here has expired.
    static let keptFor: TimeInterval = 3_600

    private struct Entry: Codable {
        /// Nil while the machine has not answered.
        var outcome: WatchOutcome?
        let at: Date
    }

    private let defaults: UserDefaults
    private var entries: [String: Entry]

    init(defaults: UserDefaults) {
        self.defaults = defaults
        entries =
            defaults.data(forKey: Self.key).flatMap { try? WatchLink.decode([String: Entry].self, from: $0) } ?? [:]
    }

    /// Nil for a command that never got as far as a machine. One that left without an answer reads as unconfirmed.
    func outcome(of id: String) -> WatchOutcome? {
        entries[id].map { $0.outcome ?? .unconfirmed }
    }

    /// Takes a command for its one run; false when it had it, or was given up on.
    func begin(_ id: String, at date: Date) -> Bool {
        guard entries[id] == nil else { return false }
        write(id, nil, at: date)
        return true
    }

    func finish(_ id: String, _ outcome: WatchOutcome, at date: Date) { write(id, outcome, at: date) }

    /// Refuses a command from here on that never left, and says how it ended either way.
    func settle(_ id: String, at date: Date) -> WatchOutcome {
        if let outcome = outcome(of: id) { return outcome }
        write(id, .expired, at: date)
        return .expired
    }

    private func write(_ id: String, _ outcome: WatchOutcome?, at date: Date) {
        entries = entries.filter { date.timeIntervalSince($0.value.at) < Self.keptFor }
        entries[id] = Entry(outcome: outcome, at: date)
        defaults.set(try? WatchLink.encode(entries), forKey: Self.key)
    }
}
