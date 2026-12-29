import CoreGraphics

/// The three columns of Home and the ones in view: this device's agents, then the two an agent writes.
struct HomePager: Equatable {
    /// What the row of pages holds. With everything in view the two agent columns are one, since a heading and a wide
    /// card stand over both.
    enum Slot: Hashable { case own, first, second, both }

    static let columns = 3
    private static let twoFrom: CGFloat = 640
    private static let threeFrom: CGFloat = 1080

    private(set) var width: CGFloat = 0
    /// The leftmost column a person paged to. A wide window may show an earlier one first, and a narrow one comes back
    /// to this.
    private(set) var leftmost = 0
    /// Moves with every bar a person tapped, for the row to scroll there. A swipe already stands where it went.
    private(set) var asked = 0

    static func inView(width: CGFloat) -> Int { width >= threeFrom ? 3 : width >= twoFrom ? 2 : 1 }

    var inView: Int { Self.inView(width: width) }
    private var last: Int { Self.columns - inView }
    var first: Int { min(leftmost, last) }
    var lit: Range<Int> { first..<(first + inView) }
    var showsAll: Bool { inView == Self.columns }

    /// With all three in view the agents of this device take less than a third.
    var ownWidth: CGFloat { showsAll ? min(max(316, width * 0.24), 328) : columnWidth }
    var columnWidth: CGFloat { showsAll ? (width - ownWidth) / 2 : width / CGFloat(inView) }

    var slots: [Slot] { showsAll ? [.own, .both] : [.own, .first, .second] }

    func width(of slot: Slot) -> CGFloat {
        switch slot {
        case .own: ownWidth
        case .both: width - ownWidth
        case .first, .second: columnWidth
        }
    }

    mutating func ask(for column: Int) {
        // Where every column shows there is nothing to go to, and the one a person left it at is kept.
        guard !showsAll else { return }
        go(to: column)
        asked += 1
    }

    mutating func resize(to width: CGFloat) { self.width = width }

    /// Brings a column into view: the leftmost where there is room after it.
    mutating func go(to column: Int) { leftmost = min(max(0, column), last) }
}

/// Where the cards stand for the columns in view.
struct HomePlacement: Equatable {
    /// Over both agent columns, under the heading. Only with all three in view.
    var across: [HomeCard] = []
    var first: [HomeCard] = []
    var second: [HomeCard] = []

    init(_ cards: [HomeCard], showsAll: Bool) {
        let wide = cards.filter(\.wide)
        let rest = cards.filter { !$0.wide }
        across = showsAll ? wide : []
        first = (showsAll ? [] : wide) + rest.filter { $0.column == .first }
        second = rest.filter { $0.column == .second }
    }
}

/// Which card of a stack is up. It holds on to the card itself, so one that is answered or joins moves nobody else's.
struct HomeStack: Equatable {
    private var shownID: String?
    private var place = 0

    func index(in ids: [String]) -> Int {
        guard !ids.isEmpty else { return 0 }
        return shownID.flatMap(ids.firstIndex(of:)) ?? min(place, ids.count - 1)
    }

    /// Holds on to the card in view, so one that joins before it does not take its place.
    mutating func settle(in ids: [String]) {
        place = index(in: ids)
        shownID = ids.isEmpty ? nil : ids[place]
    }

    /// Goes round, so the first card comes after the last.
    mutating func step(_ offset: Int, in ids: [String]) {
        guard !ids.isEmpty else { return }
        place = ((index(in: ids) + offset) % ids.count + ids.count) % ids.count
        shownID = ids[place]
    }
}
