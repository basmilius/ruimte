import RuimtePulsar
import SwiftUI

/// A project's list on the iPhone, as its part of the desktop's sidebar: the views in the project's order, the nodes
/// that run under an unfolded canvas, and on each row its draft dot, process warning, shared mark and status.
struct PhoneProjectList: View {
    let workspace: MobileWorkspace
    let state: ProjectListState
    let views: [ProjectItem]
    /// The open view, which keeps its row while a chat nobody wrote in would otherwise leave the list.
    let selectedID: String?
    let open: (String) -> Void
    let act: (ProjectRowAction, ProjectItem) -> Void
    /// The rows above the views in the iPad's sidebar: the project's name.
    var header: AnyView?
    var highlightedID: String?
    /// The iPhone's project page rather than the iPad's sidebar: page rows with the state glyph before the title and
    /// the time or count after it.
    var page = false

    var body: some View {
        let rows = WorkspaceViewSections.rows(views)
        let sources = markSources
        List {
            if let header { header }
            Section {
                ForEach(rows) { row in
                    switch row {
                    case .divider(_, let title, let isFirst):
                        ProjectListDivider(title: title, isFirst: isFirst, page: page)
                            .listRowSeparator(.hidden)
                            .allowsHitTesting(false)
                            .accessibilityHidden(title == nil)
                    case .view(let item):
                        ProjectListCell(
                            workspace: workspace, item: item, state: state, sources: sources,
                            highlightedID: highlightedID, page: page, open: open, act: act)
                    }
                }
                .onMove { indices, destination in move(rows.map(\.id), from: indices, to: destination) }
            }
            .listSectionSeparator(.hidden)
            .listRowBackground(Color.clear)
        }
        .modifier(ProjectListSurface(page: page))
        .environment(\.viewArtworkSource, workspace.artworkSource)
        .contentMargins(.top, header == nil ? 0 : nil, for: .scrollContent)
        .contentMargins(.bottom, 24, for: .scrollContent)
        .accessibilityIdentifier("workspace.views")
        .task(id: DraftMarks(chats: ProjectListLogic.chatIDs(views), elsewhere: workspace.session.drafts.holding)) {
            state.readDrafts(machineID: workspace.session.machine.id, chatIDs: ProjectListLogic.chatIDs(views))
        }
    }

    private struct DraftMarks: Equatable {
        let chats: [String]
        let elsewhere: Set<String>
    }

    private var markSources: ProjectMarkSources {
        let attention = workspace.session.attention
        let delegated = workspace.session.tasks.delegated(attention)
        return ProjectMarkSources(
            statuses: attention.statuses, unseen: attention.unseen.subtracting(delegated.held),
            delegating: attention.delegating.union(delegated.working), childAsks: delegated.asking,
            background: attention.activity.compactMapValues { $0.background.isEmpty ? nil : $0.background },
            drafts: state.drafts, warnings: workspace.session.alerts.nodes,
            silentSince: workspace.session.alerts.silentSince, 
            stops: attention.stops.merging(delegated.stops) { own, _ in own },
            shared: Set(workspace.header?.shared ?? []),
            snoozes: workspace.session.snoozes.standing, waits: attention.waits, finishedAt: attention.finishedAt,
            runningShells: attention.runningShells, providers: attention.agents.mapValues(\.provider))
    }

    private func move(_ expectedIDs: [String], from indices: IndexSet, to destination: Int) {
        let selectedID = selectedID
        Task {
            await workspace.edit { document in
                guard
                    let reordered = WorkspaceViewSections.moving(
                        document.list("views"), expectedIDs: expectedIDs, from: indices, to: destination,
                        listed: { WorkspaceViewSections.isListed($0, selectedID: selectedID) })
                else { return document }
                return document.setting("views", .array(reordered))
            }
        }
    }
}

/// What parts two sections of the list: a line, unless nothing stands above it, and the name of the section if it has one.
private struct ProjectListDivider: View {
    let title: String?
    let isFirst: Bool
    let page: Bool

