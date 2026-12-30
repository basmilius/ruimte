import RuimteIntelligentUI
import RuimtePulsar
import SwiftUI

/// A sub-agent's row with the agents it opened in turn under it. Those stay in sight whether its own work is folded or
/// not, since opening the parent shows its conversation and not theirs.
struct ChatSubagentRow: View {
    let branch: ChatSubagentBranch
    let presentation: ChatPresentation

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let item = branch.item {
                ChatSubagentOwnRow(record: item, children: branch.children, presentation: presentation)
            }
            if !branch.nested.isEmpty {
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(branch.nested, id: \.record.id) { nested in
                        ChatSubagentRow(branch: nested, presentation: presentation)
                    }
                }
                .chatLineChildren()
            }
        }
    }
}

private struct ChatSubagentOwnRow: View {
    let record: ChatSubagentItem
    let children: [ChatItemState]
    let presentation: ChatPresentation
    @State private var showingResult = false
    @State private var stepsHeight: CGFloat = 0
    private var running: Bool { item.status == .running }
    private var expanded: Bool { !opens && presentation.expandedSubagents.contains(item.id) }
    private var opens: Bool { ChatSubagents.canOpen(item) }

    private var task: AgentTask? {
        ChatSubagents.taskID(record).flatMap { presentation.agentSources?.tasks?.task($0) }
    }
    private var item: ChatSubagentItem { ChatSubagents.current(record, task: task, forkedAt: presentation.forkedAt) }
    private var crumb: SubagentCrumb { SubagentCrumb(record) }

    /// The project a task's child may make a design in, and that child's id.
    private var designSource: (workspace: MobileWorkspace, agent: String)? {
        guard item.origin == .ruimte, let agent = item.childId, !agent.isEmpty,
            let workspace = presentation.agentSources?.workspace
        else { return nil }
        return (workspace, agent)
    }

    var body: some View {
        Group {
            if let source = designSource,
                let folder = source.workspace.session.designAgents.folder(
                    project: source.workspace.projectID, agent: source.agent)
            {
                ChatDesignTaskCard(
                    item: item, crumb: crumb, agentID: source.agent, folder: folder, workspace: source.workspace,
                    presentation: presentation)
            } else {
                row
            }
        }
        .task(id: "\(designSource?.workspace.projectID ?? ""):\(item.childId ?? ""):\(presentation.connected)") {
            guard let source = designSource, presentation.connected else { return }
            await source.workspace.session.designAgents.ask(project: source.workspace.projectID, agent: source.agent)
        }
    }

    /// The conversation opens on a page of its own, as a row of the sub-agent list does.
    private var press: ChatLinePress {
        opens
            ? .leads { presentation.conversationRequest = crumb }
            : .folds { presentation.toggleSubagent(item.id) }
    }

    private var row: some View {
        VStack(alignment: .leading, spacing: 0) {
            if item.origin == .ruimte {
                ChatTaskLine(item: item, sources: presentation.agentSources, open: expanded, press: press)
                    .accessibilityHint(opens ? "Opens the conversation" : "")
            } else {
                subagentLine.accessibilityHint(opens ? "Opens the conversation" : "")
            }
            if expanded {
                let shown = shownChildren
                VStack(alignment: .leading, spacing: 8) {
                    if children.isEmpty {
                        Text("Nothing to show yet.").font(.caption).foregroundStyle(MobileStyle.muted)
                    } else if !shown.isEmpty {
                        // It did work and only none that shows; "nothing yet" would say it did none.
                        if item.itemsTruncated {
                            Text("Only the start is kept.").font(.caption).foregroundStyle(MobileStyle.muted)
                        }
                        ScrollViewReader { reader in
                            ScrollView {
                                LazyVStack(alignment: .leading, spacing: 0) {
                                    ForEach(shown) { child in
                                        ChatSubagentStep(record: child).id(child.id)
                                    }
                                }
                                .onGeometryChange(for: CGFloat.self) {
                                    $0.size.height
                                } action: {
                                    stepsHeight = $0
                                }
                            }
                            .defaultScrollAnchor(.bottom)
                            // The work of a long-running agent scrolls inside its row instead of pushing the thread away.
                            .frame(height: min(320, max(28, stepsHeight)))
                            .onChange(of: shown.count) { _, _ in
                                if running, let last = shown.last { reader.scrollTo(last.id, anchor: .bottom) }
                            }
                        }
                    }
                    if let result = item.result, !result.isEmpty {
                        DisclosureGroup("Show result", isExpanded: $showingResult) {
                            MarkdownMessage(text: result).modifier(ChatMessageMenu(text: result))
                        }
                    }
                }
                .chatLineChildren()
            }
        }
    }

    /// The work the row shows: without its tool lines while they are hidden, a generated image kept as a result.
    private var shownChildren: [ChatItemState] {
        guard presentation.hidesToolCalls else { return children }
        return children.filter { $0.item.toolItem.map(UiGeneratedImage.isGeneration) ?? true }
    }

