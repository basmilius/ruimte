import RuimtePulsar
import RuimteTransport
import SwiftUI

/// Which agents of a chat the sheet lists: the ones the chip counts, or every one the chat ever started.
enum ChatAgentScope: String, Identifiable {
    case current, all
    var id: Self { self }
}

/// The agents of a chat with the ones they started under them: what still goes on or went wrong, and one line at the
/// end that holds the finished ones. Picking one closes the sheet and opens its conversation.
struct ChatAgentSheet: View {
    let model: ChatModel
    let tasks: TaskStore?
    let attention: AttentionStore?
    let scope: ChatAgentScope
    let open: (SubagentCrumb) -> Void
    @Environment(\.dismiss) private var dismiss
    /// The branches a person folded or unfolded against what they do by themselves.
    @State private var folds: [String: Bool] = [:]
    @State private var ending: EndingAgents?
    @State private var failure: String?

    private static let finishedFold = "finished"

    var body: some View {
        let tree = AgentTree(
            chatID: model.chatID, items: scope == .all ? model.subagentRows : model.activitySubagents,
            sources: .init(tasks: tasks, attention: attention))
        let finished = tree.agents.filter(\.finished)
        let rest = tree.agents.filter { !$0.finished }
        let showsFinished = folds[Self.finishedFold] ?? rest.isEmpty
        NavigationStack {
            List {
                Group {
                    ForEach(lines(rest)) { line($0) }
                    if !finished.isEmpty {
                        finishedLine(finished, open: showsFinished, byItself: rest.isEmpty)
                        if showsFinished { ForEach(lines(finished)) { line($0) } }
                    }
                    if scope == .all, model.history.cursor != nil { earlierLine }
                }
                .listRowInsets(EdgeInsets()).listRowBackground(Color.clear).listRowSeparator(.hidden)
            }
            .listStyle(.plain).scrollContentBackground(.hidden)
            .environment(\.defaultMinListRowHeight, 0)
            .overlay {
                if tree.agents.isEmpty, scope == .current || model.history.cursor == nil {
                    ContentUnavailableView(String(localized: "No sub-agents"), lucideIcon: "bot")
                }
            }
            .navigationTitle("Sub-agents")
            .navigationSubtitle(tree.counts.total > 1 && tree.counts.active > 0 ? tree.label : "")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .topBarTrailing) { CloseButton { dismiss() } } }
        }
        .presentationDetents([.medium, .large])
        .endingAgentsConfirmation($ending)
        .failureAlert("Could not stop sub-agent", $failure)
    }

    /// A row of the list: an agent, how deep it stands and whether the ones under it show.
    private struct Line: Identifiable {
        /// By way of the agents above it, since two chats can hold a call of the same id.
        let id: String
        let agent: TreeAgent
        let depth: Int
        let open: Bool
    }

    private func lines(_ agents: [TreeAgent], under path: String = "", depth: Int = 0) -> [Line] {
        agents.flatMap { agent in
            let id = "\(path)/\(agent.id.isEmpty ? agent.call?.id ?? "" : agent.id)"
            let open = !agent.agents.isEmpty && (folds[id] ?? (agent.trouble != nil))
            return [Line(id: id, agent: agent, depth: depth, open: open)]
                + (open ? lines(agent.agents, under: id, depth: depth + 1) : [])
        }
    }

    private func line(_ line: Line) -> some View {
        let agent = line.agent
        return ChatAgentTreeRow(
            agent: agent, depth: line.depth, expanded: line.open,
            open: agent.toolUseID.map { toolUseID in
                {
                    dismiss()
                    open(
                        SubagentCrumb(
                            toolUseID: toolUseID, description: agent.title,
                            chatID: agent.openedBy == model.chatID ? nil : agent.openedBy, row: agent.call?.item))
                }
            },
            fold: { fold(line.id, open: !line.open, byItself: agent.trouble != nil) }
        )
        .swipeActions(edge: .trailing, allowsFullSwipe: false) { stopButton(agent) }
        .contextMenu { stopButton(agent) }
    }

    /// The machine says of the messages not loaded yet only which agents still work.
    private var earlierLine: some View {
        Button {
            Task { _ = await model.loadOlderNow() }
        } label: {
            HStack(spacing: MobileSpacing.medium) {
                Group {
                    if model.loadingHistory { Spinner(size: 16) } else { Image(lucide: "history", size: 16) }
                }
                .frame(width: ChatAgentTreeRow.mark)
                Text("Look in earlier messages").font(.subheadline)
                Spacer(minLength: 0)
            }
            .foregroundStyle(MobileStyle.muted)
            .padding(.horizontal, PageMetrics.margin).frame(minHeight: PageMetrics.compactRow)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain).disabled(model.loadingHistory)
    }

    /// What a person folds back to where it stands by itself follows the agents again.
    private func fold(_ id: String, open: Bool, byItself: Bool) {
        withAnimation(.easeOut(duration: 0.15)) { folds[id] = open == byItself ? nil : open }
    }

    private func finishedLine(_ agents: [TreeAgent], open: Bool, byItself: Bool) -> some View {
        let stopped = agents.count { $0.state == .cancelled }
        let words = [
            agents.count > stopped
                ? String(localized: "\(agents.count - stopped) finished", comment: "Sub-agents, lowercase") : nil,
            stopped > 0 ? String(localized: "\(stopped) stopped", comment: "Sub-agents, lowercase") : nil,
        ]
        return Button {
            fold(Self.finishedFold, open: !open, byItself: byItself)
        } label: {
            HStack(spacing: MobileSpacing.medium) {
                Image(lucide: "chevron-right", size: 16).rotationEffect(.degrees(open ? 90 : 0))
                    .frame(width: ChatAgentTreeRow.mark)
                Text(words.compactMap { $0 }.joined(separator: ", ")).font(.subheadline)
                Spacer(minLength: 0)
            }
            .foregroundStyle(MobileStyle.muted)
            .padding(.horizontal, PageMetrics.margin).frame(minHeight: PageMetrics.compactRow)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityValue(open ? String(localized: "Expanded") : String(localized: "Collapsed"))
    }

    @ViewBuilder private func stopButton(_ agent: TreeAgent) -> some View {
        if !agent.state.settled, let call = agent.call,
            let kind = offered(call, of: agent)
        {
            Button(kind.title, lucideIcon: "square", role: .destructive) { stop(agent, call: call, kind: kind) }
                .tint(MobileStyle.swipeDestructive)
        }
    }

    private func task(of call: AgentCall) -> AgentTask? { call.taskID.flatMap { tasks?.task($0) } }

    private func offered(_ call: AgentCall, of agent: TreeAgent) -> SubagentStop? {
        ChatSubagents.stop(
            call, task: task(of: call), in: agent.openedBy, forkedAt: forkedAt(agent.openedBy),
            turnRunning: turnRunning(agent.openedBy))
    }

    /// The row as its chat has it now, since the one the question stood for may have moved on. A chat may leave a row
    /// out, and then only the task still says who has it.
    private func latest(_ call: AgentCall, in chatID: String) -> AgentCall? {
        let row =
            chatID == model.chatID
            ? model.subagentRow(toolUseID: call.toolUseID).map(AgentCall.init)
            : attention?.subagents[chatID]?.last { $0.toolUseId == call.toolUseID }.map(AgentCall.init)
        return row ?? (task(of: call) == nil ? nil : call)
    }

    private func forkedAt(_ chatID: String) -> Double? {
        chatID == model.chatID ? model.info?.forkOf?.at : attention?.forkedAt[chatID]
    }

    private func turnRunning(_ chatID: String) -> Bool {
        if chatID == model.chatID { return model.working }
        let status = attention?.statuses[chatID]
        return status == .running || status == .needsYou
    }

    private func stop(_ agent: TreeAgent, call: AgentCall, kind: SubagentStop) {
        let send = {
            // The task may have settled or gone to another agent while the question stood.
            guard let row = latest(call, in: agent.openedBy), offered(row, of: agent) == kind else { return }
            do {
                try await model.stopSubagent(call.toolUseID, in: agent.openedBy, kind: kind)
            } catch {
                failure = error.localizedDescription
            }
        }
        Task {
            if case .task(let childID) = kind {
                ending = await model.stopTaskQuestion(childID, title: agent.title, run: send)
            } else {
                await send()
            }
        }
    }
}

