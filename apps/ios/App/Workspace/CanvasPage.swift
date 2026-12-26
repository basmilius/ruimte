import RuimtePulsar
import RuimteShared
import SwiftUI
import UIKit

/// A canvas state set from outside its gestures, for the design harness: a selection, selecting more, or a line on its
/// way from one node to another.
struct CanvasPreset {
    var selection: [String] = []
    var selectingMore = false
    var line: CanvasLinePreset?
    var listed = false
    /// A node opened over the canvas, as a double tap opens it.
    var opened: String?
}

struct CanvasLinePreset: Equatable {
    let from: String
    let to: String
}

extension EnvironmentValues {
    /// The preset of a canvas the harness cannot hand a page itself, such as the one beside the iPad's sidebar.
    @Entry var canvasPreset = CanvasPreset()
}

struct CanvasPage: View {
    @Environment(\.scenePhase) private var scenePhase
    let workspace: MobileWorkspace
    let viewID: String
    private let linePreset: CanvasLinePreset?
    private let openedPreset: String?
    @State private var presetOpened = false
    @State private var selectedID: String?
    @State private var adding = false
    @State private var addingKind = "chat"
    @State private var listed = false
    @State private var fit = 0
    @State private var renameID: String?
    @State private var name = ""
    @State private var linkID: String?
    @State private var groupingID: String?
    @State private var savingLayout = false
    @State private var layoutName = ""
    @State private var removal: NodeRemoval?
    @State private var showingSettings = false
    /// The nodes a tap picked, which the glass bar above them acts on.
    @State private var selection: [String]
    /// Each tap adds a node to the selection or takes it out again, until the bar closes it.
    @State private var selectingMore: Bool
    /// The selected node shows its ports, and a drag from one draws a line to the node it ends on.
    @State private var drawingLine: Bool
    @State private var selectionFrame: CGRect?
    @State private var barWidth: CGFloat = 0
    @State private var previews: CanvasTerminalPreviews
    /// The part of the canvas on screen, in canvas coordinates, which the minimap frames.
    @State private var shownWorld: CGRect?
    /// A point the minimap asked the canvas to look at, counted so the same point asked twice moves it again.
    @State private var look: CanvasLook?
    @AppStorage(Settings.canvasMinimap) private var minimap

    /// What stands under the title while the canvas shows, as the page that opened it says.
    private let subtitle: String?

    init(workspace: MobileWorkspace, viewID: String, subtitle: String? = nil, preset: CanvasPreset = CanvasPreset()) {
        self.workspace = workspace
        self.viewID = viewID
        self.subtitle = subtitle
        linePreset = preset.line
        _selection = State(initialValue: preset.line.map { [$0.from] } ?? preset.selection)
        _selectingMore = State(initialValue: preset.selectingMore)
        _drawingLine = State(initialValue: preset.line != nil)
        _listed = State(initialValue: preset.listed)
        _previews = State(initialValue: CanvasTerminalPreviews(client: workspace.client))
        openedPreset = preset.opened
    }

    /// The terminals on this canvas whose shell the machine knows, which their cards show the screen of.
    private var followedShells: Set<String> {
        Set(nodes.filter { $0.text("kind") == "terminal" }.map(\.stableID))
            .intersection(workspace.session.attention.knownShells)
    }

    /// The screens are read here without observing them: new output repaints only its card, through `previews.changed`.
    private var faces: [String: CanvasNodeFace] {
        let attention = workspace.session.attention
        return CanvasNodeFaces.make(
            canvas,
            sources: CanvasFaceSources(
                statuses: attention.statuses, needingYou: Set(status.needsYou), unseen: attention.unseen,
                waits: attention.waits, activity: attention.activity,
                providers: attention.agents.mapValues(\.provider), tasks: tasks, screens: previews.lines))
    }

    /// The newest task each node was opened with.
    private var tasks: [String: AgentTask] {
        workspace.session.tasks.tasks.values.reduce(into: [:]) { marks, task in
            if marks[task.childId].map({ $0.createdAt <= task.createdAt }) ?? true {
                marks[task.childId] = task
            }
        }
    }

