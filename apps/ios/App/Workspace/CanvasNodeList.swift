import RuimtePulsar
import SwiftUI

/// A canvas as a list, for VoiceOver and for a canvas too full to read: a section per group with what it holds, then
/// the nodes in no group under Free. Each row is the node's own icon, its title, its kind with what it does, and its
/// state at the end.
struct CanvasNodeList<Actions: View>: View {
    let workspace: MobileWorkspace
    let viewID: String
    let open: (String) -> Void
    @ViewBuilder let actions: (JSONValue) -> Actions

    var body: some View {
        let canvas = workspace.view(viewID)
        let links = CanvasNodeSections.Links(canvas)
        PageList {
            ForEach(CanvasNodeSections.sections(canvas), id: \.id) { section in
                Section {
                    if let group = section.group {
                        PageSection(title: group.text("title")) {
                            Text("\(section.nodes.count) nodes")
                        }
                        .contextMenu { actions(group) }
                    } else {
                        PageSection(String(localized: "Free"))
                    }
                    ForEach(section.nodes, id: \.stableID) { node in
                        row(node, links: links)
                    }
                }
                .listSectionSeparator(.hidden)
            }
        }
    }

    private func row(_ node: JSONValue, links: CanvasNodeSections.Links) -> some View {
        let id = node.stableID
        let attention = workspace.session.attention
        let request = attention.waits[id]?.requests.lazy.compactMap(NowRequest.init).first
        let detail = CanvasNodeSections.detail(
            node, links: links, request: request, running: attention.runningShells.contains(id))
        return Button {
            open(id)
        } label: {
            PageRow(title: node.text("title"), subtitle: detail) {
                ViewGlyph(
                    kind: node.text("kind"), icon: WorkspaceViewIcon.name(for: node),
                    provider: node["provider"]?.stringValue ?? attention.agents[id]?.provider)
            } trailing: {
                HStack(spacing: MobileSpacing.small) {
                    if let task = workspace.session.tasks.childTask(id) { TaskMark(task: task) }
                    if let resumeAt = attention.stops[id]?.resumeAt, tone(id) == .paused {
                        Text(verbatim: ChatLimits.moment(resumeAt))
                    }
                    MobileStateMark(tone: tone(id), label: attention.stops[id]?.label(now: .now))
                }
            }
            .accessibilityElement(children: .combine)
        }
        .buttonStyle(.plain)
        .contextMenu { actions(node) }
    }

    private func tone(_ id: String) -> MobileTone {
        let attention = workspace.session.attention
        if attention.needsYou(id) && workspace.session.snoozes.until(id) == nil { return .waiting }
        let stop = attention.stops[id]
        if stop?.hasFailed == true { return .failed }
        if workspace.session.alerts.silentSince[id] != nil { return .silent }
        if stop != nil { return .paused }
        if attention.statuses[id] == .running { return .working }
        if attention.statuses[id] == .error { return .error }
        return attention.unseen.contains(id) ? .done : .idle
    }
}

/// How a canvas reads as a list: which group each node stands in and what its row says of it.
enum CanvasNodeSections {
    struct Section {
        var group: JSONValue?
        var nodes: [JSONValue]
        var id: String { group?.stableID ?? "" }
    }

    /// A group per section in canvas order, each with the nodes it holds that no smaller group holds, then the rest.
    static func sections(_ canvas: JSONValue) -> [Section] {
        let groups = canvas.list("nodes").filter { $0.text("kind") == "group" }
        var owner: [String: String] = [:]
        let smallestFirst = groups.sorted {
            let lhs = CanvasEditing.rect($0)
            let rhs = CanvasEditing.rect($1)
            return lhs.width * lhs.height < rhs.width * rhs.height
        }
        for group in smallestFirst {
            for member in CanvasEditing.members(of: group, in: canvas) where member.text("kind") != "group" {
                if owner[member.stableID] == nil { owner[member.stableID] = group.stableID }
            }
        }
        let others = canvas.list("nodes").filter { $0.text("kind") != "group" }
        let grouped = groups.map { group in
            Section(group: group, nodes: others.filter { owner[$0.stableID] == group.stableID })
        }
        let free = others.filter { owner[$0.stableID] == nil }
        return grouped + (free.isEmpty ? [] : [Section(group: nil, nodes: free)])
    }

    /// The kind, then what the node does: what a chat waits on or reads and works on, whether a shell runs, the
    /// address of a page or the name of a file.
    static func detail(_ node: JSONValue, links: Links, request: NowRequest?, running: Bool) -> String {
        let kind = node.text("kind")
        let label = ProjectKinds.label(kind)
        let what: String?
        switch kind {
        case "chat", "design":
            if let request {
                what =
                    request.approval?.command.map {
                        String(localized: "wants to run \($0)", comment: "%@ is the command a chat waits to run")
                    } ?? request.summary
            } else {
                what = links.of(node.stableID)
            }
        case "terminal":
            what = running ? String(localized: "running") : links.of(node.stableID)
        case "browser":
            what = node["url"]?.stringValue.flatMap(URL.init(string:))?.hostAndPort
        case "file":
            what = node["path"]?.stringValue.map { ($0 as NSString).lastPathComponent }
        default:
            what = nil
        }
        guard let what, !what.isEmpty else { return label }
        return "\(label) · \(what)"
    }

    /// The titles at the other ends of every node's lines, read in one pass over the canvas.
    struct Links {
        private var reads: [String: [String]] = [:]
        private var works: [String: [String]] = [:]

        init(_ canvas: JSONValue) {
            let titles = Dictionary(
                canvas.list("nodes").map { ($0.stableID, $0.text("title")) }, uniquingKeysWith: { first, _ in first })
            for edge in canvas.list("edges") {
                if edge.text("role") == "target" {
                    if let title = titles[edge.text("to")] { works[edge.text("from"), default: []].append(title) }
                } else if let title = titles[edge.text("from")] {
                    reads[edge.text("to"), default: []].append(title)
                }
            }
        }

        /// What an agent reads along its lines and what it works on.
        func of(_ id: String) -> String? {
            var parts: [String] = []
            if let reads = reads[id] {
                parts.append(
                    String(
                        localized: "reads \(reads.formatted(.list(type: .and)))",
                        comment: "%@ names the nodes a chat reads along its lines"))
            }
            if let works = works[id] {
                parts.append(
                    String(
                        localized: "works on \(works.formatted(.list(type: .and)))",
                        comment: "%@ names the nodes a chat works on"))
            }
            return parts.isEmpty ? nil : parts.joined(separator: ", ")
        }
    }
}