/// One agent: how it stands, what it is for, and how long it takes. The ones it started fold out from the end of the
/// row, which counts them while they are folded away.
private struct ChatAgentTreeRow: View {
    let agent: TreeAgent
    let depth: Int
    let expanded: Bool
    let open: (() -> Void)?
    let fold: () -> Void

    static let mark: CGFloat = 20
    /// Beyond this a row steps no further in, so a deep tree keeps room for its titles.
    private static let deepest = 4
    private static let step: CGFloat = 24

    var body: some View {
        let trouble = expanded ? nil : agent.trouble
        let state = agent.state == .waiting ? agent.state : trouble?.state ?? agent.state
        let title = agent.title.isEmpty ? String(localized: "Sub-agent") : agent.title
        HStack(spacing: 0) {
            Button {
                open?()
            } label: {
                HStack(spacing: MobileSpacing.medium) {
                    AgentStateMark(
                        state: state, question: (agent.state == .waiting ? agent : trouble)?.asksQuestion == true
                    )
                    .frame(width: Self.mark)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(verbatim: title).font(.callout).foregroundStyle(MobileStyle.text)
                        if let reason = agent.reason {
                            Text(verbatim: reason).font(.footnote).foregroundStyle(MobileStyle.muted)
                        }
                    }
                    .lineLimit(1)
                    Spacer(minLength: 0)
                    ChatAgentTime(agent: agent)
                }
                .padding(.leading, PageMetrics.margin + CGFloat(min(depth, Self.deepest)) * Self.step)
                .padding(.trailing, agent.agents.isEmpty ? PageMetrics.margin : 4)
                .frame(minHeight: agent.reason == nil ? PageMetrics.compactRow : PageMetrics.row)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            // Not disabled, which would dim a row that has only no conversation to open.
            .allowsHitTesting(open != nil)
            .accessibilityElement(children: .combine)
            .accessibilityLabel("\(title), \(state.title)")
            .accessibilityValue(state == agent.state ? agent.reason ?? "" : "")
            if !agent.agents.isEmpty {
                Button(action: fold) {
                    HStack(spacing: 4) {
                        if !expanded { Text("\(agent.below.count)").font(.footnote).monospacedDigit() }
                        Image(lucide: "chevron-right", size: 16).rotationEffect(.degrees(expanded ? 90 : 0))
                    }
                    .foregroundStyle(MobileStyle.muted)
                    .padding(.leading, 8).padding(.trailing, PageMetrics.margin)
                    .frame(minHeight: 44).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Sub-agents of \(title)")
                .accessibilityValue(expanded ? String(localized: "Expanded") : String(localized: "Collapsed"))
            }
        }
    }
}

private struct ChatAgentTime: View {
    let agent: TreeAgent