    var body: some View {
        if page {
            VStack(spacing: 0) {
                // Sections part across the full width; the views in one stand without lines.
                if !isFirst {
                    MobileStyle.separator.frame(height: 1).padding(.top, MobileSpacing.small)
                }
                PageSection(title: title ?? "", topSpace: isFirst ? 18 : 14) { EmptyView() }
            }
            .pageListRows()
        } else {
            VStack(alignment: .leading, spacing: 8) {
                if !isFirst {
                    MobileStyle.border.frame(height: 1).padding(.vertical, 8)
                }
                if let title {
                    Text(title).font(.caption.weight(.semibold)).foregroundStyle(MobileStyle.muted)
                        .textCase(nil).padding(.bottom, 2)
                }
            }
            .listRowInsets(EdgeInsets(top: 0, leading: 28, bottom: 0, trailing: 28))
        }
    }
}

/// One view of the list. A canvas opens straight away on a tap; its chevron unfolds the nodes on it that run, under
/// it in the same row, so dragging a canvas takes its nodes along.
private struct ProjectListCell: View {
    let workspace: MobileWorkspace
    let item: ProjectItem
    let state: ProjectListState
    let sources: ProjectMarkSources
    let highlightedID: String?
    let page: Bool
    let open: (String) -> Void
    let act: (ProjectRowAction, ProjectItem) -> Void

