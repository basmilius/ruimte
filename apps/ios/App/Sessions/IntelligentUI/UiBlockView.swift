import RuimteIntelligentUI
import RuimtePulsar
import SwiftUI
import UIKit

/// One view of a block, since the model is shared with every other place that shows the chat.
private final class UiBlockViewer {}

/// One block of a reply as a card: its Summary is the head, a hairline divides the parts and the choices are its foot.
/// Words, links and pictures alone stand in the reply without a card. The model is the block's: the view only draws what
/// it evaluated, changes inputs and sends a choice through it, and tells it when the card is on screen.
struct UiBlockView: View {
    let model: UiBlockModel
    /// Chat, item and block, which keys what a person opened here (a tab, a folded section).
    let localKey: String
    let flash: UUID?
    /// Whether the block draws the card around it. On Home it stands in a card that is there already.
    let framed: Bool
    /// Whether the reply it stands in still comes in.
    let isArriving: Bool
    @State private var highlighted = false
    @AccessibilityFocusState private var focused: Bool
    @Environment(\.uiHost) private var host
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.chatRowIsAway) private var rowIsAway
    /// A view that disappeared, such as under a page, may still hear of the scene and the connection.
    @State private var onScreen = false
    @State private var viewer = UiBlockViewer()
    @State private var floor: CGFloat = 0
    @State private var streamed: Bool

    init(
        model: UiBlockModel, localKey: String, flash: UUID? = nil, framed: Bool = true, isArriving: Bool = false
    ) {
        self.model = model
        self.localKey = localKey
        self.flash = flash
        self.framed = framed
        self.isArriving = isArriving
        _streamed = State(initialValue: !model.complete)
    }

    var body: some View {
        let nodes = UiNode.list(model.nodes)
        // Only a finished block can fail; until then a part that cannot be read may be half of one that can.
        let unfinished = !model.isCurrent || (isArriving && !model.complete)
        let shownAsText =
            unfinished
            ? nil
            : UiBlockText.of(
                block: model.block, evaluated: nodes, diagnostics: model.diagnostics, error: model.error)
        let wantedDiffs = openDiffs(nodes)
        let patched = Set(wantedDiffs.filter { model.diffs[$0]?["state"] == .string("patch") })
        let layout = UiBlockLayout(nodes, patched: patched)
        let context = UiRenderContext(
            model: model, local: UiBlockLocal.shared(localKey), host: host,
            written: UiCatalog.writtenTexts(model.block["nodes"]?.arrayValue ?? []), layout: layout,
            catalogVersion: model.block["catalogVersion"]?.numberValue.map { Int($0) },
            openDiffs: Set(wantedDiffs))
        // Words, links and pictures alone need no card around them.
        let loose = framed && shownAsText == nil && layout.loose
        let folded = context.local.flag(Self.foldKey) == true
        VStack(alignment: .leading, spacing: 0) {
            content(nodes, shownAsText: shownAsText, context: context)
                .animation(reduceMotion ? nil : .easeOut(duration: 0.16), value: nodes.map(\.id))
            UiBlockFooter(context: context, nodes: nodes, shownAsText: shownAsText, framed: !loose)
        }
        .environment(\.uiUnfinished, unfinished)
        .frame(
            maxWidth: .infinity, minHeight: context.streaming && !loose && !folded ? max(44, floor) : nil,
            alignment: .topLeading
        )
        .onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { height in
            if !model.complete && !folded { floor = max(floor, height) }
        }
        .modifier(UiBlockFrame(framed: framed && !loose))
        .background {
            RoundedRectangle(cornerRadius: ChatLineMetrics.cardRadius)
                .fill(MobileStyle.accent.opacity(highlighted ? 0.18 : 0))
                .animation(.easeOut(duration: highlighted ? 0 : 1.6), value: highlighted)
        }
        .background(UiBlockRevealMarker(flash: flash))
        .accessibilityFocused($focused)
        .task(id: flash) {
            guard flash != nil else { return }
            highlighted = true
            focused = true
            do { try await Task.sleep(for: .seconds(1.6)) } catch {
                highlighted = false
                return
            }
            highlighted = false
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(layout.name ?? String(localized: "Interactive block"))
        .onAppear {
            onScreen = true
            activate()
        }
        .onDisappear {
            onScreen = false
            model.leave(viewer: viewer)
        }
        .onChange(of: scenePhase) { activate() }
        .onChange(of: rowIsAway) { activate() }
        .onChange(of: host.connected) { activate() }
        .onChange(of: model.complete) { _, complete in
            activate()
            guard complete else { return }
            withAnimation(reduceMotion ? nil : .easeOut(duration: 0.2)) { floor = 0 }
            if streamed, nodes.contains(where: Self.holdsChoices) {
                AccessibilityNotification.Announcement(String(localized: "Choices are ready")).post()
            }
            streamed = false
        }
        .task(latest: linkCheck(nodes)) { await checkLinks(nodes) }
        .task(latest: diffCheck(nodes)) { await readDiffs(nodes) }
    }

    private func activate() {
        model.setActive(
            visible: onScreen && !rowIsAway && scenePhase == .active, connected: host.connected, viewer: viewer)
    }

    /// What stands under the head, or in its place for a block without one.
    @ViewBuilder private func content(
        _ nodes: [UiNode], shownAsText: UiBlockText?, context: UiRenderContext
    ) -> some View {
        let layout = context.layout
        let whole = shownAsText != nil
        if framed && !whole && layout.loose {
            UiLooseParts(parts: layout.parts, context: context)
        } else {
            let headed = !whole && layout.headed
            let waiting = !whole && (context.streaming || !model.isCurrent) && layout.parts.isEmpty
            let below = whole || waiting || !layout.parts.isEmpty
            let open = context.local.flag(Self.foldKey) != true
            VStack(alignment: .leading, spacing: 0) {
                if headed {
                    UiBlockHead(
                        context: context,
                        fold: below
                            ? (
                                open,
                                {
                                    withAnimation(reduceMotion ? nil : .easeOut(duration: 0.15)) {
                                        context.local.setFlag(Self.foldKey, open)
                                    }
                                }
                            ) : nil)
                }
                if below && (open || !headed) {
                    if headed { UiHairline() }
                    if whole {
                        MarkdownMessage(text: model.block["fallback"]?.stringValue ?? "").uiPartPadding()
                    } else if waiting {
                        UiSkeleton().uiPartPadding()
                    } else {
                        UiCardParts(parts: layout.parts, parent: UiNodesView.block, context: context)
                    }
                }
            }
            .font(.footnote)
        }
    }

    private static let foldKey = "$fold"

    private static func holdsChoices(_ node: UiNode) -> Bool {
        node.type == "Choices" || node.children.contains(where: holdsChoices)
    }

    /// The links a final block has to ask for, such as after an input changed what one points to.
    private func linkCheck(_ nodes: [UiNode]) -> [String] {
        guard model.complete, model.isCurrent, host.connected, host.open != nil else { return [] }
        var ids: [String] = []
        func visit(_ nodes: [UiNode]) {
            for node in nodes where node.error == nil && node.complete {
                if UiCatalog.hasLinkTarget(node), model.asksLink(node.id) { ids.append(node.id) }
                visit(node.children)
            }
        }
        visit(nodes)
        return Array(ids.prefix(64))
    }

    /// Asks the daemon whether each link is a chip, so a link reads right before anyone taps it; the daemon checks
    /// again at the tap.
    private func checkLinks(_ nodes: [UiNode]) async {
        await model.checkLinks { linkCheck(nodes) }
    }

    /// The open Diffs a final block shows the change of, on a machine that reads diffs.
    private func openDiffs(_ nodes: [UiNode]) -> [String] {
        model.complete && model.isCurrent && host.readsDiffs ? UiOpenDiff.wanted(nodes) : []
    }

    private func diffCheck(_ nodes: [UiNode]) -> [String] {
        host.connected ? openDiffs(nodes).filter { model.diffs[$0] == nil } : []
    }

    /// The agent writes only the path, so what a Diff shows is what git holds and never what a model copied.
    private func readDiffs(_ nodes: [UiNode]) async {
        for id in diffCheck(nodes) {
            guard !Task.isCancelled else { return }
            await model.readDiff(nodeID: id)
        }
    }
}

