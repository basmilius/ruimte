import SwiftUI

/// How something works, as numbered hops on one rail.
struct UiFlowView: View {
    let node: UiNode
    let context: UiRenderContext

    var body: some View {
        let hops = node.children(of: "Hop")
        let timed = hops.contains { !($0.string("at") ?? "").isEmpty }
        let children = node.children.filter { !$0.isText }
        VStack(alignment: .leading, spacing: 0) {
            ForEach(children) { child in
                if let place = hops.firstIndex(where: { $0.id == child.id }) {
                    UiHopView(
                        node: child, context: context, number: place + 1, timed: timed,
                        last: child.id == children.last?.id)
                } else {
                    UiNodeView(node: child, parent: node.type, context: context).padding(.bottom, 12)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain)
    }
}

/// A hop beside its number: when it happens at the left, what it does, and the way it goes otherwise behind a fork.
struct UiHopView: View {
    let node: UiNode
    let context: UiRenderContext
    var number = 1
    /// Whether any hop has a time, which gives every one of them the column for it.
    var timed = false
    var last = true

    @ScaledMetric(relativeTo: .footnote) private var badge: CGFloat = 20

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            if timed {
                Text(node.string("at") ?? "").foregroundStyle(MobileStyle.muted).monospacedDigit()
                    .multilineTextAlignment(.trailing).frame(width: 56, alignment: .trailing)
            }
            VStack(spacing: 4) {
                Text(UiFormat.number(Double(number))).font(.caption.weight(.medium)).monospacedDigit()
                    .foregroundStyle(MobileStyle.text)
                    .padding(.horizontal, 4).frame(minWidth: badge, minHeight: badge)
                    .background(MobileStyle.text.opacity(0.08), in: Capsule())
                if !last { MobileStyle.border.frame(width: 1).frame(maxHeight: .infinity).padding(.bottom, 4) }
            }
            VStack(alignment: .leading, spacing: 2) {
                UiNodesView(nodes: node.children, parent: node.type, context: context)
                    .fontWeight(.medium).foregroundStyle(MobileStyle.text)
                if let detail = node.string("detail"), !detail.isEmpty {
                    Text(detail).foregroundStyle(MobileStyle.muted)
                }
                if let aside = node.string("aside"), !aside.isEmpty {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Image(lucide: "split", size: 12).rotationEffect(.degrees(90))
                            .foregroundStyle(MobileStyle.muted).uiOnFirstLine().accessibilityHidden(true)
                        Text(aside).foregroundStyle(MobileStyle.text)
                    }
                    .padding(.top, 2)
                }
            }
            .padding(.top, 1).padding(.bottom, last ? 0 : 14)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        // The rail takes the height of the words, not all the height it is offered.
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityElement(children: .combine)
    }
}

/// Which bar is which, and the unit both are in.
struct UiShiftsLegend: View {
    let node: UiNode

    var body: some View {
        let after = named("afterLabel", String(localized: "after", comment: "The bar with the value after a change"))
        let unit = node.string("unit") ?? ""
        UiFlowLayout(spacing: 10) {
            mark(
                MobileStyle.faint,
                named("beforeLabel", String(localized: "before", comment: "The bar with the value before a change")))
            mark(MobileStyle.accent, unit.isEmpty ? after : "\(after), \(unit)")
        }
        .font(.caption).foregroundStyle(MobileStyle.muted)
    }

    private func named(_ key: String, _ fallback: String) -> String {
        node.string(key).flatMap { $0.isEmpty ? nil : $0 } ?? fallback
    }

    private func mark(_ color: Color, _ words: String) -> some View {
        HStack(spacing: 6) {
            RoundedRectangle(cornerRadius: 2).fill(color).frame(width: 8, height: 8)
            Text(words)
        }
    }
}

/// Values before and after a change. The head of the block has the legend where the pairs are all it shows.
struct UiShiftsView: View {
    let node: UiNode
    let context: UiRenderContext

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if context.layout.totalled?.id != node.id { UiShiftsLegend(node: node) }
            UiNodesView(nodes: node.children, parent: node.type, context: context, spacing: 14)
        }
        .accessibilityElement(children: .contain)
    }
}

/// The longer of the two bars fills its row, so a pair compares within itself: a list may hold a second next to an hour.
struct UiShiftView: View {
    let node: UiNode
    let context: UiRenderContext

    var body: some View {
        let before = node.number("before") ?? 0
        let after = node.number("after") ?? 0
        let most = max(before, after)
        let detail = node.string("detail") ?? ""
        let change = node.string("change") ?? ""
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                VStack(alignment: .leading, spacing: 0) {
                    UiNodesView(nodes: node.children, parent: node.type, context: context)
                        .fontWeight(.medium).foregroundStyle(MobileStyle.text)
                    if !detail.isEmpty { Text(detail).font(.caption).foregroundStyle(MobileStyle.muted) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                if !change.isEmpty {
                    Text(change).fontWeight(.medium).foregroundStyle(UiToneStyle.color(node.tone ?? .neutral))
                }
            }
            // One column for both numbers, or the longer one would shorten its own bar.
            Grid(horizontalSpacing: 12, verticalSpacing: 4) {
                bar(before, of: most, color: MobileStyle.faint, ink: MobileStyle.muted)
                bar(after, of: most, color: MobileStyle.accent, ink: MobileStyle.text)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(
            [
                node.label, String(localized: "from \(UiFormat.number(before)) to \(UiFormat.number(after))"), detail,
                change,
            ].filter { !$0.isEmpty }.joined(separator: ", "))
    }

    private func bar(_ value: Double, of most: Double, color: Color, ink: Color) -> some View {
        GridRow {
            GeometryReader { geometry in
                Capsule().fill(color).frame(width: most > 0 ? geometry.size.width * max(0.005, value / most) : 0)
            }
            .frame(height: 6)
            Text(UiFormat.number(value)).foregroundStyle(ink).monospacedDigit()
                .fixedSize().frame(minWidth: 48, alignment: .trailing).gridColumnAlignment(.trailing)
        }
    }
}