    var body: some View {
        let nodes = ProjectListLogic.nodes(of: item)
        let marks = ProjectListLogic.marks(view: item, sources: sources)
        let expanded = !nodes.isEmpty && state.isExpanded(item.id)
        VStack(spacing: 0) {
            HStack(spacing: 0) {
                Button {
                    open(item.id)
                } label: {
                    if page {
                        pageLabel(item, marks: marks, indented: false)
                    } else {
                        HStack(spacing: 10) {
                            ProjectRowIcon(item: item, provider: sources.providers[item.id], size: 15)
                            Text(item.title).foregroundStyle(MobileStyle.text).lineLimit(1).truncationMode(.tail)
                                .frame(maxWidth: .infinity, alignment: .leading)
                            ProjectRowMarksView(marks: marks, task: workspace.session.tasks.childTask(item.id))
                        }
                        .modifier(MobileSidebarLabel())
                        .accessibilityElement(children: .combine)
                    }
                }
                .modifier(ProjectRowButton(page: page, selected: highlightedID == item.id))
                .accessibilityAddTraits(highlightedID == item.id ? .isSelected : [])
                .accessibilityIdentifier("workspace.view.\(item.id)")
                .contextMenu {
                    ProjectRowMenu(item: item, isView: true, status: marks.status, workspace: workspace, act: act)
                } preview: {
                    ProjectRowPreview(workspace: workspace, item: item, marks: marks, nodes: nodes, sources: sources)
                }
                if !nodes.isEmpty {
                    Button {
                        // Without an animation: a row that grows inside a list moved its neighbors oddly.
                        var transaction = Transaction(animation: nil)
                        transaction.disablesAnimations = true
                        withTransaction(transaction) { state.toggle(item.id) }
                    } label: {
                        Image(lucide: expanded ? "chevron-down" : "chevron-right", size: 15)
                            .foregroundStyle(MobileStyle.muted)
                            .frame(width: 44, height: 44).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .padding(.trailing, page ? MobileSpacing.small : 0)
                    .accessibilityLabel(expanded ? "Fold \(item.title)" : "Unfold \(item.title)")
                }
            }
            if expanded {
                ForEach(nodes) { node in
                    nodeRow(node)
                }
            }
        }
        .modifier(ProjectRowSurface(page: page))
        .swipeActions(edge: .trailing) {
            Button(role: .destructive) {
                act(.delete, item)
            } label: {
                Label(String(localized: "Delete"), lucideIcon: "trash")
            }
            .tint(MobileStyle.swipeDestructive)
            if ProjectListLogic.canSnooze(item) {
                Button {
                    workspace.session.snoozes.snooze(item.id, until: SnoozeChoice.hour.until(from: .now))
                } label: {
                    Label(String(localized: "Snooze"), lucideIcon: "alarm-clock")
                }
                .tint(MobileStyle.swipeQuiet)
            }
        }
    }

    private func nodeRow(_ node: ProjectItem) -> some View {
        let marks = ProjectListLogic.marks(node: node, sources: sources)
        return Button {
            open(node.id)
        } label: {
            if page {
                pageLabel(node, marks: marks, indented: true)
            } else {
                HStack(spacing: 10) {
                    ProjectRowIcon(item: node, provider: sources.providers[node.id], size: 14)
                    Text(node.title).foregroundStyle(MobileStyle.muted).lineLimit(1).truncationMode(.tail)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    ProjectRowMarksView(marks: marks, task: workspace.session.tasks.childTask(node.id))
                }
                .padding(.leading, 25)
                .modifier(MobileSidebarLabel())
                .accessibilityElement(children: .combine)
            }
        }
        .modifier(ProjectRowButton(page: page, selected: highlightedID == node.id))
        .accessibilityAddTraits(highlightedID == node.id ? .isSelected : [])
        .accessibilityIdentifier("workspace.node.\(node.id)")
        .contextMenu {
            ProjectRowMenu(item: node, isView: false, status: marks.status, workspace: workspace, act: act)
        } preview: {
            ProjectRowPreview(workspace: workspace, item: node, marks: marks, nodes: [], sources: sources)
        }
    }

    /// A row of the phone's project page: the view's own icon, and at the end how long its state holds and the marks
    /// the desktop's sidebar draws there.
    private func pageLabel(_ row: ProjectItem, marks: ProjectRowMarks, indented: Bool) -> some View {
        let tone = ProjectListLogic.tone(marks, kind: row.kind)
        return PageRow(title: row.title, indented: indented) {
            ProjectRowIcon(item: row, provider: sources.providers[row.id], size: PageMetrics.glyph * 0.9)
                .frame(width: PageMetrics.glyph)
        } trailing: {
            HStack(spacing: MobileSpacing.small) {
                pageDetail(row, marks: marks, tone: tone)
                ProjectRowMarksView(marks: marks, task: workspace.session.tasks.childTask(row.id))
            }
        }
        .accessibilityElement(children: .combine)
    }

    /// What stands at the end of a page row: how many nodes a canvas holds, since when a state holds, or that a
    /// terminal's shell runs.
    @ViewBuilder private func pageDetail(_ row: ProjectItem, marks: ProjectRowMarks, tone: MobileTone?) -> some View {
        if row.kind == "canvas" && !row.nodes.isEmpty {
            Text("\(row.nodes.count) nodes")
        } else if let resumeAt = marks.stop?.resumeAt, tone == .paused {
            Text(verbatim: ChatLimits.moment(resumeAt))
        } else if tone != nil {
            TimelineView(.periodic(from: .now, by: 60)) { timeline in
                if let moment = ProjectListLogic.moment(
                    of: row.id, marks: marks, sources: sources, now: timeline.date)
                {
                    Text(verbatim: MobileTime.since(moment, now: timeline.date))
                }
            }
        } else if sources.runningShells.contains(row.id) {
            HStack(spacing: 6) {
                Circle().fill(MobileStyle.positive).frame(width: 6, height: 6).accessibilityHidden(true)
                Text("Running")
            }
        }
    }
}

/// What a row of a project's list wears at its left edge, in the desktop's `ViewGlyph` order: the image or the icon a
/// person picked, a file's own mark, an agent the mark of its CLI in the muted color of the other views, then the glyph
/// of its kind.
struct ProjectRowIcon: View {
    let item: ProjectItem
    /// The CLI the machine says the chat runs, for a view that stores none.
    var provider: String?
    var size: CGFloat = 15
    @Environment(\.viewArtworkSource) private var source

    var body: some View {
        // While the image loads, and when it cannot, the row wears what it would wear without one.
        ViewMark(artwork: item.artwork(in: source?.place), size: size) { ownMark }
    }

    @ViewBuilder private var ownMark: some View {
        switch Self.ownMark(item, provider: provider) {
        case .file(let path): FileIcon(path: path, size: size)
        case .provider(let agent): ProviderMark(provider: agent, size: size, tint: MobileStyle.muted)
        case .symbol(let name): LucideIcon(name: name, size: size).foregroundStyle(MobileStyle.muted)
        }
    }

    enum OwnMark: Equatable {
        case file(String)
        case provider(String)
        case symbol(String)
    }

