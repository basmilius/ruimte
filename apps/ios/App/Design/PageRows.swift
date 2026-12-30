import SwiftUI

/// The row system every page shares: a compact row of 50 points, a standard row of 64 for one with a second line,
/// a margin of 20, a hairline between two rows from where the title starts, and a card only for something a person
/// answers.
enum PageMetrics {
    static let margin = MobileSpacing.margin
    static let compactRow = MobileMetrics.compactRow
    static let row = MobileMetrics.rowHeight
    /// Where the title of a row under another row starts, as the views under an unfolded project.
    static let indent: CGFloat = 64
    static let glyph = MobileMetrics.statusColumn
}

/// A list of flat rows on the page's surface. Each row draws its own margin, so a swipe or a long press lifts the row
/// from edge to edge. The list draws the line under a row, so a group of rows stands in a `PageGroup`, whose end
/// draws none.
struct PageList<Content: View>: View {
    /// For a page of code, which takes the width there is.
    var wide = false
    @ViewBuilder var content: Content

    var body: some View {
        List {
            content.pageListRows()
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .environment(\.defaultMinListRowHeight, 0)
        .modifier(PageColumn(wide: wide))
        .modifier(MobilePageSurface())
        .foregroundStyle(MobileStyle.text)
    }
}

/// Holds the content of a list or form on an iPad to the column of a chat, so their text lines up. The margins are
/// inside the scroll view, so a drag beside the content scrolls too.
struct PageColumn: ViewModifier {
    var wide = false
    @State private var margin: CGFloat = 0

    func body(content: Content) -> some View {
        if MobileDevice.isPad, !wide {
            content
                .contentMargins(.horizontal, margin > 0 ? margin : nil, for: .scrollContent)
                .onGeometryChange(for: CGFloat.self) {
                    max(0, ($0.size.width - MobileMetrics.chatColumn) / 2 - PageMetrics.margin)
                } action: {
                    margin = $0
                }
        } else {
            content
        }
    }
}

/// A row: a glyph, a title with an optional second line, and a trailing part. Compact without a second line,
/// standard with one.
struct PageRow<Leading: View, Trailing: View>: View {
    let title: String
    var subtitle: String?
    var indented = false
    var muted = false
    var destructive = false
    var picked = false
    /// The start of the second line in green, for a state that is good.
    var positive: String?
    /// Lets the second line run on instead of cutting it off.
    var wraps = false
    @ViewBuilder var leading: Leading
    @ViewBuilder var trailing: Trailing
    @ScaledMetric(relativeTo: .callout) private var compactHeight = PageMetrics.compactRow
    @ScaledMetric(relativeTo: .callout) private var standardHeight = PageMetrics.row

    var body: some View {
        HStack(spacing: MobileSpacing.medium) {
            leading
            VStack(alignment: .leading, spacing: 2) {
                Text(verbatim: title)
                    .font(.callout)
                    .foregroundStyle(
                        destructive ? MobileStyle.statusError : muted ? MobileStyle.muted : MobileStyle.text
                    )
                    .lineLimit(1)
                if let subtitle, !subtitle.isEmpty {
                    second(subtitle).font(.footnote).foregroundStyle(MobileStyle.muted)
                        .lineLimit(wraps ? nil : 1)
                        .fixedSize(horizontal: false, vertical: wraps)
                }
            }
            .padding(.vertical, wraps ? 11 : 0)
            .frame(maxWidth: .infinity, alignment: .leading)
            .alignmentGuide(.listRowSeparatorLeading) { $0[.leading] }
            trailing
                .font(.subheadline)
                .foregroundStyle(MobileStyle.muted)
        }
        .padding(.leading, indented ? PageMetrics.indent : PageMetrics.margin)
        .padding(.trailing, PageMetrics.margin)
        .frame(minHeight: subtitle?.isEmpty == false ? standardHeight : compactHeight)
        .background {
            if picked {
                RoundedRectangle(cornerRadius: 12).fill(MobileStyle.fill).padding(.horizontal, MobileSpacing.small)
            }
        }
        .contentShape(Rectangle())
        .alignmentGuide(.listRowSeparatorTrailing) { $0[.trailing] - PageMetrics.margin }
    }

    private func second(_ subtitle: String) -> Text {
        guard let positive, subtitle.hasPrefix(positive) else { return Text(verbatim: subtitle) }
        let start = Text(verbatim: positive).foregroundStyle(MobileStyle.positive)
        return Text("\(start)\(Text(verbatim: String(subtitle.dropFirst(positive.count))))")
    }
}

extension PageRow where Trailing == EmptyView {
    init(
        title: String, subtitle: String? = nil, indented: Bool = false, muted: Bool = false,
        destructive: Bool = false, @ViewBuilder leading: () -> Leading
    ) {
        self.init(
            title: title, subtitle: subtitle, indented: indented, muted: muted, destructive: destructive,
            leading: leading, trailing: { EmptyView() })
    }
}

/// A Lucide glyph in the 20 point column a row's leading part stands in.
struct PageGlyph: View {
    let icon: String
    var color: Color = MobileStyle.muted
    /// A view's image, which shows over `icon` once it reads.
    var artwork: ViewArtworkReference?
    @ScaledMetric(relativeTo: .callout) private var column = PageMetrics.glyph

