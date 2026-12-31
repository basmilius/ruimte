import Foundation
import RuimtePulsar

/// A view, node, text or chat of the project a message may point at with `#`, under the name it has now.
struct ChatReferable: Equatable, Identifiable, Sendable {
    enum Group: Equatable, Sendable {
        /// What stands on the canvas the chat is a node of.
        case canvas
        case views
        /// What agents saved in the project's Output.
        case output
    }

    let id: String
    let name: String
    let kind: String
    /// What tells it apart from another of the same name and kind: the canvas it stands on.
    var detail: String?
    var group: Group
    /// The Lucide mark its row in the sidebar wears, such as the icon a person picked; nil wears its kind's.
    var icon: String?
    /// Where it stands, outermost first; its chip draws these in front of its name.
    var trail: [ChatReferenceStep] = []
    /// The project heading it is offered under once there is more than one project to offer.
    var section: ChatReferenceSection?
    /// The image the view wears over `icon`, where it can be read; nil shows `mark`.
    var artwork: ViewArtworkReference?
    /// Kept out of the list until a person types after the `#`.
    var searchOnly = false

    var mark: String { icon ?? ChatReferables.icon(kind) }
}

/// One place on the way to a reference: the project or the canvas it stands in.
struct ChatReferenceStep: Equatable, Sendable {
    let id: String
    let name: String
    let kind: String
}

struct ChatReferenceSection: Equatable, Sendable {
    let id: String
    let name: String
    var current = false
}

/// Where a chat finds what its `#` offers. Closures, so the picker reads the project as it is when it asks.
struct ChatReferenceSource {
    var items: () -> [ChatReferable] = { [] }
    /// Whether the machine resolves `references` on `chat.send` (`viewReferences` in `endpoint.info`).
    var viewReferences: () -> Bool = { false }
}

/// Whether the id is that of a person's external MCP client, which has no chat, as the daemon's `isExternalActor` reads
/// it.
func isExternalActor(_ id: String) -> Bool { id.hasPrefix("external-") }

/// The views a person picked from, what each id is spelled as, and how `#Name` in a reply is found. Mirrors the
/// desktop's `projectReferables` and the shared composer's matchers, so both clients offer and send the same.
enum ChatReferables {
    static let results = 20

    /// The nodes and texts of the canvas `chatID` is a node of, then the views in sidebar order with the nodes of each
    /// other canvas under it, never the chat itself. Two of one name and kind on the canvas are told apart by the
    /// canvas's name. `place` is where the views live, so a view with an image wears it here as in its list.
    static func project(views: [StoredView], chatID: String, place: ViewArtworkPlace? = nil) -> [ChatReferable] {
        // A later chat of a design node is no node of its own, so the canvas is the one its design stands on.
        let canvas = views.first { view in
            view.canvas != nil && !unlisted(view) && view.nodes.contains { holdsChat($0, chatID) }
        }?.canvas
        var onCanvas: [ChatReferable] = []
        if let canvas {
            onCanvas += canvas.nodes.flatMap { nodeReferables($0, views: views, place: place, group: .canvas) }
                .filter { $0.id != chatID }
            onCanvas += canvas.texts.map { text in
                ChatReferable(id: text.id, name: textName(text.text), kind: "text", group: .canvas)
            }
        }
        let taken = Set([chatID] + onCanvas.map(\.id))
        // A node showing a drawing or a diagram has the id of that view, which is offered once, as a view.
        let viewIDs = Set(views.map(\.id))
        let offered = views.flatMap { view -> [ChatReferable] in
            let own = viewReferables(view, place: place)
            guard !chatID.isEmpty, view.canvas != nil, view.id != canvas?.id, !unlisted(view) else { return own }
            let step = ChatReferenceStep(id: view.id, name: view.name, kind: "canvas")
            let nodes = view.nodes.flatMap {
                nodeReferables($0, views: views, place: place, group: .views, above: [step])
            }
            return own + nodes.filter { !viewIDs.contains($0.id) }
        }.filter { !taken.contains($0.id) }
        guard let canvas else { return offered }
        // What stands on another canvas has that canvas in its trail already.
        let twins = (onCanvas + offered).filter { item in !item.trail.contains { $0.kind == "canvas" } }
        let told = onCanvas.map { item in
            let named = twins.filter { $0.kind == item.kind && $0.name.lowercased() == item.name.lowercased() }
            guard named.count > 1 else { return item }
            var told = item
            told.detail = canvas.name
            return told
        }
        // Large canvases would push the views out of the list of a chat that has a canvas of its own to start from.
        let found = offered.map { item in
            var found = item
            found.searchOnly = item.trail.contains { $0.kind == "canvas" }
            return found
        }
        return told + found
    }

