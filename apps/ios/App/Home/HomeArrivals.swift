import Foundation

/// What each change of a page brought, by the rules of `use-arrivals.ts` in the desktop: cards that come at once follow
/// each other in, also on the first page a person sees, and one that is emptied to be written anew comes in again.
struct HomeArrivals: Equatable {
    /// Cards that come at once follow each other this many seconds apart, and a full page keeps the last one no longer
    /// than `mostDelayed` of them.
    static let stagger = 0.09
    static let mostDelayed = 6

    private struct Seen: Equatable {
        let column: HomeCard.Column
        let wide: Bool
        let pending: Bool
        /// The write of the page that last emptied it to be written anew; 0 before any did.
        let laid: Int
    }

    private var cards: [String: Seen] = [:]
    /// The place of each new card among the ones that came with it, until it is on screen.
    private var turns: [String: Int] = [:]

    mutating func take(_ document: HomeDocument) {
        var next: [String: Seen] = [:]
        var arrived: [String: Int] = [:]
        let placement = HomePlacement(document.cards, showsAll: true)
        for card in placement.across + placement.first + placement.second {
            let old = cards[card.id]
            let stood = old?.column == card.column && old?.wide == card.wide
            let emptied = old?.pending == false && card.pending
            next[card.id] = Seen(
                column: card.column, wide: card.wide, pending: card.pending,
                laid: emptied ? document.rev : old?.laid ?? 0)
            if !stood || emptied {
                arrived[card.id] = arrived.count
            } else if let turn = turns[card.id] {
                // Still to come on screen from a change before this one.
                arrived[card.id] = turn
            }
        }
        cards = next
        turns = arrived
    }

    func laid(_ id: String) -> Int { cards[id]?.laid ?? 0 }

    func arrives(_ id: String) -> Bool { turns[id] != nil }

    /// How long the card waits for the ones before it; nil once it came in.
    mutating func enter(_ id: String) -> Double? {
        turns.removeValue(forKey: id).map { Double(min($0, Self.mostDelayed)) * Self.stagger }
    }
}
