import Foundation
import Observation

/// The groups of rows in the first column of Home.
enum HomeSection: String, CaseIterable {
    case working, stopped, finished, snoozed

    var title: String {
        switch self {
        case .working: NowGroup.working.title
        case .stopped: String(localized: "Stopped")
        case .finished: NowGroup.finished.title
        case .snoozed: String(localized: "Snoozed")
        }
    }

    func entries(in board: NowBoard) -> [ProjectViewEntry] {
        switch self {
        case .working: board.working
        case .stopped: board.failed + board.silent + board.paused
        case .finished: board.recentlyFinished
        case .snoozed: board.snoozed
        }
    }
}

/// What a person folded on Home, kept on this device.
@MainActor @Observable
final class HomeFolds {
    static let recentProjects = "recentProjects"
    private static let key = "ruimte.ios.home.folded"
    private static let cardPrefix = "card:"

    private var folded: Set<String>
    @ObservationIgnored private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        folded = Set(defaults.stringArray(forKey: Self.key) ?? [])
    }

    static func card(_ id: String) -> String { cardPrefix + id }

    func holds(_ id: String) -> Bool { folded.contains(id) }

    func toggle(_ id: String) {
        folded.formSymmetricDifference([id])
        save()
    }

    /// Forgets the cards that went, whose ids never come back.
    func keep(cards: [HomeCard]) {
        let standing = Set(cards.map { Self.card($0.id) })
        let kept = folded.filter { !$0.hasPrefix(Self.cardPrefix) || standing.contains($0) }
        guard kept != folded else { return }
        folded = kept
        save()
    }

    private func save() { defaults.set(folded.sorted(), forKey: Self.key) }
}