    /// The other open projects under a heading each, behind the chat's own project. Nothing changes while there is
    /// no other project to tell it apart from.
    static func withReached(
        _ items: [ChatReferable], ownID: String, ownName: String, reached: [JSONValue]
    ) -> [ChatReferable] {
        let others = reached.filter { entry in
            entry["project"]?.text("projectId") != ownID && entry["project"]?["scratch"]?.boolValue != true
        }
        guard !others.isEmpty else { return items }
        let section = ChatReferenceSection(id: ownID, name: ownName, current: true)
        let own = items.map { item -> ChatReferable in
            guard item.group == .views else { return item }
            var placed = item
            placed.section = section
            return placed
        }
        return own
            + others.flatMap { entry -> [ChatReferable] in
                guard let project = entry["project"] else { return [] }
                let id = project.text("projectId")
                let name = project.text("name")
                let step = ChatReferenceStep(id: id, name: name, kind: "project")
                return entry.list("items").compactMap { item -> ChatReferable? in
                    guard isOffered(item.text("kind")) else { return nil }
                    let inside = item["canvas"].map {
                        [ChatReferenceStep(id: $0.text("id"), name: $0.text("name"), kind: "canvas")]
                    }
                    return ChatReferable(
                        id: item.text("id"), name: item.text("name"), kind: item.text("kind"), group: .views,
                        trail: [step] + (inside ?? []), section: ChatReferenceSection(id: id, name: name))
                }
            }
    }

    /// The project's Output, each artifact at its latest version. Mirrors the desktop's `useOutputReferables`.
    static func output(_ artifacts: [ArtifactSummary]) -> [ChatReferable] {
        artifacts.map {
            ChatReferable(
                id: artifactID($0.artifactId, version: $0.latest.versionId), name: $0.title, kind: "artifact",
                detail: OutputKind.label($0.kind), group: .output, icon: outputIcon)
        }
    }

    static let outputIcon = "package"

    /// What a `#` to one version of an artifact goes by among the references of a message, as the contract's
    /// `artifactReferenceId`.
    static func artifactID(_ artifact: String, version: String) -> String { "artifact:\(artifact):\(version)" }

    static func artifact(_ id: String) -> (artifactID: String, versionID: String)? {
        let parts = id.split(separator: ":", omittingEmptySubsequences: false).map(String.init)
        guard parts.count == 3, parts[0] == "artifact", !parts[1].isEmpty, !parts[2].isEmpty else { return nil }
        return (parts[1], parts[2])
    }

    /// The artifact page a chip opens: the latest version as itself, an earlier one pinned.
    static func outputDestination(_ id: String, artifacts: [ArtifactSummary]) -> ChatOutputOpen? {
        guard let named = artifact(id) else { return nil }
        let kept = artifacts.first { $0.artifactId == named.artifactID }
        return ChatOutputOpen(
            artifactID: named.artifactID, title: kept?.title ?? "",
            versionID: kept?.latest.versionId == named.versionID ? nil : named.versionID)
    }

    /// A text on a canvas is no view or node kind of the project, so the table does not hold it.
    private static func isOffered(_ kind: String) -> Bool { kind == "text" || ProjectKinds.isReferable(kind) }