    /// The chain under the image: the symbol a person picked, a file's own mark, an agent's CLI, the glyph of its kind.
    static func ownMark(_ item: ProjectItem, provider: String?) -> OwnMark {
        let agent = item.provider ?? provider
        if item.icon == nil, item.kind == "file", let path = item.path { return .file(path) }
        if item.icon == nil, let agent, item.kind == "chat" || item.kind == "terminal" { return .provider(agent) }
        return .symbol(WorkspaceViewIcon.name(kind: item.kind, chosen: item.icon))
    }
}

private struct ProjectListSurface: ViewModifier {
    let page: Bool

    func body(content: Content) -> some View {
        if page {
            content
                .listStyle(.plain)
                .scrollContentBackground(.hidden)
                .environment(\.defaultMinListRowHeight, 0)
                .modifier(MobilePageSurface())
        } else {
            content.modifier(MobileSidebarList(minimumRowHeight: 0))
        }
    }
}

private struct ProjectRowSurface: ViewModifier {
    let page: Bool

    func body(content: Content) -> some View {
        if page {
            // The lines between sections part the list; its views stand without one between them.
            content.pageListRows().listRowSeparator(.hidden)
        } else {
            content.modifier(MobileSidebarRow())
        }
    }
}

private struct ProjectRowButton: ViewModifier {
    let page: Bool
    let selected: Bool

    func body(content: Content) -> some View {
        if page {
            content.buttonStyle(.plain)
        } else {
            content.buttonStyle(MobileSidebarButtonStyle(selected: selected))
        }
    }
}

/// The marks on a row, the way the desktop's sidebar draws them: what another agent asked of it, a process warning,
/// the shared mark and the draft dot, then the status.
struct ProjectRowMarksView: View {
    let marks: ProjectRowMarks
    var task: AgentTask?

    var body: some View {
        HStack(spacing: 8) {
            if let task { TaskMark(task: task) }
            if marks.silent {
                MobileStateMark(tone: .silent)
            } else if marks.warning {
                Image(lucide: "triangle-alert", size: 12).foregroundStyle(MobileStyle.statusNeedsYou)
                    .accessibilityLabel("Process warning")
            }
            if marks.shared {
                Image(lucide: "users", size: 12).foregroundStyle(MobileStyle.faint)
                    .accessibilityLabel("Shared with team")
            }
            if marks.draft {
                Circle().fill(MobileStyle.faint).frame(width: 6, height: 6).accessibilityLabel("Draft")
            }
            if let stop = marks.stop {
                MobileStateMark(tone: stop.hasFailed ? .failed : .paused, label: stop.label(now: .now))
            }
            if let until = marks.snoozedUntil {
                Image(lucide: "alarm-clock", size: 12).foregroundStyle(MobileStyle.muted)
                    .accessibilityLabel("Snoozed until \(SnoozeChoice.moment(until, from: .now))")
            } else if marks.needsYou {
                Circle().fill(MobileStyle.statusNeedsYou).frame(width: 6, height: 6).accessibilityLabel("Needs you")
            } else if marks.working {
                Spinner(size: 12, label: String(localized: "Working"))
                    .foregroundStyle(marks.status == .running ? MobileStyle.statusRunning : MobileStyle.faint)
            } else if let background = marks.background {
                // The icons of the background chip over the composer; the hourglass means a wait on a person.
                Image(
                    lucide: ChatBackground.icon(shell: background.shell, wakeupsOnly: background.wakeupsOnly), size: 12
                )
                .foregroundStyle(MobileStyle.faint)
                .accessibilityLabel(ProjectListLogic.backgroundLine(background))
            } else if marks.childAsks {
                Circle().fill(MobileStyle.statusNeedsYou).frame(width: 6, height: 6)
                    .accessibilityLabel("Sub-agent waiting")
            } else if marks.unseen && marks.stop == nil {
                Circle().fill(MobileStyle.accent).frame(width: 6, height: 6).accessibilityLabel("New activity")
            }
        }
    }
}

private struct ProjectRowMenu: View {
    let item: ProjectItem
    let isView: Bool
    let status: AgentStatus?
    let workspace: MobileWorkspace
    let act: (ProjectRowAction, ProjectItem) -> Void