    var body: some View {
        ViewMark(artwork: artwork, size: column * 0.9) {
            LucideIcon(name: icon, size: column * 0.9).foregroundStyle(color)
        }
        .frame(width: column)
        .accessibilityHidden(true)
    }
}

/// A section's title, small, muted and semibold, with an optional value on the right.
struct PageSection<Trailing: View>: View {
    let title: String
    var topSpace: CGFloat = 18
    @ViewBuilder var trailing: Trailing

    var body: some View {
        HStack {
            if !title.isEmpty {
                Text(verbatim: title).accessibilityAddTraits(.isHeader)
            }
            Spacer(minLength: MobileSpacing.small)
            trailing
        }
        .font(.footnote.weight(.semibold))
        .foregroundStyle(MobileStyle.muted)
        .padding(.horizontal, PageMetrics.margin)
        .padding(.top, topSpace)
        .padding(.bottom, 6)
        .listRowSeparator(.hidden)
    }
}

/// A section of a page: its title, then its rows, with a hairline between two rows and none above the first or under
/// the last.
struct PageGroup<Trailing: View, Content: View>: View {
    var title: String?
    var topSpace: CGFloat = 18
    @ViewBuilder var trailing: Trailing
    @ViewBuilder var content: Content

    var body: some View {
        Section {
            if let title {
                PageSection(title: title, topSpace: topSpace) { trailing }
            }
            content
        }
        .listSectionSeparator(.hidden)
    }
}

extension PageGroup where Trailing == EmptyView {
    init(_ title: String? = nil, topSpace: CGFloat = 18, @ViewBuilder content: () -> Content) {
        self.init(title: title, topSpace: topSpace, trailing: { EmptyView() }, content: content)
    }
}

extension PageGroup where Trailing == Text {
    init(_ title: String, value: String, @ViewBuilder content: () -> Content) {
        self.init(title: title, trailing: { Text(verbatim: value) }, content: content)
    }
}

extension View {
    /// What every row of a page's list wears: no inset of the list's own, the page's ground, and the hairline.
    func pageListRows() -> some View {
        listRowInsets(EdgeInsets())
            .listRowBackground(Color.clear)
            .listRowSeparatorTint(MobileStyle.separator)
            .listSectionSeparator(.hidden)
    }

    /// For what stands in a list without being one of its rows: a card, a note, a band.
    func pageListLoose() -> some View {
        listRowSeparator(.hidden)
    }
}

extension PageSection where Trailing == EmptyView {
    init(_ title: String) {
        self.init(title: title) { EmptyView() }
    }
}

/// The amber count of what waits, in a row or the sidebar.
struct PageCount: View {
    let count: Int

    var body: some View {
        Text(count, format: .number)
            .font(.footnote.weight(.semibold))
            .foregroundStyle(MobileStyle.statusNeedsYou)
            .padding(.horizontal, 7)
            .frame(minWidth: 22, minHeight: 22)
            .background(MobileStyle.statusNeedsYou.opacity(0.16), in: .capsule)
    }
}

/// A muted value with a chevron, the trailing part of a row that opens a choice.
struct PageValue: View {
    let value: String

    var body: some View {
        HStack(spacing: 6) {
            Text(verbatim: value).lineLimit(1)
            PageChevron()
        }
    }
}

struct PageChevron: View {
    var body: some View {
        LucideIcon(name: "chevron-right", size: 16).foregroundStyle(MobileStyle.faint).accessibilityHidden(true)
    }
}

/// A line of text above or below a group of rows, in the margin of the page.
struct PageNote: View {
    let text: String
    var color: Color = MobileStyle.muted

    var body: some View {
        Text(verbatim: text)
            .font(.footnote)
            .foregroundStyle(color)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, PageMetrics.margin)
            .padding(.vertical, MobileSpacing.small)
            .pageListLoose()
    }
}

/// A band across the page for news about it: a branch behind, a file changed under an edit, a process gone quiet.
/// Warning tints it amber.
struct PageBanner<Actions: View>: View {
    let icon: String
    let title: String
    var subtitle: String?
    var warning = false
    @ViewBuilder var actions: Actions

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            LucideIcon(name: icon, size: 16)
                .foregroundStyle(warning ? MobileStyle.statusNeedsYou : MobileStyle.muted)
                .padding(.top, 2)
            VStack(alignment: .leading, spacing: MobileSpacing.small) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(verbatim: title).font(.subheadline)
                    if let subtitle {
                        Text(verbatim: subtitle).font(.footnote).foregroundStyle(MobileStyle.muted)
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
                actions.buttonStyle(MobileCapsuleButtonStyle(size: .small))
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.vertical, MobileSpacing.small)
        .padding(.leading, 14)
        .padding(.trailing, MobileSpacing.small)
        .background(
            MobileStyle.fill,
            in: RoundedRectangle(cornerRadius: 14)
        )
        .padding(.horizontal, MobileSpacing.large)
        .padding(.vertical, 2)
        .pageListLoose()
    }
}

