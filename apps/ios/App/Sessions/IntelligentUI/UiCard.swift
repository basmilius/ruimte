import RuimteShared
import SwiftUI
import UIKit

/// The grounds inside the card of a block, as the desktop's `--chat-ui-tile` and `--chat-ui-inset`.
enum UiTileStyle {
    static let radius: CGFloat = 8
    /// The ink mixed over the ground so lightly that muted text keeps 4.5 to 1 on it.
    static let tile = Color(
        uiColor: MobileStyle.adaptive(
            RuimteColorToken(
                light: MermaidTheme.over(
                    RuimteColors.surface.light, color: RuimteColors.text.light, alpha: 0.045),
                dark: MermaidTheme.over(RuimteColors.surface.dark, color: RuimteColors.text.dark, alpha: 0.03))))
    static let inset = MobileStyle.surface
}

enum UiCardMetrics {
    static let padding = ChatLineMetrics.cardPadding
    static let icon = ChatLineMetrics.icon
    static let gap: CGFloat = 10
    static let rowGap: CGFloat = 8
    /// Where the words of a fold start, past its chevron.
    static let foldIndent: CGFloat = padding + 12 + 8
}

extension EnvironmentValues {
    /// The padding of the place a node stands in, which a component with rows of its own reaches over to the edges of
    /// the card. Zero where nothing pads it.
    @Entry var uiInset: CGFloat = 0
}

private struct UiFlushModifier: ViewModifier {
    @Environment(\.uiInset) private var inset

    func body(content: Content) -> some View {
        content.environment(\.uiInset, 0).padding(.horizontal, -inset)
    }
}

extension View {
    /// Draws up to the edges of the card, wherever in it the component stands.
    func uiFlush() -> some View { modifier(UiFlushModifier()) }

    /// The padding of a part that is not flush.
    func uiPartPadding() -> some View {
        padding(.horizontal, UiCardMetrics.padding).padding(.vertical, 10)
    }

    /// A field a person types in.
    func uiField(refused: Bool = false) -> some View {
        background(UiTileStyle.tile, in: RoundedRectangle(cornerRadius: UiTileStyle.radius))
            .overlay {
                RoundedRectangle(cornerRadius: UiTileStyle.radius)
                    .strokeBorder(refused ? MobileStyle.statusError : MobileStyle.border)
            }
    }

    /// Stands an icon in the middle of the first line of the words beside it.
    func uiOnFirstLine() -> some View { centeredOnFirstLine(of: .footnote) }
}

struct UiHairline: View {
    var body: some View { Rectangle().fill(MobileStyle.border).frame(height: 1).accessibilityHidden(true) }
}

/// The parts of a card or of a tab in it, a hairline between two.
struct UiCardParts: View {
    let parts: [UiPart]
    let parent: String
    let context: UiRenderContext

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(parts.enumerated()), id: \.element.id) { index, part in
                if index > 0 { UiHairline() }
                Group {
                    if part.flush {
                        UiPartView(part: part, parent: parent, context: context)
                    } else {
                        UiPartView(part: part, parent: parent, context: context)
                            .environment(\.uiInset, UiCardMetrics.padding).uiPartPadding()
                    }
                }
                .transition(UiMotion.arrival)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// The same parts without a card around them: they stand in the text of the reply, and only choices get a border.
struct UiLooseParts: View {
    let parts: [UiPart]
    let context: UiRenderContext

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            ForEach(parts) { part in
                let view = UiPartView(part: part, parent: UiNodesView.block, context: context)
                if part.nodes.first?.type == "Choices" {
                    view.font(.footnote).modifier(ChatCardFrame())
                } else {
                    view.transition(UiMotion.arrival)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct UiPartView: View {
    let part: UiPart
    let parent: String
    let context: UiRenderContext

    var body: some View {
        if part.kind == .buttons {
            UiFlowLayout(spacing: 8) {
                ForEach(part.nodes) { UiNodeView(node: $0, parent: parent, context: context) }
            }
        } else {
            UiNodesView(nodes: part.nodes, parent: parent, context: context, spacing: 12)
        }
    }
}

/// A line of a card that opens to what stands under it. Its body starts under the title, so what is inside reads as
/// belonging to it.
struct UiFoldRow<Side: View, Content: View>: View {
    let title: String
    let open: Bool
    var said = ""
    let toggle: () -> Void
    @ViewBuilder let side: Side
    @ViewBuilder let content: Content
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        // Beside the end of the line, letters this large would leave no room for the title.
        let words =
            typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 8))
        VStack(alignment: .leading, spacing: 0) {
            Button {
                withAnimation(reduceMotion ? nil : .easeOut(duration: 0.15)) { toggle() }
            } label: {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Image(lucide: "chevron-right", size: 12).foregroundStyle(MobileStyle.faint)
                        .rotationEffect(.degrees(open ? 90 : 0)).uiOnFirstLine()
                    words {
                        Text(title).fontWeight(.medium).foregroundStyle(MobileStyle.text)
                            .multilineTextAlignment(.leading)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        side.foregroundStyle(MobileStyle.muted)
                    }
                }
                .font(.footnote)
                .padding(.horizontal, UiCardMetrics.padding).padding(.vertical, 8)
                .frame(minHeight: 40).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityValue(
                [open ? String(localized: "Expanded") : String(localized: "Collapsed"), said]
                    .filter { !$0.isEmpty }.joined(separator: ", "))
            if open {
                VStack(alignment: .leading, spacing: 12) { content }
                    .environment(\.uiInset, UiCardMetrics.padding)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.leading, UiCardMetrics.foldIndent).padding(.trailing, UiCardMetrics.padding)
                    .padding(.bottom, 12)
            }
        }
    }
}

