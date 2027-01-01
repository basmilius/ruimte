import RuimteShared
import SwiftUI

/// What a color on a line says: red went wrong, yellow waits on the person. Everything that went well has none.
enum ChatLineTone {
    case failed, waiting

    var color: Color {
        switch self {
        case .failed: MobileStyle.statusError
        case .waiting: MobileStyle.statusNeedsYou
        }
    }
}

/// What a tap on a line does.
enum ChatLinePress {
    case none
    /// Opens or closes what is under the line.
    case folds(() -> Void)
    /// Goes elsewhere.
    case leads(() -> Void)
}

/// The measures every line and card of the thread shares, so their icons and words stand in the same columns.
enum ChatLineMetrics {
    static let icon: CGFloat = 14
    static let gutter: CGFloat = 20
    static let gap: CGFloat = 8
    /// Where the words of a line start.
    static let indent = gutter + gap
    /// Where the hairline of the lines listed under a line starts, so it is centered under the icon.
    static let hairline = gutter / 2 - 0.5
    /// From that hairline to the lines listed on it.
    static let nesting: CGFloat = 14
    /// From there to the words of the line they are listed under.
    static let nestedIndent = indent - hairline - nesting
    static let height: CGFloat = 28
    static let cardPadding: CGFloat = 12
    static let cardRadius: CGFloat = 12
}

/// One thing that happened in a turn, on one line: what kind, what about, how it went, and the way into it
/// (`Line` in `chat/ui/rows` of `@adecore/agents-react`).
struct ChatLine<Icon: View, Words: View, Side: View>: View {
    var tone: ChatLineTone?
    var open: Bool
    var press: ChatLinePress
    @ViewBuilder var icon: Icon
    @ViewBuilder var words: Words
    @ViewBuilder var side: Side
    @Environment(\.dynamicTypeSize) private var typeSize

    init(
        tone: ChatLineTone? = nil, open: Bool = false, press: ChatLinePress = .none, @ViewBuilder icon: () -> Icon,
        @ViewBuilder words: () -> Words, @ViewBuilder side: () -> Side
    ) {
        self.tone = tone
        self.open = open
        self.press = press
        self.icon = icon()
        self.words = words()
        self.side = side()
    }

    var body: some View {
        ChatLinePressable(open: open, press: press) {
            HStack(alignment: .firstTextBaseline, spacing: ChatLineMetrics.gap) {
                icon.frame(width: ChatLineMetrics.gutter)
                    .foregroundStyle(tone?.color ?? MobileStyle.muted)
                    .centeredOnFirstLine(of: .footnote)
                // Words can be sans and mono, so only a shared baseline puts them on one line.
                if typeSize.isAccessibilitySize {
                    // Beside the end of the line, letters this large would leave no room for the words.
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(alignment: .firstTextBaseline, spacing: ChatLineMetrics.gap) { words }
                        HStack(alignment: .firstTextBaseline, spacing: ChatLineMetrics.gap) { side }
                    }
                    Spacer(minLength: 0)
                } else {
                    HStack(alignment: .firstTextBaseline, spacing: ChatLineMetrics.gap) { words }
                    Spacer(minLength: 0)
                    HStack(alignment: .firstTextBaseline, spacing: ChatLineMetrics.gap) { side }
                        .fixedSize().layoutPriority(3)
                }
                ChatLineChevron(open: open, press: press)
            }
            .font(.footnote).foregroundStyle(MobileStyle.muted)
            .padding(.vertical, 5)
            .frame(maxWidth: .infinity, minHeight: ChatLineMetrics.height, alignment: .leading)
            .contentShape(Rectangle())
        }
    }
}

extension ChatLine where Side == EmptyView {
    init(
        tone: ChatLineTone? = nil, open: Bool = false, press: ChatLinePress = .none, @ViewBuilder icon: () -> Icon,
        @ViewBuilder words: () -> Words
    ) {
        self.init(tone: tone, open: open, press: press, icon: icon, words: words) { EmptyView() }
    }
}

private struct ChatLineChevron: View {
    let open: Bool
    let press: ChatLinePress

    var body: some View {
        if case .none = press {
        } else {
            Image(lucide: open ? "chevron-down" : "chevron-right", size: 12).foregroundStyle(MobileStyle.faint)
                .centeredOnFirstLine(of: .footnote)
        }
    }
}

/// A line or the head of a card as the button it is, or as plain words when it opens nothing.
private struct ChatLinePressable<Content: View>: View {
    let open: Bool
    let press: ChatLinePress
    @ViewBuilder var content: Content

