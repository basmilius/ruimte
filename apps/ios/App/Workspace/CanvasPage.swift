import RuimtePulsar
import RuimteShared
import SwiftUI
import UIKit

struct CanvasPage: View {
    @Environment(\.scenePhase) private var scenePhase
    let workspace: MobileWorkspace
    let viewID: String
    @State private var selectedID: String?
    @State private var menuID: String?
    @State private var adding = false
    @State private var addingKind = "chat"
    @State private var listed = false
    @State private var fit = 0
    @State private var renameID: String?
    @State private var name = ""
    @State private var linkID: String?
    @State private var colorID: String?
    @State private var groupingID: String?
    @State private var savingLayout = false
    @State private var layoutName = ""
    @State private var removal: NodeRemoval?
    /// The node a tap picked, which the glass bar above it acts on.
    @State private var selection: String?
    @State private var selectionFrame: CGRect?
    private var canvas: JSONValue { workspace.view(viewID) }
    private var nodes: [JSONValue] { canvas.list("nodes") }
    private var locks: CanvasLocks { workspace.locks(for: viewID) }
    private var status: CanvasStatus {
        let attention = workspace.session.attention
        let snoozes = workspace.session.snoozes
        return CanvasStatus(
            needsYou: nodes.map(\.stableID).filter { attention.needsYou($0) && snoozes.until($0) == nil },
            working: nodes.filter { attention.statuses[$0.stableID] == .running }.count)
    }
    var body: some View {
        Group {
            if listed {
                MobileList {
                    ForEach(nodes, id: \.stableID) { node in
                        Button {
                            selectedID = node.stableID
                        } label: {
                            Label {
                                HStack(spacing: 8) {
                                    Text(node.text("title"))
                                    if let task = workspace.session.tasks.childTask(node.stableID) {
                                        TaskMark(task: task)
                                    }
                                }
                            } icon: {
                                WorkspaceViewIcon(item: node)
                            }
                            .modifier(MobileSidebarLabel(disclosure: true))
                        }
                        .modifier(MobileSidebarRow())
                        .contextMenu { nodeActions(node) }
                    }
                }
            } else if workspace.ready {
                MobileScrollViewport { insets in
                    CanvasViewport(
                        canvas: workspace.storedView(viewID)?.canvas, statuses: workspace.session.attention.statuses,
                        tasks: workspace.session.tasks.tasks.values.reduce(into: [:]) { marks, task in
                            if marks[task.childId].map({ $0.createdAt <= task.createdAt }) ?? true {
                                marks[task.childId] = task
                            }
                        },
                        unseen: workspace.session.attention.unseen,
                        needingYou: Set(status.needsYou), camera: workspace.camera(for: viewID), fit: fit,
                        locks: locks, viewportInsets: insets,
                        open: { selectedID = $0 }, menu: { menuID = $0 },
                        cameraChanged: { workspace.setCamera($0, viewID: viewID) },
                        selected: selection,
                        select: { selection = $0 },
                        moved: move,
                        selectionMoved: { selectionFrame = $0 }
                    )
                }
                .overlay(alignment: .topLeading) {
                    if let selection, let frame = selectionFrame,
                        let node = nodes.first(where: { $0.stableID == selection })
                    {
                        CanvasSelectionBar(
                            open: { selectedID = selection },
                            line: { linkID = selection },
                            group: { groupingID = selection },
                            color: { colorID = selection },
                            clear: { self.selection = nil }
                        ) {
                            nodeActions(node)
                        }
                        .position(x: frame.midX, y: max(frame.minY - 34, 30))
                    }
                }
                .overlay {
                    if nodes.isEmpty && canvas.list("texts").isEmpty {
                        CanvasStartGrid(
                            workspace: workspace, viewID: viewID,
                            compose: compose, added: { fit += 1 })
                    }
                }
            } else {
                MobileStyle.canvas.ignoresSafeArea()
            }
        }
        .onDisappear { workspace.flushCameras() }
        .onChange(of: scenePhase) { _, phase in
            if phase != .active { workspace.flushCameras() }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            CanvasDock(
                status: status, locks: locks, layouts: CanvasEditing.layoutNames(canvas),
                add: compose,
                fit: {
                    listed = false
                    fit += 1
                },
                openNext: { selectedID = status.next(after: selectedID) },
                setLocks: { workspace.setLocks($0, viewID: viewID) },
                applyLayout: { name in
                    Task { await workspace.updateView(viewID) { CanvasEditing.applyingLayout($0, name: name) } }
                },
                deleteLayout: { name in
                    Task { await workspace.updateView(viewID) { CanvasEditing.deletingLayout($0, name: name) } }
                },
                saveLayout: {
                    layoutName = ""
                    savingLayout = true
                }
            )
            .disabled(!workspace.ready)
        }
        .toolbar {
            ToolbarItem(id: "canvas.actions", placement: .topBarTrailing) {
                Button(
                    listed ? String(localized: "Show canvas") : String(localized: "Show as a list"),
                    lucideIcon: listed ? "layout-grid" : "list"
                ) {
                    listed.toggle()
                }
            }
        }
        .navigationDestination(item: $selectedID) { id in
            if let node = workspace.item(id), nodes.contains(where: { $0.stableID == id }) {
                ProjectItemPage(workspace: workspace, item: node).toolbar { NeedsYouToolbarItem(nodeID: id) }
            }
        }
        .mobileSheet(isPresented: $adding) { AddProjectItem(workspace: workspace, canvasID: viewID, kind: addingKind) }
        .confirmationDialog(
            nodes.first(where: { $0.stableID == menuID })?.text("title") ?? String(localized: "Node"),
            isPresented: $menuID.isPresent(),
            titleVisibility: .visible
        ) {
            if let node = nodes.first(where: { $0.stableID == menuID }) { nodeActions(node) }
        }
        .alert("Rename node", isPresented: $renameID.isPresent()) {
            TextField("Title", text: $name)
            Button("Save") {
                let id = renameID
                renameID = nil
                Task {
                    await workspace.updateView(viewID) { view in
                        view.setting(
                            "nodes",
                            .array(
                                view.list("nodes").map {
                                    $0.stableID == id
                                        ? $0.setting("title", .string(name)).setting("titleSource", .string("user"))
                                        : $0
                                }))
                    }
                }
            }
            Button("Cancel", role: .cancel) { renameID = nil }
        }
        .alert("Save layout", isPresented: $savingLayout) {
            TextField("Name", text: $layoutName)
            Button("Save") {
                let name = layoutName.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !name.isEmpty else { return }
                Task { await workspace.updateView(viewID) { CanvasEditing.savingLayout($0, name: name) } }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Where every node stands now. A layout with this name is replaced.")
        }
        .mobileSheet(isPresented: $linkID.isPresent()) {
            if let linkID {
                CanvasLinkSheet(workspace: workspace, viewID: viewID, sourceID: linkID) { self.linkID = nil }
            }
        }
        .mobileSheet(isPresented: $colorID.isPresent()) {
            if let colorID {
                CanvasColorSheet(workspace: workspace, viewID: viewID, nodeID: colorID) { self.colorID = nil }
            }
        }
        .mobileSheet(isPresented: $groupingID.isPresent()) {
            if let groupingID {
                CanvasGroupSheet(workspace: workspace, viewID: viewID, firstID: groupingID) { self.groupingID = nil }
            }
        }
        .alert(
            "Remove this node from the canvas?",
            isPresented: $removal.isPresent(),
            presenting: removal
        ) { pending in
            Button(pending.confirmLabel, role: .destructive) {
                removal = nil
                Task {
                    await workspace.updateView(viewID) { canvasWithoutNode($0, id: pending.id) }
                    if workspace.problem == nil {
                        await SessionEnding.end(pending.question, session: workspace.session)
                    }
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: { pending in
            Text(
                pending.question.warning.map {
                    String(
                        localized: "\($0) Its connections are removed too.",
                        comment: "%@ says which chats and terminals end with the node")
                } ?? String(localized: "Its connections are removed too."))
        }
        .onAppear { AppUsage.screen(.screenCanvas) }
    }
    /// Writes where a dragged node stands now, its size too after a grip.
    private func move(_ id: String, to frame: CGRect) {
        Task {
            await workspace.updateView(viewID) { view in
                view.setting(
                    "nodes",
                    .array(
                        view.list("nodes").map { node in
                            guard node.stableID == id else { return node }
                            return node.setting("x", .number(frame.minX)).setting("y", .number(frame.minY))
                                .setting("w", .number(frame.width)).setting("h", .number(frame.height))
                        }))
            }
        }
    }

    private func compose(_ kind: String) {
        addingKind = kind
        adding = true
    }

    @ViewBuilder private func nodeActions(_ node: JSONValue) -> some View {
        ForEach(CanvasNodeAction.actions(for: node), id: \.self) { action in
            switch action {
            case .openAsView:
                Button {
                    Task { await promote(node) }
                } label: {
                    Label(String(localized: "Open as view"), lucideIcon: "square-arrow-out-up-right")
                    Text("Keeps its session")
                }
            case .linkAsContext:
                Button(String(localized: "Link as context"), lucideIcon: "link") { linkID = node.stableID }
            case .groupSelection:
                Button(String(localized: "Group selection"), lucideIcon: "square-dashed") { groupingID = node.stableID }
            case .rename:
                Button(String(localized: "Rename"), lucideIcon: "pencil") {
                    name = node.text("title")
                    renameID = node.stableID
                }
            case .color:
                Button(String(localized: "Color"), lucideIcon: "palette") { colorID = node.stableID }
            case .snooze:
                let snoozes = workspace.session.snoozes
                SnoozeMenu(until: snoozes.until(node.stableID)) {
                    snoozes.snooze(node.stableID, until: $0)
                } wake: {
                    snoozes.clear(node.stableID)
                }
            case .delete:
                Button(String(localized: "Delete"), lucideIcon: "trash", role: .destructive) {
                    Task {
                        guard let item = workspace.item(node.stableID) else { return }
                        let question = await SessionEnding.question(for: item, client: workspace.client)
                        removal = NodeRemoval(id: node.stableID, question: question)
                    }
                }
            }
        }
    }
    private func promote(_ node: JSONValue) async {
        let view = CanvasEditing.view(for: node)
        await workspace.edit { document in
            var views = document.list("views").map {
                $0.stableID == viewID ? canvasWithoutNode($0, id: node.stableID) : $0
            }
            let index = views.firstIndex { $0.stableID == viewID } ?? (views.count - 1)
            views.insert(view, at: index + 1)
            return document.setting("views", .array(views))
        }
        workspace.select(node.stableID)
    }
}

/// Picks the node that reads this one, and lists the links it already has.
private struct CanvasLinkSheet: View {
    let workspace: MobileWorkspace
    let viewID: String
    let sourceID: String
    let done: () -> Void
    private var canvas: JSONValue { workspace.view(viewID) }
    private var source: JSONValue? { canvas.list("nodes").first { $0.stableID == sourceID } }
    private var targets: [JSONValue] {
        guard let source, !CanvasEditing.isFolded(source) else { return [] }
        let others = canvas.list("nodes").filter {
            !CanvasEditing.isFolded($0) && CanvasEditing.canLink(canvas.list("edges"), from: sourceID, to: $0.stableID)
        }
        return others.filter { CanvasEditing.isAgent($0.text("kind")) }
            + others.filter { !CanvasEditing.isAgent($0.text("kind")) }
    }
    private var links: [JSONValue] {
        canvas.list("edges").filter { $0.text("from") == sourceID || $0.text("to") == sourceID }
    }

    var body: some View {
        NavigationStack {
            MobileList {
                Section {
                    ForEach(targets, id: \.stableID) { node in
                        Button {
                            Task {
                                await workspace.updateView(viewID) {
                                    CanvasEditing.linking($0, from: sourceID, to: node.stableID) {
                                        "edge-" + UUID().uuidString
                                    }
                                }
                                if workspace.problem == nil { done() }
                            }
                        } label: {
                            Label {
                                Text(node.text("title")).foregroundStyle(MobileStyle.text)
                            } icon: {
                                WorkspaceViewIcon(item: node)
                            }
                        }
                    }
                } header: {
                    MobileSectionTitle("Who reads \(source?.text("title") ?? String(localized: "this node"))")
                } footer: {
                    Text(
                        "An agent reads every node with a line to it. A line between two agents runs both ways."
                    )
                }
                if !links.isEmpty {
                    MobileSection("Links") {
                        ForEach(links, id: \.stableID) { edge in
                            HStack {
                                Text(edgeName(edge))
                                Spacer()
                                Button(String(localized: "Remove"), lucideIcon: "trash", role: .destructive) {
                                    Task {
                                        await workspace.updateView(viewID) {
                                            $0.setting(
                                                "edges",
                                                .array($0.list("edges").filter { $0.stableID != edge.stableID }))
                                        }
                                    }
                                }
                                .labelStyle(.iconOnly)
                            }
                        }
                    }
                }
            }
            .navigationTitle("Link as context").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button(role: .close, action: done) } }
        }
    }

    private func edgeName(_ edge: JSONValue) -> String {
        let name: (String) -> String = { id in
            canvas.list("nodes").first { $0.stableID == id }?.text("title") ?? id
        }
        let from = name(edge.text("from"))
        let to = name(edge.text("to"))
        return String(localized: "\(from) to \(to)", comment: "A line between two nodes on a canvas")
    }
}

/// The colors a node takes, the same accents the desktop lists under Color; a note takes its paper from it.
private struct CanvasColorSheet: View {
    let workspace: MobileWorkspace
    let viewID: String
    let nodeID: String
    let done: () -> Void
    private var canvas: JSONValue { workspace.view(viewID) }
    private var node: JSONValue? { canvas.list("nodes").first { $0.stableID == nodeID } }
    private var picked: String? {
        guard let node else { return nil }
        return node.text("kind") == "note"
            ? RuimteColors.notePaper(accent: node.text("accent"), color: node.text("color"))
            : RuimteColors.nodeAccents[node.text("accent")] == nil ? nil : node.text("accent")
    }

    var body: some View {
        NavigationStack {
            MobileList {
                Section {
                    ForEach(RuimteColors.nodeAccentNames, id: \.self) { accent in
                        row(accent) {
                            Label {
                                Text(CanvasColorSheet.name(accent)).foregroundStyle(MobileStyle.text)
                            } icon: {
                                Circle().fill(RuimteColors.nodeAccent(accent) ?? MobileStyle.accent).frame(
                                    width: 14, height: 14)
                            }
                        }
                    }
                    row(nil) { Text("None").foregroundStyle(MobileStyle.text) }
                } footer: {
                    if node?.text("kind") == "note" {
                        Text("The paper of a note follows its color.")
                    }
                }
            }
            .navigationTitle("Color").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button(role: .close, action: done) } }
        }
    }