/// A path to the folder a page shows, each step above it a button back there.
struct PageCrumbs: View {
    let steps: [String]
    let open: (Int) -> Void

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                ForEach(Array(steps.enumerated()), id: \.offset) { index, step in
                    if index == steps.count - 1 {
                        Text(verbatim: step).fontWeight(.semibold).foregroundStyle(MobileStyle.text)
                    } else {
                        Button(step) { open(index) }.buttonStyle(.plain).foregroundStyle(MobileStyle.muted)
                        LucideIcon(name: "chevron-right", size: 12).foregroundStyle(MobileStyle.faint)
                    }
                }
            }
            .font(.subheadline)
            .padding(.horizontal, PageMetrics.margin)
        }
        // A path that fits starts at the margin; a longer one opens on its end, the folder shown.
        .defaultScrollAnchor(.leading, for: .alignment)
        .defaultScrollAnchor(.trailing, for: .initialOffset)
        .padding(.vertical, MobileSpacing.xSmall)
        .pageListLoose()
    }
}

/// Floats a page's tools at its bottom in glass, over a fade that keeps the last rows readable under them. They keep
/// the tab bar's distance to the screen's edges, so a tool stands where the search button stands on a tab.
struct PageBottomBar<Bar: View>: ViewModifier {
    /// False over a web page, whose own colors the app's ground would cloud; the glass reads on its own there.
    var fade = true
    /// The scheme of what the tools stand over, when that is not the app's: a light web page in the dark app.
    var tone: ColorScheme?
    @ViewBuilder var bar: Bar
    @State private var homeArea: CGFloat = 0

    /// How far the tab bar's buttons stand from the screen's side and bottom edges.
    private static var edge: CGFloat { 21 }
    private static var bottomEdge: CGFloat { 22 }
    /// The home indicator takes 34 points at most. More than this is the tab bar, which a page in a project keeps.
    private static var homeAreaLimit: CGFloat { 40 }

    func body(content: Content) -> some View {
        let overTabs = homeArea > Self.homeAreaLimit
        // A bar, not an inset, so the scroll view under it fades out to the screen's edge the way it does under the tab
        // bar, where a gradient of our own stopped short of the bottom with a hard edge.
        content.safeAreaBar(edge: .bottom, spacing: 0) {
            GlassEffectContainer(spacing: 10) {
                HStack(spacing: 10) { bar }
                    .buttonStyle(PageGlassButtonStyle())
            }
            .modifier(OptionalColorScheme(scheme: tone))
            .padding(.horizontal, Self.edge)
            // Into the home indicator's area as far as the tab bar goes; without one, the same distance from the edge.
            .padding(.bottom, overTabs ? 10 : max(0, Self.bottomEdge - homeArea))
            .offset(y: overTabs ? 0 : max(0, homeArea - Self.bottomEdge))
        }
        .scrollEdgeEffectHidden(!fade, for: .bottom)
        .onGeometryChange(for: CGFloat.self) {
            $0.safeAreaInsets.bottom
        } action: {
            homeArea = $0
        }
    }
}

struct OptionalColorScheme: ViewModifier {
    let scheme: ColorScheme?

    func body(content: Content) -> some View {
        if let scheme { content.environment(\.colorScheme, scheme) } else { content }
    }
}

extension View {
    func pageBottomBar<Bar: View>(
        fade: Bool = true, tone: ColorScheme? = nil, @ViewBuilder _ bar: () -> Bar
    ) -> some View {
        modifier(PageBottomBar(fade: fade, tone: tone, bar: bar))
    }
}

/// A floating tool: a circle of 50 for an icon alone, a capsule of 50 high for an icon with its word.
struct PageGlassButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var enabled
    @ScaledMetric(relativeTo: .body) private var height = 50

    func makeBody(configuration: Configuration) -> some View {
        let destructive = configuration.role == .destructive
        configuration.label
            .font(.callout.weight(.semibold))
            .labelStyle(PageGlassLabelStyle(height: height))
            .foregroundStyle(destructive ? MobileStyle.statusError : MobileStyle.text)
            .frame(minWidth: height, minHeight: height)
            .contentShape(.capsule)
            .glassEffect(.regular.interactive(), in: .capsule)
            .opacity(!enabled ? 0.5 : configuration.isPressed ? 0.8 : 1)
    }
}

private struct PageGlassLabelStyle: LabelStyle {
    let height: CGFloat

    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: MobileSpacing.small) {
            configuration.icon
            configuration.title
        }
        .padding(.horizontal, MobileSpacing.large)
    }
}
