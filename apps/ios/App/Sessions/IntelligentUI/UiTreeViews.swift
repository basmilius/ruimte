import SwiftUI

private enum UiTreeRow {
    /// Lower than the 44 points a lone control gets, so a tree of thirty files stays one screen.
    static let height: CGFloat = 32
    static let indent: CGFloat = 16
}

struct UiTreeView: View {
    let node: UiNode
    let context: UiRenderContext

    var body: some View {
        UiNodesView(nodes: node.children, parent: node.type, context: context, spacing: 0)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .contain)
            .accessibilityLabel(String(localized: "Tree"))
    }
}

/// Open unless it arrives closed; what a person folds stays folded while the block is kept.
struct UiBranchView: View {
    let node: UiNode
    let context: UiRenderContext
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let key = "branch:\(node.id)"
        let open = context.local.flag(key) ?? (node.bool("open") != false)
        VStack(alignment: .leading, spacing: 0) {
            Button {
                withAnimation(reduceMotion ? nil : .easeOut(duration: 0.15)) { context.local.setFlag(key, !open) }
            } label: {
                HStack(spacing: 8) {
                    Image(lucide: "chevron-right", size: 12).foregroundStyle(MobileStyle.faint)
                        .rotationEffect(.degrees(open ? 90 : 0)).accessibilityHidden(true)
                    Image(lucide: open ? "folder-open" : "folder", size: 14).foregroundStyle(MobileStyle.muted)
                        .accessibilityHidden(true)
                    Text(node.string("label") ?? "").foregroundStyle(MobileStyle.text)
                        .lineLimit(1).truncationMode(.middle)
                    Spacer(minLength: 0)
                }
                .frame(minHeight: UiTreeRow.height).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityValue(open ? String(localized: "Expanded") : String(localized: "Collapsed"))
            if open {
                UiNodesView(nodes: node.children, parent: node.type, context: context, spacing: 0)
                    .padding(.leading, UiTreeRow.indent)
            }
        }
    }
}

/// Named by its children, or by its file without them. With a path the machine can open, the row opens it as a File
/// link does; one it cannot stays the same text, since a tree shows a structure before it links. The tone colors the
/// detail, which says what is up with the leaf, and the name only where there is none.
struct UiLeafView: View {
    let node: UiNode
    let context: UiRenderContext
    @State private var reason: String?

    var body: some View {
        let path = node.string("path")
        let openable = path != nil && context.host.open != nil && UiLinkState.of(node, context: context).isChip
        Group {
            if openable {
                Button {
                    Task { reason = await UiLinkOpening.open(node, context: context) }
                } label: {
                    row(path: path).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityHint(String(localized: "Opens in the project"))
            } else {
                row(path: path)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityValue(UiToneStyle.word(node.tone))
        .uiReason($reason)
    }

    private func row(path: String?) -> some View {
        let written = node.label
        let detail = node.string("detail") ?? ""
        return HStack(spacing: 8) {
            Group {
                if path == nil {
                    Circle().fill(MobileStyle.faint).frame(width: 4, height: 4)
                } else {
                    Image(lucide: "file", size: 14).foregroundStyle(MobileStyle.muted)
                }
            }
            .frame(width: 14, height: 14).accessibilityHidden(true)
            Text(written.isEmpty ? path.map(UiFormat.baseName) ?? "" : written)
                .foregroundStyle(
                    detail.isEmpty ? node.tone.map(UiToneStyle.color) ?? MobileStyle.text : MobileStyle.text
                )
                .lineLimit(1).truncationMode(.middle)
            if !detail.isEmpty {
                Text(detail).foregroundStyle(UiToneStyle.color(node.tone ?? .neutral)).lineLimit(1)
            }
            Spacer(minLength: 0)
        }
        // In line with the folders beside it, past their chevron.
        .padding(.leading, 20).frame(minHeight: UiTreeRow.height)
    }
}
