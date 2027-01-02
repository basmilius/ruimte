import RuimtePulsar
import SwiftUI

/// The first line of a card: its Summary, or the name of the one component in it, and what that adds up to at the end.
/// The whole line folds the card, apart from a link or a button in it; the chevron is the control VoiceOver meets.
struct UiBlockHead: View {
    let context: UiRenderContext
    /// Nil when nothing stands under the head.
    let fold: (open: Bool, toggle: () -> Void)?
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        if let fold {
            line(fold: fold).onTapGesture(perform: fold.toggle)
        } else {
            line(fold: nil)
        }
    }

    private func line(fold: (open: Bool, toggle: () -> Void)?) -> some View {
        let layout = context.layout
        // Beside totals this large there is no room for the title.
        let stacked = typeSize.isAccessibilitySize
        let words =
            stacked
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: UiCardMetrics.gap))
        return HStack(alignment: .firstTextBaseline, spacing: UiCardMetrics.gap) {
            if layout.summary == nil, layout.main != nil {
                Image(lucide: layout.icon, size: UiCardMetrics.icon).uiOnFirstLine()
            }
            words {
                if let summary = layout.summary {
                    UiSummaryView(node: summary, context: context)
                } else if let main = layout.main {
                    title(main)
                        .frame(maxWidth: main.type == "Steps" && !stacked ? nil : .infinity, alignment: .leading)
                }
                if let totalled = layout.totalled {
                    UiHeadTotals(node: totalled, context: context, bar: layout.summary == nil).font(.caption)
                }
            }
            if context.streaming { Spinner(size: 12).uiOnFirstLine() }
            if let fold {
                Button(action: fold.toggle) {
                    Image(lucide: fold.open ? "chevron-down" : "chevron-right", size: 12)
                        .foregroundStyle(MobileStyle.faint)
                }
                .buttonStyle(.plain)
                .uiOnFirstLine()
                .accessibilityLabel(layout.name ?? String(localized: "Interactive block"))
                .accessibilityValue(fold.open ? String(localized: "Expanded") : String(localized: "Collapsed"))
            }
        }
        .font(.footnote).foregroundStyle(MobileStyle.muted)
        .padding(.horizontal, UiCardMetrics.padding).padding(.vertical, 10)
        .frame(maxWidth: .infinity, minHeight: 40, alignment: .leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .contain)
    }

    private func title(_ main: UiNode) -> some View {
        let words = Text(UiBlockLayout.title(main))
        return Group {
            if main.type == "Diff" {
                // The change of an older commit has a path as well, though the file may have none to open now.
                Group {
                    if context.host.open != nil, UiLinkState.of(main, context: context).isChip {
                        UiDiffTitle(node: main, context: context, title: words)
                    } else {
                        words.accessibilityAddTraits(.isHeader)
                    }
                }
                // Its own shape has round corners right at the words, which cut into the first and the last letter.
                .contentShape(.contextMenuPreview, RoundedRectangle(cornerRadius: 8).inset(by: -6))
                .contextMenu {
                    let copy = UiLinkFace(main, label: nil).copy
                    Button(copy.title, lucideIcon: "copy") { UIPasteboard.general.string = copy.text }
                }
            } else {
                words.accessibilityAddTraits(.isHeader)
            }
        }
        .fontWeight(.medium).foregroundStyle(MobileStyle.text).lineLimit(1).truncationMode(.middle)
    }
}

/// The name of a changed file at the head of its card, which opens the whole change as its chip would.
private struct UiDiffTitle: View {
    let node: UiNode
    let context: UiRenderContext
    let title: Text
    @State private var reason: String?

    var body: some View {
        Button {
            Task { reason = await UiLinkOpening.open(node, context: context) }
        } label: {
            title.underline(true, color: MobileStyle.faint)
        }
        .buttonStyle(.plain)
        .accessibilityHint(String(localized: "Opens in the project"))
        .uiReason($reason)
    }
}

/// What the one component of a block adds up to. Nothing for a kind without a total.
struct UiHeadTotals: View {
    let node: UiNode
    let context: UiRenderContext
    /// Draws a segment per step beside the count.
    let bar: Bool

    var body: some View {
        switch node.type {
        case "Steps": steps
        case "Changes":
            let changes = node.children(of: "Change")
            if changes.contains(where: { $0.number("added") != nil || $0.number("removed") != nil }) {
                ChatLineCounts(added: sum(changes, "added"), deleted: sum(changes, "removed")).fixedSize()
            }
        case "Diff":
            if let counts = UiOpenDiff.counts(context.model.diffs[node.id]) {
                ChatLineCounts(added: counts.added, deleted: counts.removed).fixedSize()
            }
        case "Checks":
            let checks = node.children(of: "Check")
            let done = checks.count { $0.bool("done") == true }
            words([
                done > 0 ? String(localized: "blocks.checks.done %lld", defaultValue: "\(done) done") : "",
                done < checks.count ? String(localized: "\(checks.count - done) not done") : "",
            ])
        case "Findings":
            // What moved on and what still needs an answer; the others are only counted by the title.
            let states = node.children(of: "Finding").compactMap { $0.string("state") }
            let fixed = states.count { $0 == "fixed" }
            let unexplained = states.count { $0 == "unexplained" }
            words([
                fixed > 0 ? String(localized: "\(fixed) fixed") : "",
                unexplained > 0 ? String(localized: "\(unexplained) unexplained") : "",
            ])
        case "Shifts": UiShiftsLegend(node: node)
        default: EmptyView()
        }
    }

    @ViewBuilder private func words(_ parts: [String]) -> some View {
        let said = parts.filter { !$0.isEmpty }.joined(separator: ", ")
        if !said.isEmpty { Text(said).lineLimit(1) }
    }

    private func sum(_ nodes: [UiNode], _ key: String) -> Int {
        Int(nodes.reduce(0) { $0 + ($1.number(key) ?? 0) })
    }

    private var steps: some View {
        let states = node.children(of: "Step").map { UiStepState($0) }
        let done = states.count { $0 == .done }
        return HStack(spacing: 12) {
            if bar {
                HStack(spacing: 2) {
                    ForEach(Array(states.enumerated()), id: \.offset) { _, state in
                        Capsule().fill(state.segment).frame(height: 3)
                    }
                }
                .frame(minWidth: 48, maxWidth: .infinity).accessibilityHidden(true)
            } else {
                Spacer(minLength: 0)
            }
            Text("\(UiFormat.number(Double(done))) of \(UiFormat.number(Double(states.count)))").monospacedDigit()
                .fixedSize()
        }
        .frame(maxWidth: bar ? .infinity : nil)
    }
}