    private func row(_ accent: String?, @ViewBuilder label: () -> some View) -> some View {
        Button {
            Task {
                await workspace.updateView(viewID) { CanvasEditing.coloring($0, id: nodeID, accent: accent) }
                if workspace.problem == nil { done() }
            }
        } label: {
            HStack {
                label()
                Spacer()
                if picked == accent { Image(lucide: "check").foregroundStyle(MobileStyle.accent) }
            }
        }
    }

    /// The names the desktop gives the accents, in the language of the app.
    static func name(_ accent: String) -> String {
        switch accent {
        case "red": String(localized: "Red")
        case "orange": String(localized: "Orange")
        case "amber": String(localized: "Amber")
        case "yellow": String(localized: "Yellow")
        case "lime": String(localized: "Lime")
        case "green": String(localized: "Green")
        case "emerald": String(localized: "Emerald")
        case "teal": String(localized: "Teal")
        case "cyan": String(localized: "Cyan")
        case "sky": String(localized: "Sky")
        case "blue": String(localized: "Blue")
        case "indigo": String(localized: "Indigo")
        case "violet": String(localized: "Violet")
        case "purple": String(localized: "Purple")
        case "fuchsia": String(localized: "Fuchsia")
        case "pink": String(localized: "Pink")
        case "rose": String(localized: "Rose")
        default: accent
        }
    }
}