    /// What a `#query` offers, the canvas first: never an id in `exclude`, and only chats where the machine takes
    /// no more. The limit holds per project, or a large first project would keep every other one out.
    static func suggestions(
        _ items: [ChatReferable], chatsOnly: Bool, query: String, exclude: [String], limit: Int = results
    ) -> [ChatReferable] {
        let needle = query.lowercased()
        // A name on the way counts as well, so typing a project or a canvas finds what stands in it.
        let found = items.filter { item in
            !item.name.isEmpty && (!chatsOnly || item.kind == "chat") && !exclude.contains(item.id)
                && (needle.isEmpty
                    ? !item.searchOnly
                    : ([item.name] + item.trail.map(\.name)).contains { $0.lowercased().contains(needle) })
        }
        // A node or a chat of a design never stands in the list without its parent above it, even one that does not
        // match or is picked. A machine that takes only chats would drop a picked parent, so it is offered none.
        let foundIDs = Set(found.map(\.id))
        let parentIDs = chatsOnly ? [] : Set(found.flatMap { parents(of: $0) })
        let matches = items.filter { foundIDs.contains($0.id) || parentIDs.contains($0.id) }
        // The Output of the chat's own project comes before what other projects have.
        let own = matches.filter { $0.group == .views && $0.section?.current != false }
        let others = matches.filter { $0.group == .views && $0.section?.current == false }
        let ordered = matches.filter { $0.group == .canvas } + own + matches.filter { $0.group == .output } + others
        func section(_ item: ChatReferable) -> String {
            item.group == .output ? "output" : item.section?.id ?? ""
        }
        // An item's own name goes before a name on the way, or everything on a canvas named like one of its nodes could
        // push that node out. An item takes a place for each parent that has none yet.
        let named = ordered.filter { $0.name.lowercased().contains(needle) }
        let matchIDs = Set(matches.map(\.id))
        var kept: [String: Set<String>] = [:]
        for item in named + ordered where foundIDs.contains(item.id) {
            let rows = kept[section(item), default: []].union([item.id] + parents(of: item).filter(matchIDs.contains))
            if rows.count <= limit { kept[section(item)] = rows }
        }
        return ordered.filter { kept[section($0)]?.contains($0.id) == true }
    }

    /// What a reference stands under in the menu, outermost first: a canvas, a design, or a design on a canvas.
    private static func parents(of item: ChatReferable) -> [String] {
        item.trail.filter { $0.kind == "canvas" || $0.kind == "design" }.map(\.id)
    }

    /// How many rows of `shown` an item stands under. A parent that is not listed, such as the design of the chat that
    /// asks, indents nothing.
    static func depth(_ item: ChatReferable, in shown: [ChatReferable]) -> Int {
        parents(of: item).filter { id in shown.contains { $0.id == id } }.count
    }

    /// Whether `#` has anything to offer, so a `#fff` with nothing behind it opens no picker.
    static func offers(_ items: [ChatReferable], chatsOnly: Bool) -> Bool {
        items.contains { !chatsOnly || $0.kind == "chat" }
    }

    /// What a person pointed at in a thread, with `@` before `#` existed or with `#`, oldest first. Only a user item
    /// counts.
    static func referenced(_ items: [ChatItem]) -> [ChatThreadReference] {
        items.compactMap(\.userItem).sorted { $0.createdAt < $1.createdAt }.flatMap { item in
            ((item.chats ?? []) + (item.references ?? [])).map { ChatThreadReference(id: $0, at: item.createdAt) }
        }
    }

    /// The Lucide mark of a kind, as the desktop's `REFERENCE_ICONS`.
    static func icon(_ kind: String) -> String {
        switch kind {
        case "project": "folder"
        case "text": "type"
        default: ProjectKinds.row(kind).map { $0.referenceIcon ?? $0.icon } ?? "file-text"
        }
    }

    /// The words over a group in the menu.
    static func heading(_ group: ChatReferable.Group) -> String {
        switch group {
        case .canvas: String(localized: "On this canvas")
        case .views: String(localized: "Views")
        case .output: String(localized: "Output")
        }
    }

