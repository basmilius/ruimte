import SwiftUI

struct UiChangesView: View {
    let node: UiNode
    let context: UiRenderContext

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(node.children.filter { !$0.isText }) { child in
                UiNodeView(node: child, parent: node.type, context: context)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, 4)
        .uiFlush()
        .accessibilityElement(children: .contain)
        .accessibilityLabel(String(localized: "\(node.children(of: "Change").count) changed files"))
    }
}

/// One changed file as a row that opens its diff the way a Diff chip does, once the machine says it can. Until then,
/// and for a file it cannot open, the row is text with the reason a tap away. The note stands under the row,
/// outside the button, since its prose may hold a link of its own.
struct UiChangeView: View {
    let node: UiNode
    let context: UiRenderContext
    @State private var reason: String?

    var body: some View {
        let path = node.string("path") ?? ""
        let added = node.number("added").flatMap { Int(exactly: $0) }
        let removed = node.number("removed").flatMap { Int(exactly: $0) }
        let state = node.string("state").flatMap(Self.word)
        let link = UiLinkState.of(node, context: context)
        let openable = link.isChip && context.host.open != nil
        VStack(alignment: .leading, spacing: 0) {
            Button {
                if openable {
                    Task { reason = await UiLinkOpening.open(node, context: context) }
                } else {
                    reason = link.reason
                }
            } label: {
                row(path: path, state: state, added: added, removed: removed, plain: link.reason != nil)
            }
            .buttonStyle(.plain)
            // Not disabled, which would dim every row until the machine checked it.
            .allowsHitTesting(openable || link.reason != nil)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Self.said(path: path, state: state, added: added, removed: removed))
            .accessibilityHint(openable ? String(localized: "Opens in the project") : link.reason ?? "")
            .accessibilityAddTraits(openable ? .isLink : [])
            if !node.label.isEmpty {
                UiNodesView(nodes: node.children, parent: node.type, context: context)
                    .font(.caption).foregroundStyle(MobileStyle.muted)
                    .padding(.horizontal, UiCardMetrics.padding).padding(.bottom, 6)
            }
        }
        .uiReason($reason)
    }

    private func row(path: String, state: String?, added: Int?, removed: Int?, plain: Bool) -> some View {
        HStack(spacing: 10) {
            Text(path).font(.system(.caption, design: .monospaced))
                .foregroundStyle(plain ? MobileStyle.muted : MobileStyle.text)
                .lineLimit(1).truncationMode(.middle)
                .frame(maxWidth: .infinity, alignment: .leading)
            // Only a file that is not simply changed says so.
            if let state, node.string("state") != "modified" { UiPill(text: state, pill: .muted).fixedSize() }
            if added != nil || removed != nil {
                Text(verbatim: "+" + UiFormat.number(Double(added ?? 0))).foregroundStyle(MobileStyle.positive)
                    .fixedSize()
                Text(verbatim: "-" + UiFormat.number(Double(removed ?? 0))).foregroundStyle(MobileStyle.statusError)
                    .fixedSize()
            }
        }
        .font(.caption).monospacedDigit()
        .padding(.horizontal, UiCardMetrics.padding).frame(minHeight: 36).contentShape(Rectangle())
    }

    private static func said(path: String, state: String?, added: Int?, removed: Int?) -> String {
        var parts = [path]
        if let state { parts.append(state) }
        if let added { parts.append(String(localized: "\(added) lines added")) }
        if let removed { parts.append(String(localized: "\(removed) lines removed")) }
        return parts.joined(separator: ", ")
    }

    private static func word(_ state: String) -> String? {
        switch state {
        case "added": String(localized: "New")
        case "modified": String(localized: "Changed")
        case "deleted": String(localized: "Deleted")
        case "renamed": String(localized: "Renamed")
        default: nil
        }
    }
}