/// Picks the nodes a new group frames, starting from the one the menu was opened on.
private struct CanvasGroupSheet: View {
    let workspace: MobileWorkspace
    let viewID: String
    let done: () -> Void
    @State private var picked: Set<String>
    private var nodes: [JSONValue] {
        workspace.view(viewID).list("nodes").filter { $0.text("kind") != "group" }
    }

    init(workspace: MobileWorkspace, viewID: String, firstID: String, done: @escaping () -> Void) {
        self.workspace = workspace
        self.viewID = viewID
        self.done = done
        _picked = State(initialValue: [firstID])
    }

    var body: some View {
        NavigationStack {
            MobileList {
                Section {
                    ForEach(nodes, id: \.stableID) { node in
                        Button {
                            if picked.contains(node.stableID) {
                                picked.remove(node.stableID)
                            } else {
                                picked.insert(node.stableID)
                            }
                        } label: {
                            HStack {
                                Label {
                                    Text(node.text("title")).foregroundStyle(MobileStyle.text)
                                } icon: {
                                    WorkspaceViewIcon(item: node)
                                }
                                Spacer()
                                if picked.contains(node.stableID) {
                                    Image(lucide: "check").foregroundStyle(MobileStyle.accent)
                                }
                            }
                        }
                        .accessibilityAddTraits(picked.contains(node.stableID) ? .isSelected : [])
                    }
                } footer: {
                    Text("The group is a frame around them, with room for its title.")
                }
            }
            .navigationTitle("Group selection").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel", action: done) }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Group") {
                        let ids = nodes.map(\.stableID).filter { picked.contains($0) }
                        Task {
                            await workspace.updateView(viewID) {
                                CanvasEditing.grouping($0, ids: ids, groupID: "group-" + UUID().uuidString) ?? $0
                            }
                            if workspace.problem == nil { done() }
                        }
                    }
                    .disabled(picked.isEmpty)
                }
            }
        }
    }
}

private struct NodeRemoval {
    let id: String
    let question: SessionEnding.Question

    var confirmLabel: String {
        if !question.chats.isEmpty { return String(localized: "Remove and end chat") }
        return question.terminals.isEmpty
            ? String(localized: "Remove node") : String(localized: "Remove and end terminal")
    }
}