    static func url(_ id: String) -> URL? {
        var components = URLComponents()
        components.scheme = "ruimte-reference"
        components.host = "open"
        components.queryItems = [URLQueryItem(name: "id", value: id)]
        return components.url
    }

    static func id(from url: URL) -> String? {
        guard url.scheme == "ruimte-reference" else { return nil }
        return URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "id" }?.value
    }

    /// The view and node a chip opens: a view as itself, a node on its canvas, a later chat of a design as that design,
    /// and a text as the canvas it is on.
    static func destination(_ id: String, views: [StoredView]) -> (viewID: String, nodeID: String)? {
        if views.contains(where: { $0.id == id }) { return (id, id) }
        for case .design(let view) in views where (view.chats ?? []).contains(where: { $0["id"]?.stringValue == id }) {
            return (view.id, view.id)
        }
        for case .canvas(let view) in views {
            if let node = view.nodes.first(where: { holdsChat($0, id) }) { return (view.id, node.id) }
            if view.texts.contains(where: { $0.id == id }) { return (view.id, view.id) }
        }
        // A drawing or diagram node stands for its view, which a sidebar may not list but the project holds.
        for view in views {
            if let node = view.nodes.first(where: { $0.viewId == id }) {
                return (view.id, node.id)
            }
        }
        return nil
    }

    /// Where a text nobody typed through the picker, such as a reply, spells `#Name` for one of `items` by exactly its
    /// name. The longest name wins; a name more than one carries stays text, unless `referenced` holds one of
    /// those; the last one there wins.
    static func namedRanges(
        in text: String, items: [ChatReferable], referenced: [String], excluded: [NSRange] = []
    ) -> [ChatDraftToken] {
        var byName: [String: [String]] = [:]
        var names: [String] = []
        for item in items where !item.name.isEmpty {
            if byName[item.name] == nil { names.append(item.name) }
            byName[item.name, default: []].append(item.id)
        }
        names.sort { ($0 as NSString).length > ($1 as NSString).length }
        let source = text as NSString
        var found: [ChatDraftToken] = []
        var index = source.range(of: "#").location
        while index != NSNotFound {
            let from = index
            var name: String?
            if from == 0 || opens(source.character(at: from - 1)) {
                name = names.first { candidate in
                    let length = (candidate as NSString).length
                    guard from + 1 + length <= source.length else { return false }
                    return source.substring(with: NSRange(location: from + 1, length: length)) == candidate
                        && ChatDraftSyntax.endsToken(at: from + 1 + length, in: source)
                }
            }
            let to = from + 1 + (name.map { ($0 as NSString).length } ?? 0)
            let ids = name.flatMap { byName[$0] } ?? []
            let id = referenced.last { ids.contains($0) } ?? (ids.count == 1 ? ids.first : nil)
            let range = NSRange(location: from, length: to - from)
            if let id, !excluded.contains(where: { NSIntersectionRange($0, range).length > 0 }) {
                found.append(ChatDraftToken(range: range, value: id, kind: "#"))
            }
            index =
                to < source.length
                ? source.range(of: "#", range: NSRange(location: to, length: source.length - to)).location : NSNotFound
        }
        return found
    }

    /// What a `#` may follow in a text nobody typed through the picker: a space, or an opening bracket or quote.
    private static func opens(_ unit: unichar) -> Bool {
        guard let scalar = Unicode.Scalar(unit) else { return false }
        return CharacterSet.whitespacesAndNewlines.contains(scalar)
            || "([{\"'\u{201C}\u{2018}".unicodeScalars.contains(scalar)
    }

    /// A node as a `#` reaches it, or nil for one no verb reaches: a group, a node with nothing to read, one on another
    /// machine. A node showing a drawing or a diagram stands for that view.
    private static func nodeReferable(_ node: StoredNode, views: [StoredView], place: ViewArtworkPlace?)
        -> ChatReferable?
    {
        if node.machine != nil { return nil }
        let kind = node.kind.rawValue
        let title = node.title
        let icon = WorkspaceViewIcon.name(for: node)
        switch node.kind {
        case .chat, .terminal, .note, .browser, .design:
            return ChatReferable(id: node.id, name: title, kind: kind, group: .canvas, icon: icon)
        case .drawing, .diagram:
            guard let viewID = node.viewId, !viewID.isEmpty else { return nil }
            // The node stands for its view, so it wears the view's mark.
            let view = views.first { $0.id == viewID }
            return ChatReferable(
                id: viewID, name: title, kind: kind, group: .canvas,
                icon: view.map { WorkspaceViewIcon.name(for: $0) } ?? icon,
                artwork: view.flatMap { place?.reference(viewID: viewID, image: $0.iconImage) })
        case .file:
            return (node.path ?? "").isEmpty
                ? nil : ChatReferable(id: node.id, name: title, kind: kind, group: .canvas, icon: icon)
        case .device:
            guard node.device != nil else { return nil }
            return ChatReferable(id: node.id, name: title, kind: kind, group: .canvas, icon: icon)
        default:
            return nil
        }
    }

    /// A node as a `#` reaches it, with the later chats of a design node under it.
    private static func nodeReferables(
        _ node: StoredNode, views: [StoredView], place: ViewArtworkPlace?, group: ChatReferable.Group,
        above: [ChatReferenceStep] = []
    ) -> [ChatReferable] {
        guard var own = nodeReferable(node, views: views, place: place) else { return [] }
        own.group = group
        own.trail = above
        guard node.kind == .design else { return [own] }
        return [own] + laterChats(node.chats, of: own)
    }

    /// The later chats of a design, which are no view or node of their own and stand under the design.
    private static func laterChats(_ chats: [[String: JSONValue]]?, of design: ChatReferable) -> [ChatReferable] {
        let trail = design.trail + [ChatReferenceStep(id: design.id, name: design.name, kind: "design")]
        return (chats ?? []).compactMap { chat in
            guard let id = chat["id"]?.stringValue, let name = chat["name"]?.stringValue, !id.isEmpty, !name.isEmpty
            else { return nil }
            return ChatReferable(id: id, name: name, kind: "chat", group: design.group, trail: trail)
        }
    }

    private static func holdsChat(_ node: StoredNode, _ chatID: String) -> Bool {
        if node.id == chatID { return true }
        return node.kind == .design && (node.chats ?? []).contains { $0["id"]?.stringValue == chatID }
    }

    private static func viewReferable(_ view: StoredView, place: ViewArtworkPlace?) -> ChatReferable? {
        guard ProjectKinds.isReferable(view.kind), !unlisted(view) else { return nil }
        return ChatReferable(
            id: view.id, name: view.name, kind: view.kind, group: .views, icon: WorkspaceViewIcon.name(for: view),
            artwork: place?.reference(viewID: view.id, image: view.iconImage))
    }

    /// A view, and the later chats of a design, which are no views of their own and are reached through it.
    private static func viewReferables(_ view: StoredView, place: ViewArtworkPlace?) -> [ChatReferable] {
        guard let own = viewReferable(view, place: place) else { return [] }
        guard case .design(let design) = view else { return [own] }
        return [own] + laterChats(design.chats, of: own)
    }

    /// A chat nobody wrote in yet or an extension draws, or a view that is shown nowhere (an inline chat, another
    /// machine's canvas): `isUnlistedView` in `packages/contracts`.
    private static func unlisted(_ view: StoredView) -> Bool {
        switch view {
        case .chat(let chat): chat.empty == true || chat.hidden == true || chat.drawnBy != nil
        case .canvas(let canvas): canvas.hidden == true
        default: false
        }
    }

    /// A text's first line is its name, as the daemon names it to an agent.
    private static func textName(_ text: String) -> String {
        let line = (text.components(separatedBy: "\n").first ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return String(line.utf16.prefix(60)) ?? String(line.prefix(60))
    }
}
