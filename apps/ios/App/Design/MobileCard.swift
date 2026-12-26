import SwiftUI

/// The one card of the app: a group of content straight on the page, without a ground or an edge, held apart by the
/// lines between its rows. Rows inside one pass `padding: 0` and pad themselves. A filled card, for what waits on an
/// answer, is a panel with a radius of 20 and a hairline whose edge stands on the page's margin.
struct MobileCardSurface: ViewModifier {
    var padding: CGFloat = MobileSpacing.cardPadding
    var filled = false

    func body(content: Content) -> some View {
        if filled {
            content
                .padding(padding)
                .frame(maxWidth: .infinity, alignment: .leading)
                .cardPanel()
                .padding(.horizontal, MobileSpacing.cardPadding)
                .listRowSeparator(.hidden)
        } else {
            // A card draws the lines between its own rows, so the list's would double them.
            content
                .padding(padding)
                .frame(maxWidth: .infinity, alignment: .leading)
                .listRowSeparator(.hidden)
        }
    }
}

extension View {
    func mobileCard(padding: CGFloat = MobileSpacing.cardPadding, filled: Bool = false) -> some View {
        modifier(MobileCardSurface(padding: padding, filled: filled))
    }

    /// The ground and edge of a filled card, for a view that lays out its own margins.
    func cardPanel() -> some View {
        background(MobileStyle.panel, in: .rect(cornerRadius: MobileMetrics.cardRadius))
            .overlay(RoundedRectangle(cornerRadius: MobileMetrics.cardRadius).strokeBorder(MobileStyle.hairline))
    }
}

/// The line between two rows of a card, starting where the row's text does: after the glyph column, or at the row's
/// edge for rows without a glyph, such as a setting.
struct MobileRowDivider: View {
    var glyphs = true
    @Environment(\.displayScale) private var displayScale
    @ScaledMetric(relativeTo: .subheadline) private var column = MobileMetrics.statusColumn

    var body: some View {
        MobileStyle.separator.frame(height: 1 / displayScale)
            .padding(.leading, MobileSpacing.cardPadding + (glyphs ? column + MobileSpacing.medium : 0))
            .accessibilityHidden(true)
    }
}

/// The rows of one group, with a line between two. Each is a row of its own in a list, so a long press lifts only that
/// row into its menu.
struct MobileRowGroup<Item: Identifiable, Row: View>: View {
    let items: [Item]
    var glyphs = true
    @ViewBuilder var row: (Item) -> Row

    var body: some View {
        ForEach(Array(items.enumerated()), id: \.element.id) { index, item in
            VStack(spacing: 0) {
                if index > 0 { MobileRowDivider(glyphs: glyphs) }
                row(item)
            }
            .mobileCard(padding: 0)
            .listRowInsets(
                EdgeInsets(
                    top: 0, leading: MobileSpacing.margin - MobileSpacing.cardPadding, bottom: 0,
                    trailing: MobileSpacing.margin - MobileSpacing.cardPadding))
        }
    }
}

/// The glyph, title and muted second line of a row in a list that pads and sizes its rows itself, each line kept to one.
/// The glyph is the subject's and says no state, so it stays out of what VoiceOver reads.
struct MobileGlyphLabel: View {
    let title: String
    let subtitle: String
    let symbol: String

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: MobileSpacing.medium) {
            MobileStatusGlyph(tone: .idle, symbol: symbol).centeredOnFirstLine(of: .subheadline)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 1) {
                Text(verbatim: title).font(.subheadline).foregroundStyle(MobileStyle.text).lineLimit(1)
                if !subtitle.isEmpty {
                    Text(verbatim: subtitle).font(.caption).foregroundStyle(MobileStyle.muted)
                        .lineLimit(1).truncationMode(.middle)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
    }
}

/// The title of a group of rows.
struct MobileSectionHeader: View {
    let title: String

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: MobileSpacing.small) {
            Text(verbatim: title).font(.subheadline.weight(.semibold)).foregroundStyle(MobileStyle.text)
            Spacer(minLength: 0)
        }
        .textCase(nil)
        .listRowSeparator(.hidden)
        .listRowInsets(
            EdgeInsets(
                top: MobileSpacing.small, leading: MobileSpacing.margin, bottom: MobileSpacing.xSmall,
                trailing: MobileSpacing.margin)
        )
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }
}