    var body: some View {
        let actions = ProjectListLogic.actions(
            for: item, isView: isView, status: status,
            canFork: AgentDirectory.shared.canFork(ProjectListLogic.provider(of: item), on: workspace.client))
        Section {
            if actions.contains(.rename) {
                Button(String(localized: "Rename"), lucideIcon: "square-pen") { act(.rename, item) }
            }
            if actions.contains(.icon) {
                Button(String(localized: "Icon"), lucideIcon: "face-slightly-smiling") {
                    act(.icon, item)
                }
            }
            if actions.contains(.snooze) {
                let snoozes = workspace.session.snoozes
                SnoozeMenu(until: snoozes.until(item.id)) {
                    snoozes.snooze(item.id, until: $0)
                } wake: {
                    snoozes.clear(item.id)
                }
            }
            if actions.contains(.fork) {
                Button(String(localized: "Fork", comment: "Starts a new chat from this one"), lucideIcon: "git-fork") {
                    act(.fork, item)
                }
            }
            if actions.contains(.stopTurn) {
                Button(String(localized: "Stop turn"), lucideIcon: "square") { act(.stopTurn, item) }
            }
        }
        if actions.contains(.settings) || actions.contains(.delete) {
            Section {
                if actions.contains(.settings) {
                    Button(String(localized: "View settings"), lucideIcon: "sliders-horizontal") {
                        act(.settings, item)
                    }
                }
                if actions.contains(.delete) {
                    Button(String(localized: "Delete…"), lucideIcon: "trash", role: .destructive) {
                        act(.delete, item)
                    }
                }
            }
        }
    }
}

/// The card over a long-pressed row's menu: the row with its status and what it waits on or holds, read live from
/// the machine's attention without attaching the session.
private struct ProjectRowPreview: View {
    let workspace: MobileWorkspace
    let item: ProjectItem
    let marks: ProjectRowMarks
    let nodes: [ProjectItem]
    let sources: ProjectMarkSources

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 8) {
                ProjectRowIcon(item: item, provider: sources.providers[item.id], size: 14)
                Text(item.name)
                    .font(.footnote.weight(.semibold)).lineLimit(1)
                    .frame(maxWidth: .infinity, alignment: .leading)
                ProjectRowMarksView(marks: marks)
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
            MobileStyle.border.frame(height: 1)
            VStack(alignment: .leading, spacing: 8) {
                if nodes.isEmpty {
                    Text(line).foregroundStyle(MobileStyle.text.opacity(0.85))
                } else {
                    ForEach(nodes.prefix(6)) { node in
                        HStack(spacing: 8) {
                            WorkspaceViewIcon(item: node, size: 12).foregroundStyle(MobileStyle.muted)
                            Text(node.name).lineLimit(1)
                                .frame(maxWidth: .infinity, alignment: .leading)
                            ProjectRowMarksView(marks: ProjectListLogic.marks(node: node, sources: sources))
                        }
                    }
                }
            }
            .font(.footnote)
            .padding(14)
        }
        .foregroundStyle(MobileStyle.text)
        .frame(width: 320, alignment: .leading)
        .background(MobileStyle.panel)
    }

    private var line: String {
        let id = item.id
        if let wait = workspace.session.attention.waits[id],
            let request = wait.requests.compactMap(NowRequest.init).first
        {
            return request.headline
        }
        if let until = marks.snoozedUntil {
            let moment = SnoozeChoice.moment(until, from: .now)
            return String(localized: "Snoozed until \(moment).", comment: "%@ is a moment, such as tomorrow at 9:00")
        }
        switch marks.status {
        case .needsYou: return String(localized: "Waiting for you.")
        case .running: return String(localized: "Working on it.")
        case .error: return String(localized: "Stopped on an error.")
        case .exited: return String(localized: "Its process ended.")
        default: break
        }
        if marks.delegating { return String(localized: "Work it started still runs.") }
        if let background = marks.background { return ProjectListLogic.backgroundLine(background) }
        switch item.kind {
        case "browser": return item.url ?? String(localized: "No address yet.")
        case "file": return item.path ?? ""
        default:
            return marks.draft
                ? String(localized: "A message is waiting to be sent.") : String(localized: "Nothing is running.")
        }
    }
}
