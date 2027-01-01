import SwiftUI

/// One line per option, of which the recommended one stands open.
struct UiAlternativesView: View {
    let node: UiNode
    let context: UiRenderContext

    var body: some View {
        let options = node.children(of: "Alternative")
        let advised = options.contains { $0.bool("recommended") == true }
        UiRows(nodes: node.children.filter { !$0.isText }) { child in
            if child.type == "Alternative" && child.error == nil {
                UiAlternativeView(node: child, advised: advised, context: context)
            } else {
                UiNodeView(node: child, parent: node.type, context: context).uiPartPadding()
            }
        }
        .accessibilityLabel(String(localized: "\(options.count) options"))
    }
}

/// It only shows: a person chooses with a Choice under it. How many points speak for and against stands in its line, so
/// the options compare while they are closed. Without a recommended one they all arrive open.
struct UiAlternativeView: View {
    let node: UiNode
    /// Whether one of the set is recommended.
    let advised: Bool
    let context: UiRenderContext
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let key = "alternative:\(node.id)"
        let recommended = node.bool("recommended") == true
        let open = context.local.flag(key) ?? (recommended || !advised)
        let pros = node.children(of: "Pro").count
        let cons = node.children(of: "Con").count
        let tally = [
            pros > 0 ? String(localized: "\(pros) for") : "", cons > 0 ? String(localized: "\(cons) against") : "",
        ].filter { !$0.isEmpty }.joined(separator: ", ")
        UiFoldRow(title: node.string("title") ?? "", open: open) {
            context.local.setFlag(key, !open)
        } side: {
            let parts = Group {
                if recommended { UiPill(text: String(localized: "Recommended"), pill: .accent) }
                if !tally.isEmpty { Text(tally).font(.caption) }
            }
            if typeSize.isAccessibilitySize {
                UiFlowLayout(spacing: 8) { parts }
            } else {
                HStack(alignment: .firstTextBaseline, spacing: 8) { parts }.fixedSize()
            }
        } content: {
            UiNodesView(nodes: node.children, parent: node.type, context: context, spacing: 4)
                .foregroundStyle(MobileStyle.muted)
        }
    }
}

/// A point for or against an Alternative. The sign says which, and VoiceOver hears it as a word.
struct UiPointView: View {
    let node: UiNode
    let context: UiRenderContext

    var body: some View {
        let pro = node.type == "Pro"
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Image(lucide: pro ? "plus" : "minus", size: 12)
                .foregroundStyle(pro ? MobileStyle.positive : MobileStyle.statusError).uiOnFirstLine()
                .accessibilityLabel(pro ? String(localized: "For:") : String(localized: "Against:"))
            UiNodesView(nodes: node.children, parent: node.type, context: context)
                .foregroundStyle(MobileStyle.text)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
    }
}