/// The rows of a component that reaches the edges, a hairline between two.
struct UiRows<Row: View>: View {
    let nodes: [UiNode]
    @ViewBuilder let row: (UiNode) -> Row

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(nodes.enumerated()), id: \.element.id) { index, node in
                if index > 0 { UiHairline() }
                row(node)
            }
        }
        .uiFlush()
        .accessibilityElement(children: .contain)
    }
}

/// Cells next to each other with a hairline between them. Every cell draws the lines at its top and its start, and the
/// first of each fall outside the grid, so the lines are right however many cells fit on a row.
struct UiCells<Content: View>: View {
    let columns: (CGFloat) -> Int
    @ViewBuilder let content: Content

    init(minimum: CGFloat, @ViewBuilder content: () -> Content) {
        // A layout is also measured without a bound to its width.
        columns = { Int(min($0 / minimum, 1000)) }
        self.content = content()
    }

    init(columns: @escaping (CGFloat) -> Int, @ViewBuilder content: () -> Content) {
        self.columns = columns
        self.content = content()
    }

    var body: some View {
        UiCellsLayout(columns: columns) { content }
            .padding(.top, -1).padding(.leading, -1).clipped()
            .uiFlush()
    }
}

extension View {
    /// One cell of `UiCells`, as tall as its row.
    func uiCell(vertical: CGFloat = 8) -> some View {
        padding(.horizontal, UiCardMetrics.padding).padding(.vertical, vertical)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .overlay(alignment: .top) { MobileStyle.border.frame(height: 1) }
            .overlay(alignment: .leading) { MobileStyle.border.frame(width: 1) }
    }
}

/// Columns of one width that share the row, and rows as tall as their tallest cell.
struct UiCellsLayout: Layout {
    let columns: (CGFloat) -> Int

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.replacingUnspecifiedDimensions(by: CGSize(width: 320, height: 0)).width
        return CGSize(width: width, height: rows(width: width, subviews: subviews).reduce(0, +))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let count = count(width: bounds.width, subviews: subviews)
        let cell = bounds.width / CGFloat(count)
        var y = bounds.minY
        for (row, height) in rows(width: bounds.width, subviews: subviews).enumerated() {
            for column in 0..<count where row * count + column < subviews.count {
                subviews[row * count + column].place(
                    at: CGPoint(x: bounds.minX + CGFloat(column) * cell, y: y),
                    proposal: ProposedViewSize(width: cell, height: height))
            }
            y += height
        }
    }

    private func count(width: CGFloat, subviews: Subviews) -> Int {
        max(1, min(subviews.count, columns(width)))
    }

    private func rows(width: CGFloat, subviews: Subviews) -> [CGFloat] {
        let count = count(width: width, subviews: subviews)
        let cell = ProposedViewSize(width: width / CGFloat(count), height: nil)
        return stride(from: 0, to: subviews.count, by: count).map { start in
            subviews[start..<min(start + count, subviews.count)].map { $0.sizeThatFits(cell).height }.max() ?? 0
        }
    }
}

/// The tones of a tag, as `Pill` has them: the color over a ground of itself.
enum UiPillTone {
    case muted, accent, idle, needsYou, error

    init(_ tone: UiTone) {
        switch tone {
        case .neutral: self = .muted
        case .info: self = .accent
        case .success: self = .idle
        case .warning: self = .needsYou
        case .danger: self = .error
        }
    }

    var text: Color {
        switch self {
        case .muted: MobileStyle.muted
        case .accent: MobileStyle.accent
        case .idle: MobileStyle.statusIdle
        case .needsYou: MobileStyle.statusNeedsYou
        case .error: MobileStyle.statusError
        }
    }

    var ground: Color {
        switch self {
        case .muted: MobileStyle.text.opacity(0.07)
        case .accent: MobileStyle.accent.opacity(0.16)
        case .idle: MobileStyle.statusIdle.opacity(0.15)
        case .needsYou: MobileStyle.statusNeedsYou.opacity(0.15)
        case .error: MobileStyle.statusError.opacity(0.15)
        }
    }
}