func canvasWithoutNode(_ canvas: JSONValue, id: String) -> JSONValue {
    canvas.setting(
        "nodes",
        .array(
            canvas.list("nodes").filter { $0.stableID != id }.map { node in
                // Only a list that names it changes: one written over a group without a list emptied it.
                let ids = node.list("memberIds").compactMap(\.stringValue)
                return ids.contains(id) ? CanvasEditing.withMemberIds(node, ids.filter { $0 != id }) : node
            })
    ).setting("edges", .array(canvas.list("edges").filter { $0.text("from") != id && $0.text("to") != id }))
        .setting("layouts", .array(canvas.list("layouts").map { $0.setting("nodes", $0["nodes"]?.setting(id, nil)) }))
}

private struct CanvasViewport: UIViewRepresentable {
    let canvas: StoredCanvasView?
    let statuses: [String: AgentStatus]
    let tasks: [String: AgentTask]
    let unseen: Set<String>
    let needingYou: Set<String>
    let camera: JSONValue?
    let fit: Int
    let locks: CanvasLocks
    let viewportInsets: UIEdgeInsets
    let open: (String) -> Void
    let menu: (String) -> Void
    let cameraChanged: (JSONValue) -> Void
    var selected: String?
    var select: (String?) -> Void = { _ in }
    var moved: (String, CGRect) -> Void = { _, _ in }
    var selectionMoved: (CGRect?) -> Void = { _ in }
    func makeUIView(context: Context) -> CanvasScrollView { CanvasScrollView() }
    func updateUIView(_ view: CanvasScrollView, context: Context) {
        view.contentInset = viewportInsets
        view.scrollIndicatorInsets = viewportInsets
        view.setAttention(statuses: statuses, unseen: unseen, needingYou: needingYou, tasks: tasks)
        view.open = open
        view.menu = menu
        view.cameraChanged = cameraChanged
        view.select = select
        view.moved = moved
        view.selectionMoved = selectionMoved
        view.canMove = !locks.move
        view.canResize = !locks.resize
        view.setSelection(selected)
        // Only gestures are refused; fitting from the dock moves the camera all the same.
        view.isScrollEnabled = !locks.pan
        view.pinchGestureRecognizer?.isEnabled = !locks.zoom
        view.update(canvas, camera: camera, fit: fit)
    }
}

/// What a canvas draws; the rest of its view changes nothing on screen.
private struct CanvasContent: Equatable {
    var nodes: [StoredNode] = []
    var texts: [StoredCanvasViewTextsItem] = []
    var edges: [StoredCanvasViewEdgesItem] = []

    init(_ canvas: StoredCanvasView?) {
        guard let canvas else { return }
        nodes = canvas.nodes
        texts = canvas.texts
        edges = canvas.edges
    }
}