private struct UiBlockFrame: ViewModifier {
    let framed: Bool

    func body(content: Content) -> some View {
        if framed { content.modifier(ChatCardFrame()) } else { content }
    }
}

/// The children of one parent. A run of text and inline nodes becomes one paragraph; everything else stands as a
/// row of its own, each node on its own so one that cannot be drawn leaves its siblings alone.
struct UiNodesView: View {
    static let block = "$block"
    let nodes: [UiNode]
    let parent: String
    let context: UiRenderContext
    var spacing: CGFloat = 10
    /// Runs into the first text, as the first words of it.
    var lead: String?

    var body: some View {
        VStack(alignment: .leading, spacing: spacing) {
            ForEach(groups, id: \.id) { group in
                switch group {
                case .run(let run):
                    UiInlineRun(
                        nodes: run, parent: parent, context: context,
                        lead: group.id == groups.first?.id ? lead : nil)
                case .node(let node):
                    UiNodeView(node: node, parent: parent, context: context).transition(UiMotion.arrival)
                }
            }
        }
    }

    private enum Group {
        case run([UiNode])
        case node(UiNode)

        var id: String {
            switch self {
            case .run(let nodes): "run:" + (nodes.first?.id ?? "")
            case .node(let node): node.id
            }
        }
    }

    private var groups: [Group] {
        var output: [Group] = []
        var run: [UiNode] = []
        // Without words to run into, the lead stands on a line of its own.
        let first = nodes.first { !$0.isBlankText }
        if lead != nil, first.map({ !UiCatalog.isInline($0) }) ?? true { output.append(.run([])) }
        func close() {
            if run.contains(where: { !$0.isBlankText }) { output.append(.run(run)) }
            run = []
        }
        for node in nodes {
            if UiCatalog.isInline(node) {
                run.append(node)
            } else {
                close()
                output.append(.node(node))
            }
        }
        close()
        return output
    }
}

