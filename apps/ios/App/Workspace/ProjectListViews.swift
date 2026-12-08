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

    var body: some View {
        let sections = WorkspaceViewSections.split(views)
        let sources = markSources
        List {
            if let header { header }
            ForEach(sections) { section in
                Section {
                    if section.id != sections.first?.id || section.title != nil {
                        VStack(alignment: .leading, spacing: 8) {
                            if section.id != sections.first?.id {
                                MobileStyle.border.frame(height: 1).padding(.vertical, 8)
                            }
                            if let title = section.title {
                                Text(title).font(.caption.weight(.semibold)).foregroundStyle(MobileStyle.muted)
                                    .textCase(nil).padding(.bottom, 2)
                            }
                        }
                        .listRowInsets(EdgeInsets(top: 0, leading: 28, bottom: 0, trailing: 28))
                        .listRowSeparator(.hidden)
                        .moveDisabled(true)
                        .allowsHitTesting(false)
                        .accessibilityHidden(section.title == nil)
                    }
                    ForEach(section.items) { item in
                        ProjectListCell(
                            workspace: workspace, item: item, state: state, sources: sources,
                            highlightedID: highlightedID, open: open, act: act)
                    }
                    .onMove { indices, destination in move(section: section, from: indices, to: destination) }
                }
                .listSectionSeparator(.hidden)
                .listRowBackground(Color.clear)
            }
        }
        .modifier(MobileSidebarList(minimumRowHeight: 0))
        .contentMargins(.top, header == nil ? 0 : nil, for: .scrollContent)
        .contentMargins(.bottom, 24, for: .scrollContent)
        .accessibilityIdentifier("workspace.views")
        .task(id: ProjectListLogic.chatIDs(views)) {
            state.readDrafts(machineID: workspace.session.machine.id, chatIDs: ProjectListLogic.chatIDs(views))
        }
        .onAppear { state.watchWarnings(workspace.client) }
        .onDisappear { state.stopWatching() }
    }

    private var markSources: ProjectMarkSources {
        let attention = workspace.session.attention
        return ProjectMarkSources(
            statuses: attention.statuses, unseen: attention.unseen,
            delegating: attention.delegating.union(workspace.session.tasks.parentsWithOpenTasks),
            background: attention.activity.compactMapValues { $0.background.isEmpty ? nil : $0.background },
            drafts: state.drafts, warnings: state.warnings,
            shared: Set(workspace.header?.shared ?? []),
            snoozes: workspace.session.snoozes.standing)
    }

    private func move(section: WorkspaceViewSection, from indices: IndexSet, to destination: Int) {
        let expectedIDs = section.items.map(\.id)
        let selectedID = selectedID
        Task {
            await workspace.edit { document in
                guard
                    let reordered = WorkspaceViewSections.moving(
                        document.list("views"), sectionID: section.id, expectedIDs: expectedIDs,
                        from: indices, to: destination,
                        listed: { WorkspaceViewSections.isListed($0, selectedID: selectedID) })
                else { return document }
                return document.setting("views", .array(reordered))
            }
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
                    HStack(spacing: 10) {
                        WorkspaceViewIcon(item: item, size: 15).foregroundStyle(MobileStyle.muted)
                        Text(item.title).foregroundStyle(MobileStyle.text).lineLimit(1).truncationMode(.tail)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        ProjectRowMarksView(marks: marks, task: workspace.session.tasks.childTask(item.id))
                    }
                    .modifier(MobileSidebarLabel())
                    .accessibilityElement(children: .combine)
                }
                .buttonStyle(MobileSidebarButtonStyle(selected: highlightedID == item.id))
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
                    .accessibilityLabel(expanded ? "Fold \(item.title)" : "Unfold \(item.title)")
                }
            }
            if expanded {
                ForEach(nodes) { node in
                    nodeRow(node)
                }
            }
        }
        .modifier(MobileSidebarRow())
        .swipeActions(edge: .trailing) {
            Button(role: .destructive) {
                act(.delete, item)
            } label: {
                Label(String(localized: "Delete"), lucideIcon: "trash-2")
            }
            .tint(MobileStyle.swipeDestructive)
            Button {
                workspace.session.snoozes.snooze(item.id, until: SnoozeChoice.hour.until(from: .now))
            } label: {
                Label(String(localized: "Snooze"), lucideIcon: "alarm-clock")
            }
            .tint(MobileStyle.swipeQuiet)
        }
    }

    private func nodeRow(_ node: ProjectItem) -> some View {
        let marks = ProjectListLogic.marks(node: node, sources: sources)
        return Button {
            open(node.id)
        } label: {
            HStack(spacing: 10) {
                WorkspaceViewIcon(item: node, size: 14).foregroundStyle(MobileStyle.muted)
                Text(node.title).foregroundStyle(MobileStyle.muted).lineLimit(1).truncationMode(.tail)
                    .frame(maxWidth: .infinity, alignment: .leading)
                ProjectRowMarksView(marks: marks, task: workspace.session.tasks.childTask(node.id))
            }
            .padding(.leading, 25)
            .modifier(MobileSidebarLabel())
            .accessibilityElement(children: .combine)
        }
        .buttonStyle(MobileSidebarButtonStyle(selected: highlightedID == node.id))
        .accessibilityAddTraits(highlightedID == node.id ? .isSelected : [])
        .accessibilityIdentifier("workspace.node.\(node.id)")
        .contextMenu {
            ProjectRowMenu(item: node, isView: false, status: marks.status, workspace: workspace, act: act)
        } preview: {
            ProjectRowPreview(workspace: workspace, item: node, marks: marks, nodes: [], sources: sources)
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
            if marks.warning {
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
            } else if marks.unseen {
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
                Button(String(localized: "Rename"), lucideIcon: "pencil") { act(.rename, item) }
            }
            if actions.contains(.icon) {
                Button(String(localized: "Change icon"), lucideIcon: "palette") { act(.icon, item) }
            }
            if actions.contains(.settings) {
                Button(String(localized: "View settings"), lucideIcon: "settings-2") { act(.settings, item) }
            }
        }
        Section {
            if actions.contains(.fork) {
                Button(String(localized: "Fork", comment: "Starts a new chat from this one"), lucideIcon: "git-fork") {
                    act(.fork, item)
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
            if actions.contains(.stopTurn) {
                Button(String(localized: "Stop turn"), lucideIcon: "square") { act(.stopTurn, item) }
            }
        }
        if actions.contains(.delete) {
            Section {
                Button(String(localized: "Delete"), lucideIcon: "trash", role: .destructive) { act(.delete, item) }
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
                WorkspaceViewIcon(item: item, size: 14)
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
