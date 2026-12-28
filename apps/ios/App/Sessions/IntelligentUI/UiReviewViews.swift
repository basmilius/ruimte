import SwiftUI

/// What was not checked stands in sight and on top, since that is what is left for the person; what was checked is a
/// count that opens. With nothing left the list itself is what there is to see.
struct UiChecksView: View {
    let node: UiNode
    let context: UiRenderContext

    var body: some View {
        let done = node.children(of: "Check").filter { $0.bool("done") == true }
        // A child that could not be drawn as a check stands with the open ones, in sight.
        let left = node.children.filter { child in !child.isText && !done.contains { $0.id == child.id } }
        VStack(alignment: .leading, spacing: 0) {
            if left.isEmpty {
                list(done).uiPartPadding()
            } else {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Not done", comment: "Over the checks of a reply that were not done").font(.caption)
                        .foregroundStyle(MobileStyle.muted)
                    list(left)
                }
                .uiPartPadding()
                if !done.isEmpty {
                    let key = "checks:\(node.id)"
                    let open = context.local.flag(key) == true
                    UiHairline()
                    UiFoldRow(
                        title: String(localized: "blocks.checks.done %lld", defaultValue: "\(done.count) done"),
                        open: open
                    ) {
                        context.local.setFlag(key, !open)
                    } side: {
                    } content: {
                        list(done)
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .uiFlush()
        .accessibilityElement(children: .contain)
    }

    private func list(_ checks: [UiNode]) -> some View {
        UiNodesView(nodes: checks, parent: node.type, context: context, spacing: UiCardMetrics.rowGap)
    }
}

struct UiCheckView: View {
    let node: UiNode
    let context: UiRenderContext

    var body: some View {
        let done = node.bool("done") == true
        HStack(alignment: .firstTextBaseline, spacing: UiCardMetrics.gap) {
            Image(lucide: done ? "check" : "circle-minus", size: UiCardMetrics.icon)
                .foregroundStyle(done ? MobileStyle.faint : MobileStyle.statusNeedsYou).uiOnFirstLine()
                .accessibilityLabel(done ? String(localized: "Done:") : String(localized: "Not done:"))
            VStack(alignment: .leading, spacing: 0) {
                UiNodesView(nodes: node.children, parent: node.type, context: context)
                    .foregroundStyle(MobileStyle.text)
                if let detail = node.string("detail"), !detail.isEmpty {
                    Text(detail).font(.caption).foregroundStyle(MobileStyle.muted)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
    }
}

struct UiFindingsView: View {
    let node: UiNode
    let context: UiRenderContext

    var body: some View {
        UiRows(nodes: node.children.filter { !$0.isText }) { child in
            if child.type == "Finding" && child.error == nil {
                UiNodeView(node: child, parent: node.type, context: context)
            } else {
                UiNodeView(node: child, parent: node.type, context: context).uiPartPadding()
            }
        }
    }
}

/// One line per finding; what it is, what solves it, where it is and how much work that takes stand inside.
struct UiFindingView: View {
    let node: UiNode
    let context: UiRenderContext

    var body: some View {
        let key = "finding:\(node.id)"
        let open = context.local.flag(key) ?? (node.bool("open") == true)
        UiFoldRow(title: node.string("title") ?? "", open: open) {
            context.local.setFlag(key, !open)
        } side: {
            if let state = node.string("state").flatMap(Self.state) { UiPill(text: state.word, pill: state.tone) }
        } content: {
            if !node.label.isEmpty {
                UiNodesView(nodes: node.children, parent: node.type, context: context)
                    .foregroundStyle(MobileStyle.muted)
            }
            let fix = node.string("fix") ?? ""
            let path = node.string("path") ?? ""
            let size = node.string("size") ?? ""
            if !(fix + path + size).isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    if !fix.isEmpty { fact(String(localized: "Fix")) { Text(fix) } }
                    if !path.isEmpty {
                        fact(String(localized: "Where")) { UiLinkChip(node: node, context: context) }
                    }
                    if !size.isEmpty { fact(String(localized: "Size")) { Text(size) } }
                }
            }
        }
    }

    private func fact(_ name: String, @ViewBuilder value: () -> some View) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text(name).foregroundStyle(MobileStyle.muted).frame(width: 72, alignment: .leading)
            value().foregroundStyle(MobileStyle.text).frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
    }

    /// Yellow is what still needs an answer; a finding that is only known, or left as it is, stays gray.
    private static func state(_ state: String) -> (word: String, tone: UiPillTone)? {
        switch state {
        case "confirmed": (String(localized: "Confirmed"), .muted)
        case "unexplained": (String(localized: "Unexplained"), .needsYou)
        case "accepted": (String(localized: "Left as is"), .muted)
        case "fixed": (String(localized: "Fixed"), .idle)
        default: nil
        }
    }
}