enum UiMotion {
    /// A node comes in with its opacity and 2 points up, without a stagger: it happens often.
    static var arrival: AnyTransition { AnyTransition.opacity.combined(with: .offset(y: 2)) }
}

extension EnvironmentValues {
    /// Set inside a node a failed read dimmed, so a stale node within it does not dim twice.
    @Entry fileprivate var uiDimmed = false
    /// Whether the block is still written or read, in which nothing has failed yet.
    @Entry var uiUnfinished = false
}

/// A node whose live read failed dims its last value until a read succeeds, as the desktop's `chat-ui-stale`.
private struct UiLiveDim: ViewModifier {
    let stale: Bool
    @Environment(\.uiDimmed) private var dimmed

    func body(content: Content) -> some View {
        content
            .opacity(stale && !dimmed ? 0.5 : 1)
            .animation(.easeOut(duration: 0.16), value: stale)
            .environment(\.uiDimmed, dimmed || stale)
    }
}

/// A value a live read changed takes the accent once and settles back to `base` in 800 ms, not under Reduce Motion.
struct UiLit: ViewModifier {
    /// The read that lit the value, from `UiBlockModel.lit`; nil while no read changed it.
    let read: Int?
    let base: Color
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var glowing = false

    func body(content: Content) -> some View {
        content
            .foregroundStyle(glowing ? MobileStyle.accent : base)
            .onChange(of: read) { _, read in
                guard read != nil, !reduceMotion else { return }
                glowing = true
                Task { @MainActor in
                    await Task.yield()
                    withAnimation(.easeOut(duration: 0.8)) { glowing = false }
                }
            }
    }
}

/// Picks the renderer by type, or the fallback of the node when this version cannot draw it.
struct UiNodeView: View {
    let node: UiNode
    let parent: String
    let context: UiRenderContext
    @Environment(\.uiOnHome) private var onHome

    var body: some View {
        if let problem = UiFallbackProblem.of(node, catalogVersion: context.catalogVersion) {
            UiFallbackPart(fallback: node.fallback, problem: problem)
        } else {
            renderer.modifier(UiLiveDim(stale: context.model.liveState(sourceID: node.sourceID) == .stale))
        }
    }