    /// Its name, what it does or found, and how long it took. Only a failure has a color.
    private var subagentLine: some View {
        let word = ChatSubagents.statusWord(item, task: nil)
        let aside = ChatSubagents.aside(item)
        return ChatLine(tone: word == .failed ? .failed : nil, open: expanded, press: press) {
            if running {
                Spinner(size: ChatLineMetrics.icon).foregroundStyle(MobileStyle.statusRunning)
            } else {
                ChatAgentMark(provider: word == .failed ? nil : presentation.info?.provider)
            }
        } words: {
            Text(ChatSubagents.title(item)).chatLineName()
            if !expanded, !aside.isEmpty { Text(aside).chatLineAside() }
        } side: {
            if running {
                if item.background {
                    Text("background", comment: "A sub-agent that runs in the background, lowercase")
                }
                ChatElapsed(startedAt: item.startedAt)
            } else {
                Text(ChatSubagents.outcome(item)).monospacedDigit()
                    .foregroundStyle(word == .failed ? MobileStyle.statusError : MobileStyle.muted)
            }
        }
    }
}

/// One step a sub-agent took, inside its row. Every step is a line, and the text it wrote is the small aside under
/// it, not a message.
private struct ChatSubagentStep: View {
    let record: ChatItemState

    var body: some View {
        switch record.item {
        case .tool(let tool):
            if UiGeneratedImage.isGeneration(tool) {
                GeneratedImageRow(item: tool)
            } else {
                ChatToolRow(item: tool)
            }
        case .assistant(let reply):
            MarkdownMessage(text: reply.text, streaming: reply.streaming)
                .font(.caption).foregroundStyle(MobileStyle.muted).textSelection(.enabled)
                .padding(.bottom, 4)
        default:
            EmptyView()
        }
    }
}

/// A task Ruimte gave another node: that agent's mark and model, what the task is about and where it stands, read
/// from the task's own record and the status of the child's chat. A child without one keeps the task's own words.
struct ChatTaskLine: View {
    let item: ChatSubagentItem
    let sources: ChatAgentSources?
    var open = false
    let press: ChatLinePress
    /// Said in the place of the model, as a design agent's card says what it wrote.
    var line: String?

    var body: some View {
        let task = ChatSubagents.taskID(item).flatMap { sources?.tasks?.task($0) }
        let child = item.childId.flatMap { sources?.attention?.agents[$0] }
        let state = ChatSubagents.taskRowState(
            item, task: task, childWaiting: ChatSubagents.childWaiting(item, attention: sources?.attention))
        ChatLine(tone: state == .failed ? .failed : nil, open: open, press: press) {
            if state == .running {
                Spinner(size: ChatLineMetrics.icon).foregroundStyle(MobileStyle.statusRunning)
            } else {
                ChatAgentMark(provider: child?.provider)
            }
        } words: {
            Text(item.description.isEmpty ? String(localized: "Task") : item.description).chatLineName()
            if let aside = line ?? modelName(child) { Text(aside).chatLineAside() }
        } side: {
            side(state, task: task)
        }
    }

    /// The time while all is well, words once it is held up or went wrong.
    @ViewBuilder private func side(_ state: TaskRowState, task: AgentTask?) -> some View {
        let span = ChatSubagents.taskSpan(item, task: task)
        let duration = ChatSubagents.taskDuration(item, task: task, state: state)
        switch state {
        case .running: if span.startedAt > 0 { ChatElapsed(startedAt: span.startedAt) }
        case .waiting:
            Text("waiting for you", comment: "On a call that waits on a person's approval, lowercase")
                .foregroundStyle(MobileStyle.statusNeedsYou)
        case .paused:
            // The time it waits for reads as today, tomorrow or a day, so it is said again once a minute.
            TimelineView(.everyMinute) { context in Text(ChatSubagents.pausedWords(task, now: context.date)) }
        case .failed:
            Text(ChatSubagents.failedWords(duration)).monospacedDigit().foregroundStyle(MobileStyle.statusError)
        case .cancelled: Text("canceled", comment: "A task of an agent, lowercase")
        case .done:
            Text(duration ?? String(localized: "done", comment: "How an agent ended, lowercase")).monospacedDigit()
        }
    }

    /// The model as its CLI names it, without the words every model of that CLI shares.
    private func modelName(_ child: ChatAgentIdentity?) -> String? {
        let slug = child?.model.isEmpty == false ? child?.model : item.model
        guard let slug, !slug.isEmpty else { return nil }
        let models = child.map { sources?.models($0.provider) ?? [] } ?? []
        return ModelName.short(ModelName.of(slug, in: models), in: models)
    }
}

/// An agent's mark in the gutter of a line, a robot for one whose CLI is not known.
struct ChatAgentMark: View {
    let provider: String?

    var body: some View {
        if let provider, !provider.isEmpty {
            ProviderMark(provider: provider, size: ChatLineMetrics.icon).accessibilityHidden(true)
        } else {
            Image(lucide: "bot", size: ChatLineMetrics.icon)
        }
    }
}
