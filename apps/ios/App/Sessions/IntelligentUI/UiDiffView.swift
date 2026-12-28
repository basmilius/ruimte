import SwiftUI

/// A changed file as a chip. With `open` it shows the change itself once the machine read it from git: the chip
/// waits beside a spinner until then, and stays text with the reason where the machine would not read it. A machine
/// that reads no diffs, a block that still streams and a Diff past the few a block may open leave the chip as it is.
struct UiDiffView: View {
    let node: UiNode
    let context: UiRenderContext
    @State private var contentHeight: CGFloat = 0
    @State private var reason: String?

    /// The tallest the patch stands in its card, past which it scrolls.
    private static let tallest: CGFloat = 320

    var body: some View {
        switch UiOpenDiff.of(wanted: context.openDiffs.contains(node.id), reading: context.model.diffs[node.id]) {
        case .chip: UiLinkRow(node: node, context: context)
        case .reading: UiLinkRow(node: node, context: context, reading: true)
        case .refused(let reason): UiLinkRow(node: node, context: context, refused: reason)
        case .patch(let patch, let partial): change(patch, partial: partial)
        }
    }

    private func change(_ patch: String, partial: Bool) -> some View {
        let openable = context.host.open != nil && UiLinkState.of(node, context: context).isChip
        // A card that is only this change names the file and counts its lines in its own head.
        let counted = context.layout.totalled?.id == node.id
        let named = counted && context.layout.summary == nil
        return VStack(alignment: .leading, spacing: 0) {
            if !named || !node.children.isEmpty {
                HStack(alignment: .firstTextBaseline, spacing: 12) {
                    Group {
                        if named {
                            UiNodesView(nodes: node.children, parent: node.type, context: context)
                                .foregroundStyle(MobileStyle.muted)
                        } else {
                            UiLinkRow(node: node, context: context)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    if !counted, let counts = UiOpenDiff.counts(context.model.diffs[node.id]) {
                        ChatLineCounts(added: counts.added, deleted: counts.removed).font(.caption).fixedSize()
                    }
                }
                .padding(.horizontal, UiCardMetrics.padding).padding(.vertical, named ? 10 : 4)
                UiHairline()
            }
            if patch.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                Text("No changes").foregroundStyle(MobileStyle.muted).uiPartPadding()
            } else {
                ScrollView(.vertical) {
                    ChatDiffView(diff: patch)
                        .onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { contentHeight = $0 }
                }
                .scrollBounceBehavior(.basedOnSize, axes: .vertical)
                .frame(height: min(Self.tallest, max(36, contentHeight)))
                .clipped()
            }
            if partial {
                UiHairline()
                UiFlowLayout(spacing: 8) {
                    Text("Only the first lines are shown.").font(.caption).foregroundStyle(MobileStyle.muted)
                    if openable {
                        Button(String(localized: "Open the whole diff")) {
                            Task { reason = await UiLinkOpening.open(node, context: context) }
                        }
                        .buttonStyle(.mobileCapsuleSmall)
                        .frame(minHeight: 44)
                    }
                }
                .padding(.horizontal, UiCardMetrics.padding)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .uiFlush()
        .accessibilityElement(children: .contain)
        .accessibilityLabel(String(localized: "Changes in \(node.string("path") ?? "")"))
        .uiReason($reason)
    }
}
