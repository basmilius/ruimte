import RuimteShared
import SwiftUI
import UIKit

enum MobileDevice {
    static var isPad: Bool { UIDevice.current.userInterfaceIdiom == .pad }

    /// An iPad with the room for a table or columns, which a narrow window of it (Split View) does not have.
    static func isWide(_ sizeClass: UserInterfaceSizeClass?) -> Bool { isPad && sizeClass == .regular }
}

/// The rhythm every page is spaced in: steps of 4, 8, 12, 16 and 24 points.
enum MobileSpacing {
    static let xSmall: CGFloat = 4
    static let small: CGFloat = 8
    static let medium: CGFloat = 12
    static let large: CGFloat = 16
    static let xLarge: CGFloat = 24
    /// The edge of a page to its cards and rows, the same on every page.
    static let margin: CGFloat = 20
    static let cardPadding: CGFloat = 18
    /// Half the gap between two cards above and below each. A card pads its own content, so its sides stand in from the
    /// margin by that padding and the content lines up with the page.
    static let cardInsets = EdgeInsets(
        top: medium / 2, leading: margin - cardPadding, bottom: medium / 2, trailing: margin - cardPadding)
}

/// How long ago something happened, short enough for the right edge of a row: now, 6m, 2h, then the moment itself.
enum MobileTime {
    static func since(_ date: Date, now: Date = .now) -> String {
        let seconds = now.timeIntervalSince(date)
        if seconds < 60 { return String(localized: "now", comment: "Something happened less than a minute ago") }
        if seconds < 3_600 { return "\(Int(seconds / 60))m" }
        if seconds < 86_400 { return "\(Int(seconds / 3_600))h" }
        return Format.moment(date, now: now)
    }
}

/// The fixed sizes of the design. A shape is a tile, a card or a capsule; nothing else takes a radius of its own.
enum MobileMetrics {
    /// A code block or a field inside a card.
    static let tileRadius: CGFloat = 10
    static let cardRadius: CGFloat = 20
    /// A row with a second line; `compactRow` for one without.
    static let rowHeight: CGFloat = 64
    static let compactRow: CGFloat = 50
    /// The width a row's leading glyph stands in, so the titles of a list line up.
    static let statusColumn: CGFloat = 20
    static let statusGlyph: CGFloat = 18
    /// The widest a chat's messages and composer stand, in the middle of a wider column on an iPad.
    static let chatColumn: CGFloat = 640
}

/// Puts the middle of a glyph or tile on the middle of the capitals of the first line beside it, for an `HStack`
/// aligned on `.firstTextBaseline` whose text runs to several lines and whose glyph belongs to the first.
private struct FirstLineCenter: ViewModifier {
    let style: UIFont.TextStyle
    @Environment(\.dynamicTypeSize) private var typeSize

    func body(content: Content) -> some View {
        let traits = UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(typeSize))
        let capHeight = UIFont.preferredFont(forTextStyle: style, compatibleWith: traits).capHeight
        content.alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + capHeight / 2 }
    }
}

extension View {
    /// `style` is the text style of the line the view sits beside.
    func centeredOnFirstLine(of style: UIFont.TextStyle) -> some View {
        modifier(FirstLineCenter(style: style))
    }
}