    @ViewBuilder private var renderer: some View {
        switch node.type {
        case "Summary": UiSummaryView(node: node, context: context)
        case "Callout": UiCalloutView(node: node, context: context)
        case "Tag": UiTagView(node: node)
        case "Progress": UiProgressView(node: node, context: context)
        case "Steps": UiStepsView(node: node, context: context)
        case "Step": UiStepView(node: node, context: context)
        case "Timeline": UiTimelineView(node: node, context: context)
        case "Event": UiEventView(node: node, context: context)
        case "Flow": UiFlowView(node: node, context: context)
        case "Hop": UiHopView(node: node, context: context)
        case "Checks": UiChecksView(node: node, context: context)
        case "Check": UiCheckView(node: node, context: context)
        case "Findings": UiFindingsView(node: node, context: context)
        case "Finding": UiFindingView(node: node, context: context)
        case "Stats": UiStatsView(node: node, context: context)
        case "Stat": UiStatView(node: node, lit: context.model.lit[UiBlockModel.litKey(nodeID: node.id)])
        case "Meter": UiMeterView(node: node, context: context)
        case "Parts": UiPartsView(node: node, context: context)
        case "EntityList": UiEntityListView(node: node, context: context)
        case "Entry": UiEntryView(node: node, context: context)
        case "Table":
            if onHome {
                HomeTableView(node: node, context: context)
            } else {
                UiTableView(node: node, context: context)
            }
        case "Chart": UiChartView(node: node, context: context)
        case "Shifts": UiShiftsView(node: node, context: context)
        case "Shift": UiShiftView(node: node, context: context)
        case "Tabs": UiTabsView(node: node, context: context)
        case "Tab": UiNodesView(nodes: node.children, parent: "Tab", context: context)
        case "Sections": UiSectionsView(node: node, context: context)
        case "Section": UiSectionView(node: node, folded: false, context: context)
        case "Columns": UiColumnsView(node: node, context: context)
        case "Pane": UiPaneView(node: node, context: context)
        case "Alternatives": UiAlternativesView(node: node, context: context)
        case "Alternative": UiAlternativeView(node: node, advised: false, context: context)
        case "Pro", "Con": UiPointView(node: node, context: context)
        case "Tree": UiTreeView(node: node, context: context)
        case "Branch": UiBranchView(node: node, context: context)
        case "Leaf": UiLeafView(node: node, context: context)
        case "CodeBlock": UiCodeBlockView(node: node, context: context)
        case "Quote": UiQuoteView(node: node)
        case "Keys": UiKeysView(node: node)
        case "Image": UiImageView(node: node)
        case "Gallery": UiGalleryView(node: node, context: context)
        case "Compare": UiCompareView(node: node)
        case "Model": UiModelView(node: node)
        case "Sources": UiSourcesView(node: node, context: context)
        case "Source": UiSourceView(node: node, number: nil)
        case "File", "Commit", "Node", "Ref": UiLinkRow(node: node, context: context)
        case "Diff": UiDiffView(node: node, context: context)
        case "Changes": UiChangesView(node: node, context: context)
        case "Change": UiChangeView(node: node, context: context)
        case "Checklist": UiChecklistView(node: node, context: context)
        case "Item": UiItemView(node: node, selected: false, enabled: false, toggle: {}, context: context)
        case "Switch": UiSwitchView(node: node, context: context)
        case "Slider": UiSliderView(node: node, context: context)
        case "Segmented": UiSegmentedView(node: node, context: context)
        case "TextField": UiTextFieldView(node: node, context: context)
        case "NumberField": UiNumberFieldView(node: node, context: context)
        case "Radio": UiRadioView(node: node, context: context)
        case "Select": UiSelectView(node: node, context: context)
        case "Button": UiButtonView(node: node, context: context)
        case "Choices": UiChoicesView(node: node, context: context)
        case "Choice": UiChoiceView(node: node, context: context)
        // Column, Option and Place are metadata their parent reads; Show and Each arrive expanded.
        default: EmptyView()
        }
    }
}