    var body: some View {
        if agent.state.settled || agent.state == .paused {
            label(.now)
        } else {
            TimelineView(.periodic(from: .now, by: 1)) { context in label(context.date) }
        }
    }

    @ViewBuilder private func label(_ now: Date) -> some View {
        if let time = agent.time(now: now) {
            Text(time).font(.footnote).monospacedDigit().foregroundStyle(MobileStyle.muted).fixedSize()
        }
    }
}

/// How an agent stands, in one mark. The words beside it say it to VoiceOver.
struct AgentStateMark: View {
    let state: TreeAgentState
    /// Whether it waits on an answer rather than on a permission.
    var question = false
    var size: CGFloat = 16

    var body: some View {
        Group {
            switch state {
            case .running: SubagentStatusIcon(word: .running, size: size)
            case .delegating: Spinner(size: size).foregroundStyle(MobileStyle.faint)
            case .waiting:
                Image(lucide: question ? "message-circle-question-mark" : "hand", size: size)
                    .foregroundStyle(MobileStyle.statusNeedsYou)
            case .paused: SubagentStatusIcon(word: .paused, size: size)
            case .done: SubagentStatusIcon(word: .done, size: size)
            case .failed: SubagentStatusIcon(word: .failed, size: size)
            case .cancelled: SubagentStatusIcon(word: .cancelled, size: size)
            }
        }
        .accessibilityHidden(true)
    }
}
