import RuimtePulsar

/// One part of a card, between two hairlines: a component, or a run of text, buttons or controls that stand together.
struct UiPart: Identifiable {
    enum Kind { case text, buttons, controls, node }

    let kind: Kind
    var nodes: [UiNode]
    /// Draws up to the edges of the card, so its rows and cells pad themselves.
    let flush: Bool

    var id: String { nodes.first?.id ?? "" }

    /// Controls of one line, which read as one form without a hairline between them.
    static let controls: Set<String> = ["Switch", "Slider", "Segmented", "Select", "NumberField"]
    private static let flushKinds: Set<String> = [
        "Stats", "EntityList", "Sections", "Alternatives", "Tabs", "Columns", "Checks", "Findings", "Changes",
        "CodeBlock", "Model", "Choices",
    ]

    /// The parts of a block or a tab in their order. Whitespace between two components is no part and splits no run.
    /// `patched` are the open Diffs whose change was read, which draw as code up to the edges.
    static func of(_ nodes: [UiNode], patched: Set<String> = []) -> [Self] {
        var parts: [Self] = []
        for node in nodes {
            let kind = kind(of: node)
            if node.isBlankText {
                // Inside a run of text it is the space between two words or links.
                if parts.last?.kind == .text { parts[parts.count - 1].nodes.append(node) }
            } else if kind != .node, parts.last?.kind == kind {
                parts[parts.count - 1].nodes.append(node)
            } else {
                let flush = node.error == nil && (flushKinds.contains(node.type) || patched.contains(node.id))
                parts.append(Self(kind: kind, nodes: [node], flush: flush))
            }
        }
        return parts
    }

    private static func kind(of node: UiNode) -> Kind {
        if UiCatalog.isInline(node) { return .text }
        guard node.error == nil else { return .node }
        return node.type == "Button" ? .buttons : controls.contains(node.type) ? .controls : .node
    }
}

/// How the nodes of a block stand in its card, as `uiBlockLayout` of `@adecore/agents-react` lays them out.
struct UiBlockLayout {
    /// The Summary over the card, or nil.
    let summary: UiNode?
    /// The one component the block is about, or nil when it has none or several.
    let main: UiNode?
    /// The kind that gives the head its icon: the first component that is not beside the point.
    let kind: String?
    /// Whether the head shows without a Summary, named by `main`.
    let named: Bool
    /// Words, links and pictures only: no card around them.
    let loose: Bool
    let parts: [UiPart]
    let patched: Set<String>

    /// What stands in the text of a reply without a border: words, links, a remark and a picture.
    private static let looseKinds: Set<String> = [
        "$text", "Tag", "Keys", "File", "Diff", "Commit", "Node", "Ref", "Callout", "Image", "Quote", "Button",
    ]
    /// Parts that only go with the one a block is about.
    private static let beside: Set<String> = UiPart.controls.union([
        "$text", "Tag", "Keys", "File", "Commit", "Node", "Ref", "Callout", "Quote", "Sources", "Button", "Choices",
    ])
    /// Kinds that name themselves over their part when no Summary does.
    private static let selfNamed: Set<String> = [
        "Alternatives", "Steps", "Gallery", "Compare", "Changes", "Diff", "Checks", "Findings",
    ]

    init(_ nodes: [UiNode], patched: Set<String> = []) {
        summary = UiCatalog.head(nodes)
        let rest = summary == nil ? nodes : Array(nodes.dropFirst())
        let about = rest.filter {
            $0.error == nil && UiCatalog.components.contains($0.type) && !Self.beside.contains($0.type)
        }
        main = about.count == 1 ? about[0] : nil
        kind = about.first?.type
        named =
            summary == nil
            && main.map { Self.selfNamed.contains($0.type) && ($0.type != "Diff" || patched.contains($0.id)) } == true
        loose = summary == nil && !nodes.isEmpty && nodes.allSatisfy(Self.isLoose)
        parts = UiPart.of(rest, patched: patched)
        self.patched = patched
    }

    private static func isLoose(_ node: UiNode) -> Bool {
        node.type == "Choices" || (looseKinds.contains(node.type) && node.error == nil && !UiOpenDiff.asks(node))
    }

    var headed: Bool { summary != nil || named }

    /// The component whose totals stand in the head. A badge already says where the block stands, so then none does.
    var totalled: UiNode? {
        headed && (summary?.string("badge") ?? "").isEmpty ? main : nil
    }

    /// What the block is about, as the icon of its head while its Summary has no tone.
    var icon: String {
        switch kind {
        case "Stats", "Meter", "Parts", "Chart", "Shifts", "Progress": "activity"
        case "Steps", "Alternatives", "Checklist": "list-todo"
        case "Gallery", "Compare", "Image": "image"
        case "Flow": "workflow"
        case "Changes", "Diff": "file-diff"
        case "Checks": "circle-check"
        case "Findings": "search"
        default: "info"
        }
    }

    /// The name of the card, by its Summary or by its one component; nil when it has neither.
    var name: String? {
        if let summary {
            let label = UiCatalog.plainLabel(summary.label)
            return label.isEmpty ? nil : label
        }
        return named ? main.map(Self.title) : nil
    }

    static func title(_ node: UiNode) -> String {
        let count = node.children.count { !$0.isText }
        return switch node.type {
        case "Alternatives": String(localized: "\(count) options compared")
        case "Steps": String(localized: "Progress")
        case "Gallery": String(localized: "\(count) images")
        case "Compare": String(localized: "Before and after")
        case "Changes": String(localized: "\(count) files changed")
        case "Checks": String(localized: "Checked")
        case "Findings": String(localized: "\(count) findings")
        case "Diff": UiFormat.baseName(node.string("path") ?? "")
        default: String(localized: "Interactive block")
        }
    }

    /// The components this version draws as their text, wherever they stand.
    static func unknown(_ nodes: [UiNode]) -> [String] {
        nodes.flatMap { node in
            !node.isText && !UiCatalog.components.contains(node.type) ? [node.type] : unknown(node.children)
        }
    }
}