/// One part of a block as the Markdown it stands for, under a line that says why. A person
/// reads it as a repair, never as an error, so nothing here is red. While the block is written its place is held.
struct UiFallbackPart: View {
    let fallback: String
    let problem: UiFallbackProblem
    @Environment(\.uiUnfinished) private var unfinished

    var body: some View {
        if unfinished { UiSkeleton() } else { words }
    }

    private var words: some View {
        VStack(alignment: .leading, spacing: 6) {
            Label {
                switch problem {
                case .unknown(let component): Text("This version cannot show \(component)")
                case .failed: Text("Could not show this part")
                }
            } icon: {
                Image(lucide: "info", size: 12)
            }
            .labelStyle(UiSmallIconLabel())
            .font(.caption).foregroundStyle(MobileStyle.muted)
            if !fallback.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                MarkdownMessage(text: fallback).frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

struct UiSmallIconLabel: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 6) {
            configuration.icon
            configuration.title
        }
    }
}

/// Holds the place of what is still being written; no words, since the reply already says it writes.
struct UiSkeleton: View {
    var body: some View {
        GeometryReader { geometry in
            VStack(alignment: .leading, spacing: 10) {
                ForEach([0.6, 0.8, 0.4], id: \.self) { share in
                    Capsule().fill(MobileStyle.text.opacity(0.06))
                        .frame(width: geometry.size.width * share, height: 10)
                }
            }
        }
        .frame(height: 50)
        .accessibilityHidden(true)
    }
}

struct UiFlowLayout: Layout {
    var spacing: CGFloat = 6
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rows = arrange(width: proposal.width ?? .infinity, subviews: subviews)
        let width = rows.map { $0.width }.max() ?? 0
        let height = rows.reduce(0) { $0 + $1.height } + spacing * CGFloat(max(0, rows.count - 1))
        return CGSize(width: proposal.width.map { min($0, width) } ?? width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        // The bounds are only as wide as the widest row, so rows laid out to them could break where the measured ones
        // did not.
        let width = proposal.width ?? .infinity
        var y = bounds.minY
        for row in arrange(width: width, subviews: subviews) {
            var x = bounds.minX
            for index in row.indices {
                let size = subviews[index].sizeThatFits(ProposedViewSize(width: width, height: nil))
                subviews[index].place(
                    at: CGPoint(x: x, y: y + (row.height - size.height) / 2), proposal: ProposedViewSize(size))
                x += size.width + spacing
            }
            y += row.height + spacing
        }
    }

    private struct Row {
        var indices: [Int] = []
        var width: CGFloat = 0
        var height: CGFloat = 0
    }

    private func arrange(width: CGFloat, subviews: Subviews) -> [Row] {
        var rows: [Row] = []
        var row = Row()
        for index in subviews.indices {
            let size = subviews[index].sizeThatFits(ProposedViewSize(width: width, height: nil))
            if !row.indices.isEmpty && row.width + spacing + size.width > width {
                rows.append(row)
                row = Row()
            }
            row.width += (row.indices.isEmpty ? 0 : spacing) + size.width
            row.height = max(row.height, size.height)
            row.indices.append(index)
        }
        if !row.indices.isEmpty { rows.append(row) }
        return rows
    }
}

private struct UiBlockRevealMarker: UIViewRepresentable {
    let flash: UUID?
    final class Coordinator { var last: UUID? }
    func makeCoordinator() -> Coordinator { Coordinator() }
    func makeUIView(context: Context) -> UIView { UIView() }
    func updateUIView(_ view: UIView, context: Context) {
        guard let flash, flash != context.coordinator.last else { return }
        context.coordinator.last = flash
        DispatchQueue.main.async {
            guard view.window != nil else { return }
            var ancestor = view.superview
            while let parent = ancestor {
                if let collection = parent as? UICollectionView {
                    collection.layoutIfNeeded()
                    collection.scrollRectToVisible(
                        view.convert(view.bounds, to: collection).insetBy(dx: 0, dy: -8),
                        animated: !UIAccessibility.isReduceMotionEnabled)
                    return
                }
                ancestor = parent.superview
            }
        }
    }
}
