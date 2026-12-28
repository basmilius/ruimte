import RuimtePulsar
import SwiftUI

/// The tabs as wide as their titles, scrolling sideways when they run past the card, over the parts of the open one. A
/// tab that arrives while the block streams is not picked: the one that was open stays open.
struct UiTabsView: View {
    let node: UiNode
    let context: UiRenderContext

    var body: some View {
        let tabs = node.children(of: "Tab")
        let key = "tabs:\(node.id)"
        let picked = context.local.pick(key).flatMap { id in tabs.first { $0.id == id } } ?? tabs.first
        VStack(alignment: .leading, spacing: 0) {
            ScrollView(.horizontal) {
                HStack(spacing: 4) {
                    ForEach(tabs) { tab in
                        let chosen = tab.id == picked?.id
                        Button {
                            context.local.setPick(key, tab.id)
                        } label: {
                            HStack(spacing: 6) {
                                Text(tab.string("title") ?? "").fontWeight(.medium).lineLimit(1)
                                    .foregroundStyle(chosen ? MobileStyle.text : MobileStyle.muted)
                                if let badge = tab.string("badge"), !badge.isEmpty {
                                    Text(badge).foregroundStyle(MobileStyle.muted).monospacedDigit()
                                }
                            }
                            .padding(.horizontal, 10).frame(minHeight: 32)
                            .background(chosen ? MobileStyle.active : .clear, in: Capsule())
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(chosen ? [.isSelected] : [])
                    }
                }
                .padding(.horizontal, 6).padding(.vertical, 5)
            }
            .scrollIndicators(.hidden).scrollBounceBehavior(.basedOnSize, axes: .horizontal)
            .accessibilityElement(children: .contain)
            .accessibilityLabel(String(localized: "Options"))
            UiHairline()
            if let picked {
                UiCardParts(
                    parts: UiPart.of(picked.children, patched: context.layout.patched), parent: "Tab", context: context
                )
                .id(picked.id)
            }
        }
        .uiFlush()
        .sensoryFeedback(.selection, trigger: picked?.id)
    }
}

/// A section arrives as its `open` says. Without it every section arrives open until the person folds one of the set;
/// after that nothing opens by itself.
struct UiSectionsView: View {
    let node: UiNode
    let context: UiRenderContext

    var body: some View {
        // The sections that stood here when a person first folded one, which stay as they are; a later one arrives folded.
        let arrived = context.local.pick("sections:\(node.id)")?.components(separatedBy: "\n")
        UiRows(nodes: node.children.filter { !$0.isText }) { section in
            if section.type == "Section" && section.error == nil {
                UiSectionView(node: section, folded: arrived?.contains(section.id) == false, context: context) {
                    guard arrived == nil else { return }
                    context.local.setPick(
                        "sections:\(node.id)", node.children(of: "Section").map(\.id).joined(separator: "\n"))
                }
            } else {
                UiNodeView(node: section, parent: node.type, context: context).uiPartPadding()
            }
        }
    }
}

/// A fold with its badge as a tag at the end of its line, in the section's tone.
struct UiSectionView: View {
    let node: UiNode
    /// How it stands until a person or its own `open` says otherwise.
    let folded: Bool
    let context: UiRenderContext
    var touch: () -> Void = {}

    var body: some View {
        let key = "section:\(node.id)"
        let open = context.local.flag(key) ?? node.bool("open") ?? !folded
        let badge = node.string("badge") ?? ""
        UiFoldRow(
            title: node.string("title") ?? "", open: open, said: badge.isEmpty ? "" : UiToneStyle.word(node.tone)
        ) {
            touch()
            context.local.setFlag(key, !open)
        } side: {
            if !badge.isEmpty { UiPill(text: badge, tone: node.tone ?? .neutral) }
        } content: {
            UiNodesView(nodes: node.children, parent: "Section", context: context, spacing: 12)
        }
    }
}

/// The width of a block from which it holds more than one column, as the desktop's `@min-[420px]`.
enum UiBlockWidth {
    static let two: CGFloat = 420
}

/// The one component that divides the width: its panes stand side by side, a hairline between them, and stack in a
/// narrow block.
struct UiColumnsView: View {
    let node: UiNode
    let context: UiRenderContext

    var body: some View {
        let panes = node.children(of: "Pane").count
        UiCells(columns: { $0 >= UiBlockWidth.two ? min(3, max(2, panes)) : 1 }) {
            ForEach(node.children.filter { !$0.isText }) { child in
                UiNodeView(node: child, parent: node.type, context: context).uiCell(vertical: 10)
            }
        }
    }
}

/// Stacks its children as a tab does, under a small title where it has one.
struct UiPaneView: View {
    let node: UiNode
    let context: UiRenderContext

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let title = node.string("title"), !title.isEmpty {
                Text(title).font(.caption).foregroundStyle(MobileStyle.muted).accessibilityAddTraits(.isHeader)
            }
            UiNodesView(nodes: node.children, parent: "Pane", context: context, spacing: 8)
        }
        .environment(\.uiInset, UiCardMetrics.padding)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain)
    }
}