    private var canvas: JSONValue { workspace.view(viewID) }
    private var nodes: [JSONValue] { canvas.list("nodes") }
    /// What the collapsed groups hold, which the canvas leaves out and the list does not.
    private var hidden: Set<String> { CanvasEditing.hiddenIDs(in: canvas) }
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
                CanvasNodeList(workspace: workspace, viewID: viewID, open: { selectedID = $0 }) { node in
                    nodeActions(node)
                }
                .pageBottomBar {
                    Spacer()
                    Button {
                        listed = false
                    } label: {
                        Label(String(localized: "Show canvas"), lucideIcon: "layout-dashboard")
                    }
                }
            } else if workspace.ready {
                MobileScrollViewport { insets in
                    CanvasViewport(
                        canvas: workspace.storedView(viewID)?.canvas, hidden: hidden,
                        statuses: workspace.session.attention.statuses, tasks: tasks, faces: faces, previews: previews,
                        unseen: workspace.session.attention.unseen,
                        needingYou: Set(status.needsYou), camera: workspace.camera(for: viewID), fit: fit,
                        locks: locks, viewportInsets: insets,
                        open: { selectedID = $0 },
                        cameraChanged: { workspace.setCamera($0, viewID: viewID) },
                        selected: selection,
                        selectingMore: selectingMore,
                        drawingLine: drawingLine,
                        line: linePreset,
                        select: { ids in
                            selection = ids
                            drawingLine = false
                            if ids.isEmpty { selectingMore = false }
                        },
                        carried: { CanvasEditing.carried(by: $0, in: canvas) },
                        moved: { id, frame in
                            Task { await workspace.updateView(viewID) { CanvasEditing.placing($0, id: id, at: frame) } }
                        },
                        linked: link,
                        selectionMoved: { selectionFrame = $0 },
                        nodeMenu: nodeMenu,
                        look: look,
                        shownMoved: { shownWorld = $0 }
                    )
                }
                .overlay { selectionBar }
                .overlay(alignment: .bottomLeading) {
                    if minimap, let shownWorld, !nodes.isEmpty {
                        CanvasMinimap(
                            canvas: canvas, shown: shownWorld,
                            needingYou: Set(status.needsYou), panLocked: locks.pan
                        ) { point in
                            look = CanvasLook(center: point, count: (look?.count ?? 0) + 1)
                        }
                        .padding(.leading, MobileDevice.isPad ? 20 : 12).padding(.bottom, MobileDevice.isPad ? 24 : 8)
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
        .onDisappear {
            workspace.flushCameras()
            previews.stopAll()
        }
        .onChange(of: followedShells) { _, shells in previews.follow(listed ? [] : shells) }
        .onChange(of: listed) { _, listed in previews.follow(listed ? [] : followedShells) }
        .onChange(of: scenePhase) { _, phase in
            if phase != .active { workspace.flushCameras() }
        }
        .onChange(of: Set(nodes.map(\.stableID)).subtracting(hidden)) { _, ids in
            selection = selection.filter(ids.contains)
            if selection.isEmpty {
                selectingMore = false
                drawingLine = false
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if !listed {
                CanvasDock(
                    status: status, locks: locks, layouts: CanvasEditing.layoutNames(canvas),
                    add: compose,
                    fit: fitCanvas,
                    openNext: { selectedID = status.next(after: selectedID) },
                    setLocks: { workspace.setLocks($0, viewID: viewID) },
                    applyLayout: { name in
                        Task { await workspace.updateView(viewID) { CanvasEditing.applyingLayout($0, name: name) } }
                    },
                    deleteLayout: { name in
                        Task { await workspace.updateView(viewID) { CanvasEditing.deletingLayout($0, name: name) } }
                    },
                    saveLayout: saveLayout
                )
                .disabled(!workspace.ready)
            }
        }
        .modifier(
            PhoneSubtitle(text: listed ? "\(workspace.title) · \(String(localized: "Canvas as a list"))" : subtitle)
        )
        .toolbar {
            ToolbarItem(id: "canvas.actions", placement: .topBarTrailing) { canvasMenu }
        }
        .navigationDestination(item: $selectedID) { id in
            if let node = workspace.item(id), nodes.contains(where: { $0.stableID == id }) {
                ProjectItemPage(workspace: workspace, item: node, canvasName: canvas.text("name"))
                    .toolbar { NeedsYouToolbarItem(nodeID: id) }
            }
        }
        .mobileSheet(isPresented: $adding) {
            CanvasAddSheet(
                workspace: workspace, viewID: viewID, kind: addingKind, center: cameraCenter,
                added: { id in
                    selection = [id]
                    selectingMore = false
                    drawingLine = false
                })
        }
        .mobileSheet(isPresented: $showingSettings) {
            if let item = workspace.item(viewID) { ViewSettingsSheet(workspace: workspace, item: item) }
        }
        .alert("Rename node", isPresented: $renameID.isPresent()) {
            TextField("Title", text: $name)
            Button("Save") {
                let id = renameID
                let title = name.trimmingCharacters(in: .whitespacesAndNewlines)
                renameID = nil
                guard !title.isEmpty else { return }
                Task {
                    await workspace.updateView(viewID) { view in
                        view.setting(
                            "nodes",
                            .array(
                                view.list("nodes").map {
                                    $0.stableID == id
                                        ? $0.setting("title", .string(title)).setting("titleSource", .string("user"))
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
        .mobileSheet(isPresented: $groupingID.isPresent()) {
            if let groupingID {
                CanvasGroupSheet(workspace: workspace, viewID: viewID, firstID: groupingID) { self.groupingID = nil }
            }
        }
        .alert(
            removal?.ids.count ?? 0 > 1
                ? String(localized: "Remove these nodes from the canvas?")
                : String(localized: "Remove this node from the canvas?"),
            isPresented: $removal.isPresent(),
            presenting: removal
        ) { pending in
            Button(pending.confirmLabel, role: .destructive) {
                removal = nil
                Task {
                    let outcome = await workspace.updateView(viewID, ending: pending.question) { view in
                        pending.ids.reduce(view) { canvasWithoutNode($0, id: $1) }
                    }
                    if outcome.isKept { selection.removeAll { pending.ids.contains($0) } }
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
        .onAppear {
            AppUsage.screen(.screenCanvas)
            previews.follow(listed ? [] : followedShells)
            // A destination is pushed on a change of its item, so a preset node is opened once the page stands.
            if let openedPreset, !presetOpened {
                presetOpened = true
                Task { selectedID = openedPreset }
            }
        }
    }

    /// The canvas's own menu: fitting and listing it, its locks and layouts, and its settings.
    private var canvasMenu: some View {
        Menu {
            Section {
                Button(String(localized: "Fit canvas"), lucideIcon: "scan", action: fitCanvas)
                Button(
                    listed ? String(localized: "Show canvas") : String(localized: "Show as a list"),
                    lucideIcon: listed ? "layout-dashboard" : "list"
                ) {
                    listed.toggle()
                }
                Toggle(isOn: $minimap) {
                    Label(String(localized: "Minimap"), lucideIcon: "map")
                }
            }
            Section {
                Button(
                    locks.all ? String(localized: "Unlock everything") : String(localized: "Lock everything"),
                    lucideIcon: locks.all ? "lock-open" : "lock"
                ) {
                    workspace.setLocks(locks.locking(everything: !locks.all), viewID: viewID)
                }
                Button(String(localized: "Save current layout"), lucideIcon: "layout-template", action: saveLayout)
            }
            Section {
                Button(String(localized: "View settings"), lucideIcon: "sliders-horizontal") { showingSettings = true }
            }
        } label: {
            Image(lucide: "ellipsis")
        }
        .accessibilityLabel("Canvas actions")
        .disabled(!workspace.ready)
    }

    /// The glass bar above what is selected: one node's tools, or what several can do together. A line on its way
    /// has no bar, so nothing stands between the ports and the nodes.
    @ViewBuilder private var selectionBar: some View {
        GeometryReader { geometry in
            if let frame = selectionFrame, !drawingLine, let first = selection.first,
                let node = nodes.first(where: { $0.stableID == first })
            {
                let half = barWidth / 2 + 12
                Group {
                    if selectingMore {
                        CanvasMultiSelectionBar(
                            count: selection.count,
                            canGroup: selection.contains { id in
                                nodes.contains { $0.stableID == id && $0.text("kind") != "group" }
                            },
                            group: groupSelected, remove: { askRemoval(selection) }, close: clearSelection)
                    } else {
                        CanvasSelectionBar(
                            canDuplicate: node.text("kind") != "design"
                                && ProjectKinds.editsOnCanvas(node.text("kind")),
                            open: { selectedID = first },
                            line: { drawingLine = true },
                            group: { selectingMore = true },
                            duplicate: { duplicate(first) }
                        ) {
                            nodeActions(node)
                        }
                    }
                }
                .fixedSize()
                .onGeometryChange(for: CGFloat.self) {
                    $0.size.width
                } action: {
                    barWidth = $0
                }
                .position(
                    x: min(max(frame.midX, half), max(half, geometry.size.width - half)),
                    y: max(frame.minY - 34, geometry.safeAreaInsets.top + 30))
            }
        }
        // The frame comes from the canvas, which runs under the bars, so the bar is placed in the same space.
        .ignoresSafeArea()
    }

    /// The middle of what the canvas shows, where a new node lands.
    private var cameraCenter: CGPoint? {
        workspace.camera(for: viewID)?["center"].map { CGPoint(x: $0.number("x"), y: $0.number("y")) }
    }

    /// A canvas without a kept camera opens fitted, so one the list stood in for does too.
    private func fitCanvas() {
        workspace.setCamera(.null, viewID: viewID)
        listed = false
        fit += 1
    }

    private func clearSelection() {
        selection = []
        selectingMore = false
        drawingLine = false
    }

    private func saveLayout() {
        layoutName = ""
        savingLayout = true
    }

    private func groupSelected() {
        let ids = selection
        let groupID = "group-" + UUID().uuidString
        Task {
            let outcome = await workspace.updateView(viewID) {
                CanvasEditing.grouping($0, ids: ids, groupID: groupID) ?? $0
            }
            guard outcome.isKept, nodes.contains(where: { $0.stableID == groupID }) else { return }
            selection = [groupID]
            selectingMore = false
        }
    }

    private func duplicate(_ id: String) {
        let kind = nodes.first { $0.stableID == id }?.text("kind") ?? "node"
        let copyID = kind + "-" + UUID().uuidString
        Task {
            let outcome = await workspace.updateView(viewID) {
                CanvasEditing.duplicating($0, id: id, copyID: copyID) ?? $0
            }
            if outcome.isKept, nodes.contains(where: { $0.stableID == copyID }) { selection = [copyID] }
        }
    }

    private func link(from source: String, to target: String, side: String) {
        drawingLine = false
        Task {
            await workspace.updateView(viewID) {
                CanvasEditing.linking($0, from: source, to: target, fromSide: side) { "edge-" + UUID().uuidString }
            }
        }
    }

    private func askRemoval(_ ids: [String]) {
        Task {
            let items = ids.compactMap(workspace.item)
            let question = await SessionEnding.question(for: items, client: workspace.client)
            removal = NodeRemoval(ids: ids, question: question)
        }
    }

    private func compose(_ kind: String) {
        addingKind = kind
        adding = true
    }

    /// A node's menu where SwiftUI draws it: the list's rows and the selection bar's more.
    @ViewBuilder private func nodeActions(_ node: JSONValue) -> some View {
        let kind = node.text("kind")
        ForEach(Array(CanvasNodeAction.sections(for: node).enumerated()), id: \.offset) { _, actions in
            Section {
                ForEach(actions, id: \.self) { action in
                    let label = action.label(kind: kind)
                    switch action {
                    case .color:
                        Menu {
                            Picker(label.title, selection: colorBinding(node)) {
                                ForEach(RuimteColors.nodeAccentNames, id: \.self) { accent in
                                    Label {
                                        Text(CanvasColors.name(accent))
                                    } icon: {
                                        Image(uiImage: CanvasColors.swatch(accent))
                                    }
                                    .tag(Optional(accent))
                                }
                                Text("None").tag(String?.none)
                            }
                        } label: {
                            Label(label.title, lucideIcon: label.icon)
                        }
                    case .snooze:
                        let snoozes = workspace.session.snoozes
                        SnoozeMenu(until: snoozes.until(node.stableID)) {
                            snoozes.snooze(node.stableID, until: $0)
                        } wake: {
                            snoozes.clear(node.stableID)
                        }
                    default:
                        Button(label.title, lucideIcon: label.icon, role: action == .delete ? .destructive : nil) {
                            perform(action, node)
                        }
                    }
                }
            }
        }
    }

    /// The same menu as UIKit draws it, for a long press on the canvas, which lifts the node out of it.
    private func nodeMenu(_ id: String) -> UIMenu? {
        guard let node = nodes.first(where: { $0.stableID == id }) else { return nil }
        let kind = node.text("kind")
        let sections = CanvasNodeAction.sections(for: node).map { actions in
            UIMenu(
                options: .displayInline,
                children: actions.map { action -> UIMenuElement in
                    let label = action.label(kind: kind)
                    let image = UIImage.lucide(label.icon)
                    switch action {
                    case .color:
                        return UIMenu(title: label.title, image: image, children: colorActions(node))
                    case .snooze:
                        return UIMenu(title: label.title, image: image, children: snoozeActions(node))
                    default:
                        return UIAction(
                            title: label.title, image: image, attributes: action == .delete ? .destructive : []
                        ) { _ in perform(action, node) }
                    }
                })
        }
        return UIMenu(children: sections)
    }

    private func colorActions(_ node: JSONValue) -> [UIMenuElement] {
        let picked = CanvasColors.picked(node)
        let accents = RuimteColors.nodeAccentNames.map { accent in
            UIAction(
                title: CanvasColors.name(accent), image: CanvasColors.swatch(accent),
                state: picked == accent ? .on : .off
            ) { _ in setColor(node, accent) }
        }
        let none = UIAction(title: String(localized: "None"), state: picked == nil ? .on : .off) { _ in
            setColor(node, nil)
        }
        return accents + [UIMenu(options: .displayInline, children: [none])]
    }

    private func snoozeActions(_ node: JSONValue) -> [UIMenuElement] {
        let snoozes = workspace.session.snoozes
        let id = node.stableID
        let now = Date.now
        let choices = SnoozeChoice.allCases.map { choice in
            let date = choice.until(from: now)
            return UIAction(title: choice.title, subtitle: SnoozeChoice.moment(date, from: now)) { _ in
                snoozes.snooze(id, until: date)
            }
        }
        guard snoozes.until(id) != nil else { return choices }
        let wake = UIAction(title: String(localized: "End snooze"), image: UIImage.lucide("alarm-clock-off")) { _ in
            snoozes.clear(id)
        }
        return choices + [UIMenu(options: .displayInline, children: [wake])]
    }

    private func colorBinding(_ node: JSONValue) -> Binding<String?> {
        Binding(get: { CanvasColors.picked(node) }, set: { setColor(node, $0) })
    }

    private func setColor(_ node: JSONValue, _ accent: String?) {
        Task {
            await workspace.updateView(viewID) { CanvasEditing.coloring($0, id: node.stableID, accent: accent) }
        }
    }

    private func perform(_ action: CanvasNodeAction, _ node: JSONValue) {
        let id = node.stableID
        switch action {
        case .open: selectedID = id
        case .openAsView: Task { await promote(node) }
        case .rename:
            name = node.text("title")
            renameID = id
        case .linkAsContext: linkID = id
        case .groupSelection:
            // The list has no canvas to tap more nodes on, so it picks them in a sheet.
            if listed {
                groupingID = id
            } else {
                selection = [id]
                selectingMore = true
                drawingLine = false
            }
        case .delete: askRemoval([id])
        case .color, .snooze: break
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
                                let outcome = await workspace.updateView(viewID) {
                                    CanvasEditing.linking($0, from: sourceID, to: node.stableID) {
                                        "edge-" + UUID().uuidString
                                    }
                                }
                                if outcome.isKept { done() }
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
            .toolbar { ToolbarItem(placement: .topBarTrailing) { CloseButton(action: done) } }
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
enum CanvasColors {
    static func picked(_ node: JSONValue) -> String? {
        node.text("kind") == "note"
            ? RuimteColors.notePaper(accent: node.text("accent"), color: node.text("color"))
            : RuimteColors.nodeAccents[node.text("accent")] == nil ? nil : node.text("accent")
    }

    /// A dot of the accent for a menu row, in its own color rather than the menu's tint.
    @MainActor static func swatch(_ accent: String) -> UIImage {
        let color = MobileStyle.nodeAccentColor(accent) ?? MobileStyle.accentColor
        return UIGraphicsImageRenderer(size: CGSize(width: 16, height: 16)).image { _ in
            color.setFill()
            UIBezierPath(ovalIn: CGRect(x: 1, y: 1, width: 14, height: 14)).fill()
        }
        .withRenderingMode(.alwaysOriginal)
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
                ToolbarItem(placement: .cancellationAction) { CloseButton(action: done) }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Group") {
                        let ids = nodes.map(\.stableID).filter { picked.contains($0) }
                        Task {
                            let outcome = await workspace.updateView(viewID) {
                                CanvasEditing.grouping($0, ids: ids, groupID: "group-" + UUID().uuidString) ?? $0
                            }
                            if outcome.isKept { done() }
                        }
                    }
                    .disabled(picked.isEmpty)
                }
            }
        }
    }
}

private struct NodeRemoval {
    let ids: [String]
    let question: SessionEnding.Question

    var confirmLabel: String {
        let several = ids.count > 1
        if !question.chats.isEmpty {
            return question.chats.count > 1
                ? String(localized: "Remove and end chats") : String(localized: "Remove and end chat")
        }
        if !question.terminals.isEmpty {
            return question.terminals.count > 1
                ? String(localized: "Remove and end terminals") : String(localized: "Remove and end terminal")
        }
        return several ? String(localized: "Remove nodes") : String(localized: "Remove node")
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

/// A point of the canvas to bring to the middle of the screen; `count` tells a second ask for the same point apart.
struct CanvasLook: Equatable {
    let center: CGPoint
    let count: Int
}

private struct CanvasViewport: UIViewRepresentable {
    let canvas: StoredCanvasView?
    let hidden: Set<String>
    let statuses: [String: AgentStatus]
    let tasks: [String: AgentTask]
    let faces: [String: CanvasNodeFace]
    let previews: CanvasTerminalPreviews
    let unseen: Set<String>
    let needingYou: Set<String>
    let camera: JSONValue?
    let fit: Int
    let locks: CanvasLocks
    let viewportInsets: UIEdgeInsets
    let open: (String) -> Void
    let cameraChanged: (JSONValue) -> Void
    var selected: [String] = []
    var selectingMore = false
    var drawingLine = false
    var line: CanvasLinePreset?
    var select: ([String]) -> Void = { _ in }
    var carried: (String) -> Set<String> = { _ in [] }
    var moved: (String, CGRect) -> Void = { _, _ in }
    /// A line drawn from a port of the first node, on the side named last, to the second.
    var linked: (String, String, String) -> Void = { _, _, _ in }
    var selectionMoved: (CGRect?) -> Void = { _ in }
    var nodeMenu: (String) -> UIMenu? = { _ in nil }
    var look: CanvasLook?
    var shownMoved: (CGRect) -> Void = { _ in }
    func makeUIView(context: Context) -> CanvasScrollView { CanvasScrollView() }
    func updateUIView(_ view: CanvasScrollView, context: Context) {
        view.contentInset = viewportInsets
        view.scrollIndicatorInsets = viewportInsets
        view.setAttention(statuses: statuses, unseen: unseen, needingYou: needingYou, tasks: tasks)
        view.setFaces(faces)
        previews.changed = { [weak view] screens, ids in view?.setScreens(screens, of: ids) }
        view.shownMoved = shownMoved
        view.open = open
        view.cameraChanged = cameraChanged
        view.select = select
        view.carried = carried
        view.moved = moved
        view.linked = linked
        view.selectionMoved = selectionMoved
        view.nodeMenu = nodeMenu
        view.canMove = !locks.move
        view.canResize = !locks.resize
        view.setSelection(selected, more: selectingMore, line: drawingLine)
        // Only gestures are refused; fitting from the dock moves the camera all the same.
        view.isScrollEnabled = !locks.pan
        view.pinchGestureRecognizer?.isEnabled = !locks.zoom
        view.update(canvas, hidden: hidden, camera: camera, fit: fit)
        if let look { view.look(look) }
        if let line, drawingLine { view.showLine(from: line.from, to: line.to) }
    }
}

/// What a canvas draws; the rest of its view changes nothing on screen.
private struct CanvasContent: Equatable {
    var nodes: [StoredNode] = []
    var texts: [StoredCanvasViewTextsItem] = []
    var edges: [StoredCanvasViewEdgesItem] = []

    /// A line to a node in `hidden` goes with it, since a line is drawn only between two nodes that are.
    init(_ canvas: StoredCanvasView?, hidden: Set<String>) {
        guard let canvas else { return }
        nodes = canvas.nodes.filter { !hidden.contains($0.id) }
        texts = canvas.texts.filter { !hidden.contains($0.id) }
        edges = canvas.edges
    }
}

/// What a drag on the canvas does once it began on the selection: edit the node's frame, or draw a line from a port.
private enum CanvasDrag {
    /// With where everything a moved group carries stood when the drag began.
    case edit(CanvasEdit, carrying: [String: CGRect])
    case line(from: String, side: CanvasSide)
}

/// The side of a node a port stands on, by the name the desktop writes in `fromSide`.
enum CanvasSide: String, CaseIterable {
    case top, right, bottom, left

    func point(on frame: CGRect) -> CGPoint {
        switch self {
        case .top: CGPoint(x: frame.midX, y: frame.minY)
        case .right: CGPoint(x: frame.maxX, y: frame.midY)
        case .bottom: CGPoint(x: frame.midX, y: frame.maxY)
        case .left: CGPoint(x: frame.minX, y: frame.midY)
        }
    }

    /// The side of `frame` that faces `point`, as a line from it would leave.
    static func facing(_ point: CGPoint, from frame: CGRect) -> CanvasSide {
        let dx = (point.x - frame.midX) / max(frame.width, 1)
        let dy = (point.y - frame.midY) / max(frame.height, 1)
        if abs(dx) > abs(dy) { return dx < 0 ? .left : .right }
        return dy < 0 ? .top : .bottom
    }
}

final class CanvasScrollView: UIScrollView, UIScrollViewDelegate, UIContextMenuInteractionDelegate {
    private let surface = CanvasSurface()
    private var content: CanvasContent?
    private var fitToken = -1
    private var restored = false
    private var initialCamera: JSONValue?
    private var adjusting = false
    var open: (String) -> Void = { _ in }
    var cameraChanged: (JSONValue) -> Void = { _ in }
    var select: ([String]) -> Void = { _ in }
    /// The ids of what a move of this node takes along.
    var carried: (String) -> Set<String> = { _ in [] }
    /// A node dragged by its head or by a grip, with the frame it ends at.
    var moved: (String, CGRect) -> Void = { _, _ in }
    var linked: (String, String, String) -> Void = { _, _, _ in }
    /// Where the selection stands in this view, for the bar above it; nil without one or off screen.
    var selectionMoved: (CGRect?) -> Void = { _ in }
    /// The menu a long press on a node opens, lifting the node out of the canvas.
    var nodeMenu: (String) -> UIMenu? = { _ in nil }
    var canMove = true
    var canResize = true
    /// The part of the canvas on screen, in canvas coordinates, said again whenever the camera moves.
    var shownMoved: (CGRect) -> Void = { _ in }
    private var reportedShown: CGRect?
    private var lookCount = 0
    private let editPan = UIPanGestureRecognizer()
    private let editGate = CanvasEditGate()
    private var drag: CanvasDrag?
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
        addInteraction(UIContextMenuInteraction(delegate: self))
        editPan.addTarget(self, action: #selector(dragged(_:)))
        editGate.view = self
        editPan.delegate = editGate
        addGestureRecognizer(editPan)
        panGestureRecognizer.require(toFail: editPan)
        surface.open = { [weak self] id in self?.open(id) }
    }

    /// Which nodes are selected, whether a tap adds to them, and whether the one selected shows its ports.
    func setSelection(_ ids: [String], more: Bool = false, line: Bool = false) {
        guard surface.selectedIDs != ids || surface.selectingMore != more || surface.drawingLine != line else { return }
        surface.setSelection(ids, more: more, line: line)
        reportSelection()
    }

    /// A line on its way from one node to another, as if a finger drew it there.
    func showLine(from source: String, to target: String) {
        guard surface.draft?.target != target, let from = surface.frame(of: source),
            let to = surface.frame(of: target)
        else { return }
        let side = CanvasSide.facing(CGPoint(x: to.midX, y: to.midY), from: from)
        let end = CanvasSide.facing(side.point(on: from), from: to).point(on: to)
        surface.draft = CanvasLineDraft(start: side.point(on: from), end: end, target: target)
    }

    /// The frame of what is selected in this view's own coordinates, said again whenever the camera or a node moves.
    private func reportSelection() {
        var frame: CGRect?
        let world = surface.selectedIDs.compactMap(surface.frame(of:)).reduce(CGRect.null) { $0.union($1) }
        if !world.isNull {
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
        switch drag {
        case .edit(let edit, let carrying): dragEdit(edit, carrying: carrying, gesture)
        case .line(let source, let side): dragLine(from: source, side: side, gesture)
        case nil: break
        }
    }

    private func dragEdit(_ edit: CanvasEdit, carrying: [String: CGRect], _ gesture: UIPanGestureRecognizer) {
        var frame = edit.frame(moving: gesture.translation(in: surface))
        if edit.corner == nil {
            let moving = Set(carrying.keys).union([edit.id])
            let aligned = CanvasEditing.aligning(
                frame, to: surface.frames(except: moving), tolerance: 8 / max(zoomScale, 0.1))
            frame = aligned.frame
            surface.guides = gesture.state == .changed ? aligned.guides : []
        }
        switch gesture.state {
        case .changed:
            var overrides = carrying.mapValues {
                $0.offsetBy(dx: frame.minX - edit.start.minX, dy: frame.minY - edit.start.minY)
            }
            overrides[edit.id] = frame
            surface.overrides = overrides
            reportSelection()
        case .ended:
            moved(edit.id, frame)
            drag = nil
        case .cancelled, .failed:
            surface.overrides = [:]
            surface.guides = []
            drag = nil
            reportSelection()
        default:
            break
        }
    }

    private func dragLine(from source: String, side: CanvasSide, _ gesture: UIPanGestureRecognizer) {
        let point = gesture.location(in: surface)
        let world = CGPoint(x: point.x + surface.origin.x, y: point.y + surface.origin.y)
        switch gesture.state {
        case .began, .changed:
            guard let frame = surface.frame(of: source) else { return }
            let target = surface.hit(point).flatMap { $0 == source ? nil : $0 }
            surface.draft = CanvasLineDraft(start: side.point(on: frame), end: world, target: target)
        case .ended:
            let target = surface.draft?.target
            surface.draft = nil
            drag = nil
            if let target { linked(source, target, side.rawValue) }
        case .cancelled, .failed:
            surface.draft = nil
            drag = nil
        default:
            break
        }
    }

    fileprivate func beginDrag(_ gesture: UIGestureRecognizer) -> Bool {
        drag = dragStarting(at: gesture.location(in: surface))
        return drag != nil
    }

    /// What a drag that starts here does. Drawing a line, a port or the node itself starts one from the side nearest
    /// the finger; otherwise a grip outside a corner resizes and the head of the selected node moves it.
    private func dragStarting(at point: CGPoint) -> CanvasDrag? {
        guard surface.selectedIDs.count == 1, !surface.selectingMore, let id = surface.selectedIDs.first,
            let frame = surface.frame(of: id)
        else { return nil }
        let world = CGPoint(x: point.x + surface.origin.x, y: point.y + surface.origin.y)
        let reach = 28 / max(zoomScale, 0.1)
        if surface.drawingLine {
            let nearest = CanvasSide.allCases.min {
                hypot($0.point(on: frame).x - world.x, $0.point(on: frame).y - world.y)
                    < hypot($1.point(on: frame).x - world.x, $1.point(on: frame).y - world.y)
            }
            guard let nearest else { return nil }
            let port = nearest.point(on: frame)
            let near = hypot(port.x - world.x, port.y - world.y) <= reach
            return near || frame.contains(world) ? .line(from: id, side: nearest) : nil
        }
        return editStarting(id: id, frame: frame, world: world, reach: reach).map { edit in
            .edit(edit, carrying: edit.corner == nil ? surface.frames(of: carried(id)) : [:])
        }
    }

    /// The edit a drag that starts here makes: a grip outside a corner resizes, the head of the selected node moves it.
    private func editStarting(id: String, frame: CGRect, world: CGPoint, reach: CGFloat) -> CanvasEdit? {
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
    func update(_ canvas: StoredCanvasView?, hidden: Set<String> = [], camera: JSONValue?, fit: Int) {
        let document = CanvasContent(canvas, hidden: hidden)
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
    func setFaces(_ faces: [String: CanvasNodeFace]) {
        guard surface.faces != faces else { return }
        surface.faces = faces
        surface.redraw()
    }
    func setScreens(_ screens: [String: [String]], of ids: Set<String>) {
        surface.setScreens(screens, of: ids)
    }

    /// Brings a point to the middle of the screen at the zoom the canvas has, as a tap or drag on the minimap asks.
    func look(_ look: CanvasLook) {
        guard look.count != lookCount else { return }
        lookCount = look.count
        // A view that stands anew is handed the last point again, which the one before it already looked at.
        guard restored else { return }
        apply(center: look.center, zoom: zoomScale)
        changed()
    }

    private func reportShown() {
        let viewport = bounds.inset(by: contentInset)
        guard restored, viewport.width > 0, viewport.height > 0 else { return }
        let world = CGRect(
            x: viewport.minX / zoomScale + surface.origin.x, y: viewport.minY / zoomScale + surface.origin.y,
            width: viewport.width / zoomScale, height: viewport.height / zoomScale)
        guard world != reportedShown else { return }
        reportedShown = world
        let report = shownMoved
        DispatchQueue.main.async { report(world) }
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
        reportShown()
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
        reportShown()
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
    /// A tap selects the node under it, or nothing. While selecting more it adds a node or takes it out again.
    @objc private func tapped(_ gesture: UITapGestureRecognizer) {
        let id = surface.hit(gesture.location(in: surface))
        var ids = id.map { [$0] } ?? []
        if surface.selectingMore {
            guard let id else { return }
            ids = surface.selectedIDs
            if let index = ids.firstIndex(of: id) { ids.remove(at: index) } else { ids.append(id) }
        }
        setSelection(ids, more: surface.selectingMore && !ids.isEmpty)
        select(ids)
    }

    func contextMenuInteraction(
        _ interaction: UIContextMenuInteraction, configurationForMenuAtLocation location: CGPoint
    ) -> UIContextMenuConfiguration? {
        guard drag == nil, let id = surface.hit(convert(location, to: surface)), let menu = nodeMenu(id) else {
            return nil
        }
        return UIContextMenuConfiguration(identifier: id as NSString, previewProvider: nil) { _ in menu }
    }

    func contextMenuInteraction(
        _ interaction: UIContextMenuInteraction, configuration: UIContextMenuConfiguration,
        highlightPreviewForItemWithIdentifier identifier: any NSCopying
    ) -> UITargetedPreview? {
        lifted(identifier)
    }

    func contextMenuInteraction(
        _ interaction: UIContextMenuInteraction, configuration: UIContextMenuConfiguration,
        dismissalPreviewForItemWithIdentifier identifier: any NSCopying
    ) -> UITargetedPreview? {
        lifted(identifier)
    }

    /// The node alone, cut out of the canvas, for the menu to lift instead of the whole canvas.
    private func lifted(_ identifier: any NSCopying) -> UITargetedPreview? {
        guard let id = (identifier as? NSString).map(String.init), let world = surface.frame(of: id) else { return nil }
        let rect = surface.convert(world.offsetBy(dx: -surface.origin.x, dy: -surface.origin.y), to: self)
        guard let snapshot = resizableSnapshotView(from: rect, afterScreenUpdates: false, withCapInsets: .zero) else {
            return nil
        }
        let parameters = UIPreviewParameters()
        parameters.backgroundColor = .clear
        parameters.visiblePath = UIBezierPath(roundedRect: snapshot.bounds, cornerRadius: 16 * zoomScale)
        return UITargetedPreview(
            view: snapshot, parameters: parameters,
            target: UIPreviewTarget(container: self, center: CGPoint(x: rect.midX, y: rect.midY)))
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
    var tasks: [String: AgentTask] = [:] {
        didSet { if oldValue != tasks { updateAccessibility() } }
    }
    var unseen = Set<String>()
    var needingYou = Set<String>()
    var faces: [String: CanvasNodeFace] = [:]
    private var nodes: [StoredNode] = []
    /// Groups first, so their frames lie under the nodes they hold.
    private var drawOrder: [Int] = []
    private var texts: [StoredCanvasViewTextsItem] = []
    private var edges: [StoredCanvasViewEdgesItem] = []
    private var edgeLines: [CanvasEdgeLine] = []
    /// The command of each terminal, which its card shows until its screen holds text.
    private var terminalCommands: [String: String] = [:]
    private var nodeMap: [String: StoredNode] = [:]
    private var grid: [String: [Int]] = [:]
    private let tile: CGFloat = 800
    override init(frame: CGRect) {
        super.init(frame: frame)
        isOpaque = false
        isAccessibilityElement = false
        addSubview(drawing)
        drawing.paint = { [weak self] context, dirty in self?.drawScene(context, dirty: dirty) }
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
    private func nodeRect(_ node: StoredNode) -> CGRect {
        if let moving = overrides[node.id] { return moving }
        return CGRect(
            x: node.x.clamped(), y: node.y.clamped(), width: max(1, node.w.clamped()), height: max(1, node.h.clamped()))
    }

    /// What is dragged right now, at the frame the drag put it, until the saved canvas comes back.
    var overrides: [String: CGRect] = [:] {
        didSet {
            redraw()
            layoutSelection()
        }
    }

    private(set) var selectedIDs: [String] = []
    private(set) var selectingMore = false
    private(set) var drawingLine = false
    private var outlines: [CanvasSelectionView] = []
    private let targetOutline = CanvasSelectionView(style: .target)
    private let guideLayer = CAShapeLayer()
    private let draftLayer = CAShapeLayer()

    /// The lines a dragged node lines up along, in canvas coordinates.
    var guides: [CanvasEditing.Guide] = [] {
        didSet { if oldValue != guides { layoutGuides() } }
    }

    /// A line on its way from a port, and the node it would end on.
    var draft: CanvasLineDraft? {
        didSet { if oldValue != draft { layoutSelection() } }
    }

    func setSelection(_ ids: [String], more: Bool, line: Bool) {
        selectedIDs = ids
        selectingMore = more
        drawingLine = line
        if !line { draft = nil }
        layoutSelection()
    }

    func frame(of id: String) -> CGRect? {
        nodeMap[id].map(nodeRect)
    }

    /// Every node's frame but the dragged ones, for a drag to line up with.
    func frames(except ids: Set<String>) -> [CGRect] {
        nodes.filter { !ids.contains($0.id) }.map(nodeRect)
    }

    /// Where these nodes and texts stand, by id; what the canvas does not draw is left out.
    func frames(of ids: Set<String>) -> [String: CGRect] {
        let placed = nodes.map { ($0.id, nodeRect($0)) } + texts.map { ($0.id, textRect($0)) }
        return Dictionary(placed.filter { ids.contains($0.0) }, uniquingKeysWith: { first, _ in first })
    }

    /// An outline around each selected node. One node alone has its grips, or its ports while a line is drawn from
    /// it; several have their outlines only.
    func layoutSelection() {
        let frames = selectedIDs.compactMap(frame(of:))
        while outlines.count < frames.count {
            let outline = CanvasSelectionView(style: .selected)
            addSubview(outline)
            outlines.append(outline)
        }
        let single = frames.count == 1 && !selectingMore
        for (index, outline) in outlines.enumerated() {
            guard index < frames.count else {
                outline.isHidden = true
                continue
            }
            outline.isHidden = false
            outline.frame = frames[index].offsetBy(dx: -origin.x, dy: -origin.y).insetBy(dx: -4, dy: -4)
            outline.handles = !single ? .none : drawingLine ? .ports : .grips
            bringSubviewToFront(outline)
        }
        if targetOutline.superview == nil { addSubview(targetOutline) }
        if let target = draft?.target, let world = frame(of: target) {
            targetOutline.isHidden = false
            targetOutline.frame = world.offsetBy(dx: -origin.x, dy: -origin.y).insetBy(dx: -6, dy: -6)
            bringSubviewToFront(targetOutline)
        } else {
            targetOutline.isHidden = true
        }
        layoutDraft()
    }

    private func layoutDraft() {
        draftLayer.strokeColor = MobileStyle.textColor.resolvedColor(with: traitCollection).cgColor
        if draftLayer.superlayer == nil {
            draftLayer.fillColor = nil
            draftLayer.lineWidth = 2
            draftLayer.lineDashPattern = [6, 5]
            draftLayer.lineCap = .round
            layer.addSublayer(draftLayer)
        }
        guard let draft else {
            draftLayer.path = nil
            return
        }
        let start = CGPoint(x: draft.start.x - origin.x, y: draft.start.y - origin.y)
        let end = CGPoint(x: draft.end.x - origin.x, y: draft.end.y - origin.y)
        let path = UIBezierPath()
        path.move(to: start)
        let bend = max(abs(end.x - start.x), abs(end.y - start.y)) / 2
        path.addCurve(
            to: end, controlPoint1: CGPoint(x: start.x - (end.x < start.x ? bend : -bend), y: start.y),
            controlPoint2: CGPoint(x: end.x, y: end.y - (end.y > start.y ? bend : -bend)))
        draftLayer.path = path.cgPath
        draftLayer.zPosition = 10
    }

    private func layoutGuides() {
        guideLayer.strokeColor =
            MobileStyle.textColor.resolvedColor(with: traitCollection).withAlphaComponent(0.6).cgColor
        if guideLayer.superlayer == nil {
            guideLayer.lineWidth = 1.5
            guideLayer.lineDashPattern = [4, 4]
            guideLayer.zPosition = 9
            layer.addSublayer(guideLayer)
        }
        let path = UIBezierPath()
        for guide in guides {
            let along = guide.position - (guide.vertical ? origin.x : origin.y)
            let start = guide.start - (guide.vertical ? origin.y : origin.x) - 24
            let end = guide.end - (guide.vertical ? origin.y : origin.x) + 24
            path.move(to: guide.vertical ? CGPoint(x: along, y: start) : CGPoint(x: start, y: along))
            path.addLine(to: guide.vertical ? CGPoint(x: along, y: end) : CGPoint(x: end, y: along))
        }
        guideLayer.path = guides.isEmpty ? nil : path.cgPath
    }
    private func textRect(_ text: StoredCanvasViewTextsItem) -> CGRect {
        if let moving = overrides[text.id] { return moving }
        return CanvasTextGeometry.rect(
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
        edgeLines = CanvasEdgeRoute.lines(edges, nodes: Set(nodeMap.keys))
        terminalCommands = Dictionary(
            nodes.filter { $0.kind == .terminal }.map { ($0.id, $0.command ?? "") },
            uniquingKeysWith: { first, _ in first })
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

    /// Puts new screens on these terminals' cards and repaints only those on screen.
    func setScreens(_ screens: [String: [String]], of ids: Set<String>) {
        let changed = CanvasNodeFaces.update(&faces, screens: screens, of: ids, commands: terminalCommands)
        let shown = drawing.frame.offsetBy(dx: origin.x, dy: origin.y)
        for id in changed {
            guard let frame = frame(of: id)?.insetBy(dx: -2, dy: -2), frame.intersects(shown) else { continue }
            drawing.setNeedsDisplay(frame.offsetBy(dx: -shown.minX, dy: -shown.minY))
        }
    }
    private func updateDrawing() {
        // A canvas-sized backing image grows with distant nodes. Only the viewport gets pixels.
        drawing.contentScaleFactor = max(0.05, drawingScale)
        let viewport = visible.intersection(bounds)
        drawing.frame = viewport.isNull ? .zero : viewport
        drawing.setNeedsDisplay()
    }
    private func drawScene(_ context: CGContext, dirty: CGRect) {
        let dirtyWorld = dirty.offsetBy(dx: origin.x + drawing.frame.minX, dy: origin.y + drawing.frame.minY)
        let viewport = visible.offsetBy(dx: origin.x, dy: origin.y).insetBy(dx: -96, dy: -96)
            .intersection(dirtyWorld.insetBy(dx: -96, dy: -96))
        guard !viewport.isNull else { return }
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
            CanvasNodeCard.draw(node, frame: frame, face: faces[node.id])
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
        // A group is a quiet frame unless a person gave it a color.
        let accent = MobileStyle.nodeAccentColor(group.accent ?? "")
        let path = UIBezierPath(roundedRect: frame, cornerRadius: 18)
        (accent ?? .label).withAlphaComponent(collapsed ? 0.1 : accent == nil ? 0.025 : 0.06).setFill()
        path.fill()
        (accent?.withAlphaComponent(0.45) ?? UIColor.label.withAlphaComponent(0.14)).setStroke()
        path.lineWidth = 1.5
        path.stroke()
        // The group's head band, which a tap selects it by, holds its icon and title.
        let font = UIFont.systemFont(ofSize: 15, weight: .semibold)
        let band = CGRect(x: frame.minX, y: frame.minY, width: frame.width, height: CanvasEditing.groupHeader)
        let color = accent ?? MobileStyle.mutedColor
        let glyph: CGFloat = 16
        CanvasNodeCard.drawIcon(
            "group", in: CGRect(x: band.minX + 14, y: band.midY - glyph / 2, width: glyph, height: glyph), color: color)
        let title = CGRect(
            x: band.minX + 14 + glyph + 8, y: band.midY - font.lineHeight / 2,
            width: max(0, band.width - 28 - glyph - 8), height: font.lineHeight)
        drawText(group.title, rect: title, font: font, color: color)
    }

    /// Lines between nodes, as the desktop routes them when nothing stands in the way: out of the sides the two nodes
    /// face, at right angles with rounded corners, into a head at the node read from. Two edges one each way are one
    /// line with a head at both ends. One an agent reads along is amber and carries its label in a chip halfway.
    private func drawEdges(viewport: CGRect) {
        var batch = CanvasEdgeBatch()
        for line in edgeLines {
            let edge = edges[line.edge]
            let back = line.back.map { edges[$0] }
            guard let from = nodeMap[edge.from], let to = nodeMap[edge.to] else { continue }
            let a = nodeRect(from)
            let b = nodeRect(to)
            guard CanvasEdgeRoute.reaches(a, b, into: viewport) else { continue }
            let context = CanvasEditing.isContext(edge, nodes: nodeMap)
            let color = CanvasEdgeBatch.color(context: context)
            let sides = CanvasEdgeRoute.facingSides(a, b, from: edge.fromSide?.rawValue, to: edge.toSide?.rawValue)
            let gap: CGFloat = 6
            let start = CanvasEdgeRoute.push(CanvasEdgeRoute.sidePoint(a, sides.from), sides.from, gap)
            let end = CanvasEdgeRoute.push(CanvasEdgeRoute.sidePoint(b, sides.to), sides.to, gap)
            let points = CanvasEdgeRoute.legs(from: start, fromSide: sides.from, to: end, toSide: sides.to)
            batch.style(context: context)
            batch.lines.append(CanvasEdgeRoute.rounded(points, radius: 12))
            CanvasEdgeRoute.addHead(at: end, side: sides.to, to: batch.heads)
            if back != nil { CanvasEdgeRoute.addHead(at: start, side: sides.from, to: batch.heads) }
            guard let label = edge.label ?? back?.label, !label.isEmpty else { continue }
            // A chip covers the lines drawn before it, so they are stroked first.
            batch.flush()
            let middle = CanvasEdgeRoute.middle(of: points)
            let font = UIFont.preferredFont(forTextStyle: .caption1).withWeight(.semibold)
            let size = (label as NSString).size(withAttributes: [.font: font])
            let chip = CGRect(
                x: middle.x - size.width / 2 - 8, y: middle.y - size.height / 2 - 3,
                width: size.width + 16, height: size.height + 6)
            MobileStyle.canvasColor.setFill()
            let shape = UIBezierPath(roundedRect: chip, cornerRadius: chip.height / 2)
            shape.fill()
            color.setStroke()
            shape.lineWidth = 1
            shape.stroke()
            drawText(label, rect: chip.insetBy(dx: 8, dy: 3), font: font, color: color)
        }
        batch.flush()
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

/// The lines of one look stroked as one path, one stroke instead of one per line. A change of look strokes what came
/// before, so lines of different looks still lie over each other in edge order.
private struct CanvasEdgeBatch {
    private(set) var lines = UIBezierPath()
    private(set) var heads = UIBezierPath()
    private var context = false

    /// Amber for a line an agent reads along.
    static func color(context: Bool) -> UIColor { context ? MobileStyle.statusNeedsYouColor : .tertiaryLabel }

    mutating func style(context: Bool) {
        if context != self.context { flush() }
        self.context = context
    }

    mutating func flush() {
        guard !lines.isEmpty else { return }
        let width: CGFloat = context ? 2 : 1.5
        Self.color(context: context).setStroke()
        lines.lineWidth = width
        lines.lineCapStyle = .round
        lines.stroke()
        heads.lineWidth = width
        heads.lineCapStyle = .round
        heads.lineJoinStyle = .round
        heads.stroke()
        lines = UIBezierPath()
        heads = UIBezierPath()
    }
}

private final class CanvasDrawing: UIView {
    /// Paints what lies in the rect, in the view's coordinates; the rest of the view keeps what it showed.
    var paint: (CGContext, CGRect) -> Void = { _, _ in }
    override init(frame: CGRect) {
        super.init(frame: frame)
        isOpaque = false
        isUserInteractionEnabled = false
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
    override func draw(_ rect: CGRect) { if let context = UIGraphicsGetCurrentContext() { paint(context, rect) } }
}

/// The glass bar above the selected node: open it, draw a line from it, select more to group it with, duplicate it,
/// and the rest of its menu. A tap beside it on the canvas selects nothing again.
private struct CanvasSelectionBar<More: View>: View {
    let canDuplicate: Bool
    let open: () -> Void
    let line: () -> Void
    let group: () -> Void
    let duplicate: () -> Void
    @ViewBuilder let more: () -> More

    var body: some View {
        HStack(spacing: 0) {
            CanvasBarButton(icon: "maximize-2", label: String(localized: "Open"), action: open)
            CanvasBarButton(icon: "spline", label: String(localized: "Line"), action: line)
            CanvasBarButton(icon: "group", label: String(localized: "Group"), action: group)
            CanvasBarButton(icon: "copy", label: String(localized: "Duplicate"), action: duplicate)
                .disabled(!canDuplicate)
            Menu {
                more()
            } label: {
                LucideIcon(name: "ellipsis", size: 18).frame(width: 44, height: 44)
            }
            .accessibilityLabel(Text("More"))
        }
        .modifier(CanvasBarSurface())
    }
}

/// The bar while selecting more: how many are picked, grouping them, removing them and stopping.
private struct CanvasMultiSelectionBar: View {
    let count: Int
    let canGroup: Bool
    let group: () -> Void
    let remove: () -> Void
    let close: () -> Void

    var body: some View {
        HStack(spacing: 0) {
            Text("\(count) selected")
                .font(.callout.weight(.semibold))
                .monospacedDigit()
                .padding(.leading, 12).padding(.trailing, 6)
            CanvasBarButton(icon: "group", label: String(localized: "Group selection"), action: group)
                .disabled(!canGroup)
            CanvasBarButton(icon: "trash", label: String(localized: "Remove"), action: remove)
            CanvasBarButton(icon: "x", label: String(localized: "Deselect"), action: close)
        }
        .modifier(CanvasBarSurface())
    }
}

private struct CanvasBarButton: View {
    let icon: String
    let label: String
    let action: () -> Void
    @Environment(\.isEnabled) private var enabled

    var body: some View {
        Button(action: action) {
            LucideIcon(name: icon, size: 18).frame(width: 44, height: 44).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .opacity(enabled ? 1 : 0.4)
        .accessibilityLabel(Text(verbatim: label))
    }
}

private struct CanvasBarSurface: ViewModifier {
    func body(content: Content) -> some View {
        content
            .foregroundStyle(MobileStyle.text)
            .padding(.horizontal, 4)
            .frame(height: 50)
            .glassEffect(.regular.interactive(), in: .capsule)
    }
}

/// A line drawn from a port, in canvas coordinates, and the node under its end.
struct CanvasLineDraft: Equatable {
    var start: CGPoint
    var end: CGPoint
    var target: String?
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

/// Lets the drag that edits begin only on the selected node's head, grips or ports, so every other drag pans.
private final class CanvasEditGate: NSObject, UIGestureRecognizerDelegate {
    weak var view: CanvasScrollView?

    func gestureRecognizerShouldBegin(_ gesture: UIGestureRecognizer) -> Bool {
        view?.beginDrag(gesture) ?? false
    }
}

/// The outline of a selected node, with a grip outside each corner or a port on each side, or the dashed outline of
/// the node a line would end on.
private final class CanvasSelectionView: UIView {
    enum Style { case selected, target }
    enum Handles { case none, grips, ports }

    private let outline = CAShapeLayer()
    private let grips = (0..<4).map { _ in UIView() }
    private let ports = (0..<4).map { _ in UIView() }

    var handles = Handles.none {
        didSet { if oldValue != handles { setNeedsLayout() } }
    }

    init(style: Style) {
        super.init(frame: .zero)
        isUserInteractionEnabled = false
        outline.fillColor = nil
        outline.lineWidth = 2
        if style == .target { outline.lineDashPattern = [6, 5] }
        layer.addSublayer(outline)
        for grip in grips {
            grip.backgroundColor = MobileStyle.textColor
            grip.layer.borderWidth = 2
            grip.layer.cornerRadius = 7
            addSubview(grip)
        }
        for port in ports {
            port.backgroundColor = MobileStyle.canvasColor
            port.layer.borderWidth = 2
            port.layer.cornerRadius = 7
            addSubview(port)
        }
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func layoutSubviews() {
        super.layoutSubviews()
        outline.frame = bounds
        outline.path = UIBezierPath(roundedRect: bounds, cornerRadius: 14).cgPath
        // A layer holds one resolved color. UIKit lays out again when a trait read here changes.
        let ink = MobileStyle.textColor.resolvedColor(with: traitCollection).cgColor
        let ground = MobileStyle.canvasColor.resolvedColor(with: traitCollection).cgColor
        outline.strokeColor = ink
        for grip in grips { grip.layer.borderColor = ground }
        for port in ports { port.layer.borderColor = ink }
        let side: CGFloat = 14
        let corners = [
            CGPoint(x: 0, y: 0), CGPoint(x: bounds.width, y: 0), CGPoint(x: 0, y: bounds.height),
            CGPoint(x: bounds.width, y: bounds.height),
        ]
        for (grip, point) in zip(grips, corners) {
            grip.isHidden = handles != .grips
            grip.frame = CGRect(x: point.x - side / 2, y: point.y - side / 2, width: side, height: side)
        }
        for (port, side) in zip(ports, CanvasSide.allCases) {
            let point = side.point(on: bounds)
            port.isHidden = handles != .ports
            port.frame = CGRect(x: point.x - 7, y: point.y - 7, width: 14, height: 14)
        }
    }
}

/// Where a text of a canvas stands, estimated from its size as `textRect` in the desktop's `edge-lines.ts` does, so a
/// heading of 96 takes the room on the phone that it takes there.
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