    var body: some View {
        switch press {
        case .none:
            content.accessibilityElement(children: .combine)
        case .folds(let toggle):
            ChatExpansionButton(expanding: !open, action: toggle) { content }
                .buttonStyle(.plain)
                .accessibilityValue(open ? "Expanded" : "Collapsed")
        case .leads(let go):
            Button(action: go) { content }.buttonStyle(.plain)
        }
    }
}

/// A result of a turn as a card: its first line reads as a line of the thread, and what it holds stands under that. A
/// message said to the chat is filled instead of framed.
struct ChatLineCard<Icon: View, Words: View, Side: View, Content: View>: View {
    var open: Bool
    var press: ChatLinePress
    var filled = false
    /// False inside a card that already has a frame.
    var framed = true
    @ViewBuilder var icon: Icon
    @ViewBuilder var words: Words
    @ViewBuilder var side: Side
    @ViewBuilder var content: Content

    var body: some View {
        if framed { card.modifier(ChatCardFrame(filled: filled)) } else { card }
    }

    private var card: some View {
        VStack(alignment: .leading, spacing: 0) {
            ChatLine(open: open, press: press, icon: { icon }, words: { words }, side: { side })
                .padding(.horizontal, ChatLineMetrics.cardPadding)
                .padding(.vertical, 4)
            if open { content }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct ChatCardFrame: ViewModifier {
    var filled = false

    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: ChatLineMetrics.cardRadius)
        content
            .background(filled ? MobileStyle.hover : .clear, in: shape)
            .clipShape(shape)
            .overlay { if !filled { shape.strokeBorder(MobileStyle.border) } }
    }
}

extension View {
    /// The name a line leads with: an agent, a node, a card.
    func chatLineName() -> some View {
        fontWeight(.medium).foregroundStyle(MobileStyle.text).lineLimit(1).layoutPriority(1)
    }

    /// A path, a command or an input on a line: the words of the tool, not of the person.
    func chatLineCode() -> some View {
        font(.system(.caption, design: .monospaced)).lineLimit(1)
    }

    /// What a line adds behind its name, left out where only a sliver of it would fit.
    func chatLineAside(droppable: Bool = true) -> some View {
        ChatLineAside(narrowest: droppable ? 44 : 0) { lineLimit(1) }.clipped()
    }

    /// What a line opens to, under its words.
    func chatLineBody() -> some View {
        padding(.leading, ChatLineMetrics.indent).padding(.top, 2).padding(.bottom, 8)
    }

    /// What stands under the head of a card, in line with its words.
    func chatCardBody() -> some View {
        padding(.leading, ChatLineMetrics.cardPadding + ChatLineMetrics.indent)
            .padding(.trailing, ChatLineMetrics.cardPadding).padding(.bottom, 12)
    }

    /// Hangs the lines listed under the line they belong to on one hairline, under the icon of that line.
    @ViewBuilder func chatLineChildren(_ nested: Bool = true) -> some View {
        if nested {
            padding(.leading, ChatLineMetrics.nesting)
                .overlay(alignment: .leading) { Rectangle().fill(MobileStyle.border).frame(width: 1) }
                .padding(.leading, ChatLineMetrics.hairline)
        } else {
            self
        }
    }
}

private struct ChatLineAside: Layout {
    /// Room for a few letters and the dots after them.
    let narrowest: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        guard let words = subviews.first else { return .zero }
        let whole = words.sizeThatFits(.unspecified)
        guard let width = proposal.width, width < whole.width else { return whole }
        guard width >= narrowest else { return CGSize(width: 0, height: whole.height) }
        return words.sizeThatFits(ProposedViewSize(width: width, height: nil))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        subviews.first?.place(at: bounds.origin, proposal: ProposedViewSize(width: bounds.width, height: nil))
    }

    func explicitAlignment(
        of guide: VerticalAlignment, in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews,
        cache: inout ()
    ) -> CGFloat? {
        subviews.first.map { bounds.minY + $0.dimensions(in: .unspecified)[guide] }
    }
}

/// How many lines came and went. Green and red are what a diff is drawn in, not whether it went well.
struct ChatLineCounts: View {
    let added: Int
    let deleted: Int

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(verbatim: "+\(added)").foregroundStyle(MobileStyle.positive)
            Text(verbatim: "-\(deleted)").foregroundStyle(MobileStyle.statusError)
        }
        .monospacedDigit()
    }
}

/// The words a line puts on one row: a command of more lines reads as one, and only as much as a screen can hold.
enum ChatLineWords {
    /// When something was said, in milliseconds since 1970.
    static func clock(_ time: Double) -> String { Format.clock(Date(timeIntervalSince1970: time / 1000)) }

    static func flat(_ text: String) -> String {
        text.prefix(400).split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }
}