final class CanvasScrollView: UIScrollView, UIScrollViewDelegate {
    private let surface = CanvasSurface()
    private var content: CanvasContent?
    private var fitToken = -1
    private var restored = false
    private var initialCamera: JSONValue?
    private var adjusting = false
    var open: (String) -> Void = { _ in }
    var menu: (String) -> Void = { _ in }
    var cameraChanged: (JSONValue) -> Void = { _ in }
    var select: (String?) -> Void = { _ in }
    /// A node dragged by its head or by a grip, with the frame it ends at.
    var moved: (String, CGRect) -> Void = { _, _ in }
    /// Where the selection stands in this view, for the bar above it; nil without one or off screen.
    var selectionMoved: (CGRect?) -> Void = { _ in }
    var canMove = true
    var canResize = true
    private let editPan = UIPanGestureRecognizer()
    private let editGate = CanvasEditGate()
    private var edit: CanvasEdit?
    private var reportedFrame: CGRect?
    var visibleNodeCount: Int { surface.accessibilityElements?.count ?? 0 }
    override init(frame: CGRect) {
        super.init(frame: frame)
        delegate = self
        contentInsetAdjustmentBehavior = .never
        minimumZoomScale = 0.1
        maximumZoomScale = 4
        alwaysBounceVertical = true
        alwaysBounceHorizontal = true
        backgroundColor = MobileStyle.canvasColor
        addSubview(surface)
        let opening = UITapGestureRecognizer(target: self, action: #selector(doubleTapped(_:)))
        opening.numberOfTapsRequired = 2
        let selecting = UITapGestureRecognizer(target: self, action: #selector(tapped(_:)))
        selecting.require(toFail: opening)
        addGestureRecognizer(opening)
        addGestureRecognizer(selecting)
        addGestureRecognizer(UILongPressGestureRecognizer(target: self, action: #selector(held(_:))))
        editPan.addTarget(self, action: #selector(dragged(_:)))
        editGate.view = self
        editPan.delegate = editGate
        addGestureRecognizer(editPan)
        panGestureRecognizer.require(toFail: editPan)
        surface.open = { [weak self] id in self?.open(id) }
    }

    func setSelection(_ id: String?) {
        guard surface.selectedID != id else { return }
        surface.selectedID = id
        reportSelection()
    }

    /// The selection's frame in this view's own coordinates, said again whenever the camera or the node moves.
    private func reportSelection() {
        var frame: CGRect?
        if let id = surface.selectedID, let world = surface.frame(of: id) {
            let local = surface.convert(world.offsetBy(dx: -surface.origin.x, dy: -surface.origin.y), to: self)
            let onScreen = local.offsetBy(dx: -bounds.minX, dy: -bounds.minY)
            if onScreen.intersects(CGRect(origin: .zero, size: bounds.size)) { frame = onScreen }
        }
        guard frame != reportedFrame else { return }
        reportedFrame = frame
        let report = selectionMoved
        DispatchQueue.main.async { report(frame) }
    }

    @objc private func doubleTapped(_ gesture: UITapGestureRecognizer) {
        if let id = surface.hit(gesture.location(in: surface)) { open(id) }
    }

    @objc private func dragged(_ gesture: UIPanGestureRecognizer) {
        guard let edit else { return }
        let move = gesture.translation(in: surface)
        let frame = edit.frame(moving: move)
        switch gesture.state {
        case .changed:
            surface.overrides[edit.id] = frame
            reportSelection()
        case .ended:
            moved(edit.id, frame)
            self.edit = nil
        case .cancelled, .failed:
            surface.overrides[edit.id] = nil
            self.edit = nil
            reportSelection()
        default:
            break
        }
    }

    fileprivate func beginEdit(_ gesture: UIGestureRecognizer) -> Bool {
        edit = editStarting(at: gesture.location(in: surface))
        return edit != nil
    }

    /// The edit a drag that starts here makes: a grip outside a corner resizes, the head of the selected node moves it.
    private func editStarting(at point: CGPoint) -> CanvasEdit? {
        guard let id = surface.selectedID, let frame = surface.frame(of: id) else { return nil }
        let world = CGPoint(x: point.x + surface.origin.x, y: point.y + surface.origin.y)
        let reach = 28 / max(zoomScale, 0.1)
        if canResize {
            let corners: [(CGPoint, CanvasEdit.Corner)] = [
                (CGPoint(x: frame.minX, y: frame.minY), .topLeft), (CGPoint(x: frame.maxX, y: frame.minY), .topRight),
                (CGPoint(x: frame.minX, y: frame.maxY), .bottomLeft),
                (CGPoint(x: frame.maxX, y: frame.maxY), .bottomRight),
            ]
            if let corner = corners.first(where: { hypot($0.0.x - world.x, $0.0.y - world.y) <= reach }) {
                return CanvasEdit(id: id, start: frame, corner: corner.1)
            }
        }
        let head = CGRect(x: frame.minX, y: frame.minY, width: frame.width, height: max(CanvasEditing.groupHeader, 32))
        if canMove, head.contains(world) { return CanvasEdit(id: id, start: frame, corner: nil) }
        return nil
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
    func update(_ canvas: StoredCanvasView?, camera: JSONValue?, fit: Int) {
        let document = CanvasContent(canvas)
        if content != document {
            let center = worldCenter
            let hadContent = content != nil
            content = document
            adjusting = true
            setZoomScale(1, animated: false)
            surface.configure(document)
            surface.layoutSelection()
            contentSize = surface.bounds.size
            if hadContent { apply(center: center, zoom: previousZoom) }
            adjusting = false
            if !hadContent {
                restored = false
                initialCamera = camera
                setNeedsLayout()
            }
        }
        if fitToken != fit {
            if fitToken >= 0 {
                restored = false
                initialCamera = nil
            }
            fitToken = fit
            setNeedsLayout()
        }
        updateVisible()
    }
    func setAttention(
        statuses: [String: AgentStatus], unseen: Set<String>, needingYou: Set<String>, tasks: [String: AgentTask] = [:]
    ) {
        guard
            surface.statuses != statuses || surface.tasks != tasks || surface.unseen != unseen
                || surface.needingYou != needingYou
        else { return }
        surface.statuses = statuses
        surface.tasks = tasks
        surface.unseen = unseen
        surface.needingYou = needingYou
        surface.redraw()
    }
    private var previousZoom: CGFloat = 1
    override func layoutSubviews() {
        super.layoutSubviews()
        guard content != nil, bounds.width > 0, bounds.height > 0 else { return }
        if !restored {
            adjusting = true
            if let camera = initialCamera, let center = camera["center"] {
                apply(
                    center: CGPoint(x: center.number("x"), y: center.number("y")),
                    zoom: camera.number("zoom", fallback: 1))
            } else {
                let fitBounds = surface.worldBounds
                let viewport = bounds.inset(by: contentInset)
                let zoom = min(
                    1,
                    min(
                        (viewport.width - 48) / max(1, fitBounds.width),
                        (viewport.height - 48) / max(1, fitBounds.height)))
                apply(center: CGPoint(x: fitBounds.midX, y: fitBounds.midY), zoom: zoom)
            }
            restored = true
            adjusting = false
        }
        updateVisible()
    }
    private var worldCenter: CGPoint {
        CGPoint(
            x: bounds.inset(by: contentInset).midX / zoomScale + surface.origin.x,
            y: bounds.inset(by: contentInset).midY / zoomScale + surface.origin.y)
    }
    private func apply(center: CGPoint, zoom: CGFloat) {
        let center = CGPoint(x: center.x.clamped(), y: center.y.clamped())
        setZoomScale(max(minimumZoomScale, min(maximumZoomScale, zoom)), animated: false)
        contentOffset = CGPoint(
            x: (center.x - surface.origin.x) * zoomScale - contentInset.left - bounds.inset(by: contentInset).width / 2,
            y: (center.y - surface.origin.y) * zoomScale - contentInset.top - bounds.inset(by: contentInset).height / 2)
        previousZoom = zoomScale
    }
    func viewForZooming(in scrollView: UIScrollView) -> UIView? { surface }
    func scrollViewDidZoom(_ scrollView: UIScrollView) { changed() }
    func scrollViewDidScroll(_ scrollView: UIScrollView) { changed() }
    private func changed() {
        updateVisible()
        reportSelection()
        guard restored, !adjusting else { return }
        previousZoom = zoomScale
        let center = worldCenter
        cameraChanged(
            .object(["center": .object(["x": .number(center.x), "y": .number(center.y)]), "zoom": .number(zoomScale)]))
    }
    private func updateVisible() {
        surface.drawingScale = traitCollection.displayScale * zoomScale
        surface.visible = convert(bounds, to: surface)
    }
    @objc private func tapped(_ gesture: UITapGestureRecognizer) {
        let id = surface.hit(gesture.location(in: surface))
        setSelection(id)
        select(id)
    }
    @objc private func held(_ gesture: UILongPressGestureRecognizer) {
        if gesture.state == .began, let id = surface.hit(gesture.location(in: surface)) { menu(id) }
    }
}

private final class CanvasAccessibleNode: UIAccessibilityElement {
    var action: () -> Void = {}
    override func accessibilityActivate() -> Bool {
        action()
        return true
    }
}

private final class CanvasSurface: UIView {
    var origin = CGPoint.zero
    var worldBounds = CGRect(x: 0, y: 0, width: 480, height: 320)
    var drawingScale: CGFloat = 2 {
        didSet { if oldValue != drawingScale { updateDrawing() } }
    }
    var visible = CGRect.zero {
        didSet {
            if oldValue != visible {
                updateDrawing()
                updateAccessibility()
            }
        }
    }
    private let drawing = CanvasDrawing()
    var open: (String) -> Void = { _ in }
    var statuses: [String: AgentStatus] = [:]
    var tasks: [String: AgentTask] = [:]
    var unseen = Set<String>()
    var needingYou = Set<String>()
    private var nodes: [StoredNode] = []
    /// Groups first, so their frames lie under the nodes they hold.
    private var drawOrder: [Int] = []
    private var texts: [StoredCanvasViewTextsItem] = []
    private var edges: [StoredCanvasViewEdgesItem] = []
    private var nodeMap: [String: StoredNode] = [:]
    private var grid: [String: [Int]] = [:]
    private let tile: CGFloat = 800
    override init(frame: CGRect) {
        super.init(frame: frame)
        isOpaque = false
        isAccessibilityElement = false
        addSubview(drawing)
        drawing.paint = { [weak self] context in self?.drawScene(context) }
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
    private func nodeRect(_ node: StoredNode) -> CGRect {
        if let moving = overrides[node.id] { return moving }
        return CGRect(
            x: node.x.clamped(), y: node.y.clamped(), width: max(1, node.w.clamped()), height: max(1, node.h.clamped()))
    }

    /// A node dragged right now, at the frame the drag put it, until the saved canvas comes back.
    var overrides: [String: CGRect] = [:] {
        didSet {
            redraw()
            layoutSelection()
        }
    }

    var selectedID: String? {
        didSet { layoutSelection() }
    }

    private let selection = CanvasSelectionView()

    func frame(of id: String) -> CGRect? {
        nodeMap[id].map(nodeRect)
    }

    func layoutSelection() {
        if selection.superview == nil { addSubview(selection) }
        guard let id = selectedID, let world = frame(of: id) else {
            selection.isHidden = true
            return
        }
        selection.isHidden = false
        selection.frame = world.offsetBy(dx: -origin.x, dy: -origin.y).insetBy(dx: -4, dy: -4)
        bringSubviewToFront(selection)
    }
    private func textRect(_ text: StoredCanvasViewTextsItem) -> CGRect {
        CanvasTextGeometry.rect(
            x: text.x.clamped(), y: text.y.clamped(), size: text.size, text: text.text, maxWidth: text.maxWidth)
    }
    fileprivate func configure(_ canvas: CanvasContent) {
        overrides.removeAll()
        nodes = canvas.nodes
        drawOrder = nodes.indices.sorted { lhs, rhs in
            let lhsGroup = nodes[lhs].kind == .group
            let rhsGroup = nodes[rhs].kind == .group
            return lhsGroup != rhsGroup ? lhsGroup : lhs < rhs
        }
        texts = canvas.texts
        edges = canvas.edges
        nodeMap = Dictionary(nodes.map { ($0.id, $0) }, uniquingKeysWith: { _, last in last })
        worldBounds = nodes.map(nodeRect).reduce(CGRect.null) { $0.union($1) }
        worldBounds = texts.map(textRect).reduce(worldBounds) { $0.union($1) }
        if worldBounds.isNull { worldBounds = CGRect(x: 0, y: 0, width: 480, height: 320) }
        let extent = worldBounds.insetBy(dx: -1800, dy: -1800)
        origin = extent.origin
        frame = CGRect(origin: .zero, size: extent.size)
        grid.removeAll()
        for (index, node) in nodes.enumerated() {
            for key in cells(nodeRect(node)) { grid[key, default: []].append(index) }
        }
        updateDrawing()
        updateAccessibility()
    }
    private func cells(_ rect: CGRect) -> [String] {
        guard !rect.isNull, rect.minX.isFinite, rect.minY.isFinite, rect.maxX.isFinite, rect.maxY.isFinite else {
            return []
        }
        guard [rect.minX, rect.maxX, rect.minY, rect.maxY].allSatisfy({ abs($0) <= 1_000_000_000 }) else {
            return ["large"]
        }
        let x0 = Int(floor(rect.minX / tile))
        let x1 = Int(floor(rect.maxX / tile))
        let y0 = Int(floor(rect.minY / tile))
        let y1 = Int(floor(rect.maxY / tile))
        // Very large frames stay out of the index rather than allocating millions of buckets.
        guard x1 - x0 < 64, y1 - y0 < 64 else { return ["large"] }
        return (x0...x1).flatMap { x in (y0...y1).map { "\(x),\($0)" } }
    }
    private func candidates(_ rect: CGRect) -> [Int] {
        let keys = cells(rect)
        if keys == ["large"] { return Array(nodes.indices) }
        return Set((keys + ["large"]).flatMap { grid[$0] ?? [] }).sorted()
    }
    /// The node under a point, front first; a group only answers on its title band, so a tap inside its frame
    /// reaches what it holds or the canvas.
    func hit(_ point: CGPoint) -> String? {
        let world = CGPoint(x: point.x + origin.x, y: point.y + origin.y)
        let order = Dictionary(uniqueKeysWithValues: drawOrder.enumerated().map { ($1, $0) })
        return candidates(CGRect(origin: world, size: CGSize(width: 1, height: 1)))
            .sorted { order[$0, default: 0] > order[$1, default: 0] }
            .first(where: { index in
                let frame = nodeRect(nodes[index])
                guard nodes[index].kind == .group else { return frame.contains(world) }
                return CGRect(x: frame.minX, y: frame.minY, width: frame.width, height: CanvasEditing.groupHeader)
                    .contains(world)
            }).map { nodes[$0].id }
    }
    func redraw() { drawing.setNeedsDisplay() }
    private func updateDrawing() {
        // A canvas-sized backing image grows with distant nodes. Only the viewport gets pixels.
        drawing.contentScaleFactor = max(0.05, drawingScale)
        let viewport = visible.intersection(bounds)
        drawing.frame = viewport.isNull ? .zero : viewport
        drawing.setNeedsDisplay()
    }
    private func drawScene(_ context: CGContext) {
        let viewport = visible.offsetBy(dx: origin.x, dy: origin.y).insetBy(dx: -96, dy: -96)
        context.translateBy(x: -origin.x - drawing.frame.minX, y: -origin.y - drawing.frame.minY)
        let visibleIndices = Set(candidates(viewport))
        for index in drawOrder where visibleIndices.contains(index) && nodes[index].kind == .group {
            drawGroup(nodes[index], viewport: viewport)
        }
        drawEdges(viewport: viewport)
        for index in drawOrder where visibleIndices.contains(index) && nodes[index].kind != .group {
            let node = nodes[index]
            let frame = nodeRect(node)
            guard frame.intersects(viewport) else { continue }
            let path = UIBezierPath(roundedRect: frame, cornerRadius: 16)
            let accent = node.kind == .note ? nil : MobileStyle.nodeAccentColor(node.accent ?? "")
            if node.kind == .note {
                MobileStyle.notePaperColor(accent: node.accent ?? "", color: node.color ?? "").setFill()
            } else {
                MobileStyle.panelColor.setFill()
            }
            path.fill()
            // A note wears its color as paper; any other node on its edge, as the desktop draws it.
            (accent?.withAlphaComponent(0.6) ?? UIColor.separator).setStroke()
            path.lineWidth = accent == nil ? 1 : 1.5
            path.stroke()
            let id = node.id
            if needingYou.contains(id) || statuses[id] == .running || unseen.contains(id) {
                let color: UIColor =
                    needingYou.contains(id)
                    ? MobileStyle.statusNeedsYouColor
                    : statuses[id] == .running ? MobileStyle.statusRunningColor : MobileStyle.accentColor
                color.setFill()
                UIBezierPath(ovalIn: CGRect(x: frame.maxX - 28, y: frame.minY + 20, width: 10, height: 10)).fill()
            }
            drawText(
                node.title,
                rect: CGRect(
                    x: frame.minX + 20, y: frame.minY + 18, width: frame.width - 40, height: tasks[id] == nil ? 50 : 30),
                font: .preferredFont(forTextStyle: .headline), color: .label)
            if let task = tasks[id] {
                // The line into a task's node says so on the desktop; here the node carries the word itself.
                let status = task.status
                drawText(
                    String(localized: "Task: \(TaskMark.word(status))", comment: "%@ is the status of the task"),
                    rect: CGRect(x: frame.minX + 20, y: frame.minY + 50, width: frame.width - 40, height: 24),
                    font: .preferredFont(forTextStyle: .caption1), color: AgentWorkLook(taskStatus: status).uiColor)
            }
            let detail =
                node.kind == .note
                ? node.body ?? ""
                : ProjectKinds.label(node.kind.rawValue)
                    + ((node.url ?? "").isEmpty ? "" : "\n" + (node.url ?? ""))
            drawText(
                detail,
                rect: CGRect(
                    x: frame.minX + 20, y: frame.minY + 74, width: frame.width - 40, height: max(0, frame.height - 94)),
                font: .preferredFont(forTextStyle: .body), color: .secondaryLabel)
        }
        for text in texts {
            let frame = textRect(text)
            if frame.intersects(viewport) {
                let size = CanvasTextGeometry.fontSize(text.size)
                drawText(
                    text.text, rect: frame,
                    font: text.bold == true ? .boldSystemFont(ofSize: size) : .systemFont(ofSize: size), color: .label,
                    wraps: true)
            }
        }
    }
    private func drawGroup(_ group: StoredNode, viewport: CGRect) {
        let frame = nodeRect(group)
        guard frame.intersects(viewport) else { return }
        let collapsed = group.collapsed == true
        let tint = MobileStyle.nodeAccentColor(group.accent ?? "") ?? MobileStyle.accentColor
        let path = UIBezierPath(roundedRect: frame, cornerRadius: 18)
        tint.withAlphaComponent(collapsed ? 0.14 : 0.06).setFill()
        path.fill()
        tint.withAlphaComponent(0.45).setStroke()
        path.lineWidth = 1.5
        path.stroke()
        let font = UIFont.preferredFont(forTextStyle: .subheadline).withWeight(.semibold)
        let title = group.title
        let width = min(frame.width - 24, (title as NSString).size(withAttributes: [.font: font]).width + 20)
        let chip = CGRect(x: frame.minX + 12, y: frame.minY + 8, width: max(0, width), height: font.lineHeight + 8)
        tint.withAlphaComponent(0.22).setFill()
        UIBezierPath(roundedRect: chip, cornerRadius: chip.height / 2).fill()
        drawText(title, rect: chip.insetBy(dx: 10, dy: 4), font: font, color: tint)
    }

    /// Lines between nodes. One an agent reads along is amber and carries its label in a chip halfway.
    private func drawEdges(viewport: CGRect) {
        for edge in edges {
            guard let from = nodeMap[edge.from], let to = nodeMap[edge.to] else { continue }
            let a = nodeRect(from)
            let b = nodeRect(to)
            guard a.union(b).intersects(viewport) else { continue }
            let context = CanvasEditing.isContext(edge, nodes: nodeMap)
            let color = context ? MobileStyle.statusNeedsYouColor : UIColor.tertiaryLabel
            let start = CGPoint(x: a.midX, y: a.midY)
            let end = CGPoint(x: b.midX, y: b.midY)
            let line = UIBezierPath()
            line.move(to: start)
            line.addLine(to: end)
            line.lineWidth = context ? 2 : 1.5
            color.setStroke()
            line.stroke()
            guard let label = edge.label, !label.isEmpty else { continue }
            let font = UIFont.preferredFont(forTextStyle: .caption1).withWeight(.semibold)
            let size = (label as NSString).size(withAttributes: [.font: font])
            let chip = CGRect(
                x: (start.x + end.x) / 2 - size.width / 2 - 8, y: (start.y + end.y) / 2 - size.height / 2 - 3,
                width: size.width + 16, height: size.height + 6)
            MobileStyle.canvasColor.setFill()
            let shape = UIBezierPath(roundedRect: chip, cornerRadius: chip.height / 2)
            shape.fill()
            color.setStroke()
            shape.lineWidth = 1
            shape.stroke()
            drawText(label, rect: chip.insetBy(dx: 8, dy: 3), font: font, color: color)
        }
    }

    private func drawText(_ text: String, rect: CGRect, font: UIFont, color: UIColor, wraps: Bool = false) {
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineBreakMode = wraps ? .byWordWrapping : .byTruncatingTail
        (text as NSString).draw(
            in: rect, withAttributes: [.font: font, .foregroundColor: color, .paragraphStyle: paragraph])
    }
    private func updateAccessibility() {
        let viewport = visible.offsetBy(dx: origin.x, dy: origin.y)
        accessibilityElements = drawOrder.filter(Set(candidates(viewport)).contains).compactMap {
            index -> CanvasAccessibleNode? in

            let node = nodes[index]
            let rect = nodeRect(node)
            guard rect.intersects(viewport) else { return nil }
            let element = CanvasAccessibleNode(accessibilityContainer: self)
            let title = node.title
            let kind = ProjectKinds.label(node.kind.rawValue)
            if let task = tasks[node.id] {
                let word = TaskMark.word(task.status)
                element.accessibilityLabel = String(
                    localized: "\(title), \(kind), task \(word)",
                    comment: "A node on a canvas: its title, its kind and the status of its task")
            } else {
                element.accessibilityLabel = "\(title), \(kind)"
            }
            element.accessibilityTraits = .button
            element.accessibilityFrameInContainerSpace = rect.offsetBy(dx: -origin.x, dy: -origin.y)
            element.action = { [weak self] in self?.open(node.id) }
            return element
        }
    }
}

private final class CanvasDrawing: UIView {
    var paint: (CGContext) -> Void = { _ in }
    override init(frame: CGRect) {
        super.init(frame: frame)
        isOpaque = false
        isUserInteractionEnabled = false
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
    override func draw(_ rect: CGRect) { if let context = UIGraphicsGetCurrentContext() { paint(context) } }
}

/// Where a text of a canvas stands, estimated from its size as `textRect` in the desktop's `edge-lines.ts` does, so a
/// heading of 96 takes the room on the phone that it takes there.
/// The glass bar above the selected node: open it, draw a line from it, group it, color it, and the rest of its menu.
private struct CanvasSelectionBar<More: View>: View {
    let open: () -> Void
    let line: () -> Void
    let group: () -> Void
    let color: () -> Void
    let clear: () -> Void
    @ViewBuilder let more: () -> More

    var body: some View {
        HStack(spacing: 0) {
            button("maximize-2", String(localized: "Open"), action: open)
            button("spline", String(localized: "Line"), action: line)
            button("group", String(localized: "Group"), action: group)
            button("palette", String(localized: "Color"), action: color)
            Menu {
                more()
            } label: {
                LucideIcon(name: "ellipsis", size: 18).frame(width: 44, height: 44)
            }
            .accessibilityLabel(Text("More"))
            button("x", String(localized: "Deselect"), action: clear)
        }
        .foregroundStyle(MobileStyle.text)
        .padding(.horizontal, 4)
        .frame(height: 50)
        .glassEffect(.regular.interactive(), in: .capsule)
    }

    private func button(_ icon: String, _ label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            LucideIcon(name: icon, size: 18).frame(width: 44, height: 44).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(verbatim: label))
    }
}

/// A drag on the selected node: by its head it moves, by a grip it resizes from that corner, never below a small
/// node's size.
struct CanvasEdit {
    enum Corner { case topLeft, topRight, bottomLeft, bottomRight }

    let id: String
    let start: CGRect
    let corner: Corner?

    static let minimum = CGSize(width: 120, height: 80)

    func frame(moving move: CGPoint) -> CGRect {
        guard let corner else { return start.offsetBy(dx: move.x, dy: move.y) }
        var minX = start.minX
        var minY = start.minY
        var maxX = start.maxX
        var maxY = start.maxY
        switch corner {
        case .topLeft:
            minX = min(start.minX + move.x, maxX - Self.minimum.width)
            minY = min(start.minY + move.y, maxY - Self.minimum.height)
        case .topRight:
            maxX = max(start.maxX + move.x, minX + Self.minimum.width)
            minY = min(start.minY + move.y, maxY - Self.minimum.height)
        case .bottomLeft:
            minX = min(start.minX + move.x, maxX - Self.minimum.width)
            maxY = max(start.maxY + move.y, minY + Self.minimum.height)
        case .bottomRight:
            maxX = max(start.maxX + move.x, minX + Self.minimum.width)
            maxY = max(start.maxY + move.y, minY + Self.minimum.height)
        }
        return CGRect(x: minX, y: minY, width: maxX - minX, height: maxY - minY).integral
    }
}

/// Lets the drag that edits begin only on the selected node's head or grips, so every other drag pans.
private final class CanvasEditGate: NSObject, UIGestureRecognizerDelegate {
    weak var view: CanvasScrollView?

    func gestureRecognizerShouldBegin(_ gesture: UIGestureRecognizer) -> Bool {
        view?.beginEdit(gesture) ?? false
    }
}

/// The outline of the selected node, with a grip outside each corner.
private final class CanvasSelectionView: UIView {
    private let grips = (0..<4).map { _ in UIView() }

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        layer.borderColor = UIColor.white.cgColor
        layer.borderWidth = 2
        layer.cornerRadius = 14
        for grip in grips {
            grip.backgroundColor = .white
            grip.layer.borderColor = MobileStyle.canvasColor.cgColor
            grip.layer.borderWidth = 2
            grip.layer.cornerRadius = 7
            addSubview(grip)
        }
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func layoutSubviews() {
        super.layoutSubviews()
        let side: CGFloat = 14
        let points = [
            CGPoint(x: 0, y: 0), CGPoint(x: bounds.width, y: 0), CGPoint(x: 0, y: bounds.height),
            CGPoint(x: bounds.width, y: bounds.height),
        ]
        for (grip, point) in zip(grips, points) {
            grip.frame = CGRect(x: point.x - side / 2, y: point.y - side / 2, width: side, height: side)
        }
    }
}

enum CanvasTextGeometry {
    /// A size from a hand-edited file stays one a font can be made at.
    static func fontSize(_ size: Double) -> CGFloat { CGFloat(Swift.max(1, Swift.min(512, size.isFinite ? size : 16))) }

    static func rect(x: Double, y: Double, size: Double, text: String, maxWidth: Double?) -> CGRect {
        let size = Double(fontSize(size))
        let widths = text.split(separator: "\n", omittingEmptySubsequences: false).map {
            Double($0.count) * size * 0.55
        }
        let width = maxWidth.flatMap { $0.isFinite && $0 > 0 ? $0 : nil } ?? Swift.max(40, (widths.max() ?? 0) + 8)
        let available = Swift.max(1, width - 8)
        let lines = widths.reduce(0) { $0 + Swift.max(1, ($1 / available).rounded(.up)) }
        return CGRect(x: x, y: y, width: width, height: lines * size * 1.25 + 4)
    }
}

extension BinaryFloatingPoint {
    /// Keeps a coordinate from a hand-edited file where the scroll view and the tile index can still hold it.
    fileprivate func clamped() -> Self { Swift.max(-10_000_000, Swift.min(10_000_000, self)) }
}

extension UIFont {
    fileprivate func withWeight(_ weight: UIFont.Weight) -> UIFont { .systemFont(ofSize: pointSize, weight: weight) }
}
