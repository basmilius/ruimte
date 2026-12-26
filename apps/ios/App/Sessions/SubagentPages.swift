import RuimtePulsar
import RuimteTransport
import SwiftUI

/// A question asked before a stop that ends agents, with how many.
struct EndingAgents: Identifiable {
    let id = UUID()
    let title: String
    let message: String
    let run: () async -> Void
}

extension View {
    func endingAgentsConfirmation(_ pending: Binding<EndingAgents?>) -> some View {
        alert(
            pending.wrappedValue?.title ?? "", isPresented: pending.isPresent(), presenting: pending.wrappedValue
        ) { question in
            Button("Cancel", role: .cancel) {}
            Button("Stop", role: .destructive) { Task { await question.run() } }
        } message: { question in
            Text(question.message)
        }
    }

    func failureAlert(_ title: LocalizedStringKey, _ failure: Binding<String?>) -> some View {
        alert(title, isPresented: failure.isPresent()) {
            Button("OK") { failure.wrappedValue = nil }
        } message: {
            Text(failure.wrappedValue ?? "")
        }
    }
}

/// The sub-agents of a chat on a page of their own: the ones still at work on top, the ones that settled under
/// Finished, each with the latest thing it did, and the chat's background commands under them. Picking a sub-agent
/// opens its conversation.
struct SubagentListPage: View {
    let model: ChatModel
    let tasks: TaskStore?
    let session: SharedMachineSession?
    /// The chat's title, under the page's.
    var chatTitle: String?
    @State private var opened: SubagentCrumb?
    @State private var output: ChatBackgroundRoute?
    @State private var ending: EndingAgents?
    @State private var failure: String?
    @State private var backgroundFailure: String?
    @State private var derived = SubagentListDerivation()

    var body: some View {
        let lists = derived.lists(revision: model.subagentRevision) { model.items }
        let work = lists.work
        let background = model.info?.background ?? []
        PageList {
            section(String(localized: "Working"), items: lists.active, work: work)
            section(String(localized: "Finished"), items: lists.done, work: work)
            if !background.isEmpty {
                PageGroup(String(localized: "Background commands")) {
                    ForEach(background, id: \.id) { backgroundRow($0) }
                }
            }
        }
        .overlay {
            if lists.isEmpty && background.isEmpty {
                ContentUnavailableView(
                    String(localized: "No sub-agents"), lucideIcon: "bot",
                    description: Text("This chat has no sub-agents to open."))
            }
        }
        .navigationTitle("Sub-agents")
        .modifier(PhoneSubtitle(text: chatTitle))
        .navigationBarTitleDisplayMode(.inline)
        .navigationDestination(item: $opened) { crumb in
            SubagentConversationPage(model: model, crumb: crumb, session: session)
        }
        .mobileSheet(item: $output) { route in
            ChatBackgroundOutputSheet(model: model, task: route.task)
        }
        .endingAgentsConfirmation($ending)
        .failureAlert("Could not stop sub-agent", $failure)
        .failureAlert("Could not stop the task", $backgroundFailure)
        .modifier(HoldsChat(model: model, session: session))
    }

    @ViewBuilder private func section(_ label: String, items: [ChatSubagentItem], work: [String: [ChatItem]])
        -> some View
    {
        if !items.isEmpty {
            PageGroup(label) {
                ForEach(items, id: \.id) { item in
                    let taskID = ChatSubagents.taskID(item)
                    let task = taskID.flatMap { tasks?.task($0) }
                    SubagentEntryRow(
                        item: item, task: task, work: work[item.toolUseId] ?? [], client: model.client,
                        chatID: model.chatID
                    ) {
                        opened = SubagentCrumb(item)
                    }
                    .swipeActions(edge: .trailing, allowsFullSwipe: false) { stopButton(item) }
                    .contextMenu {
                        Button(String(localized: "Open conversation"), lucideIcon: "messages-square") {
                            opened = SubagentCrumb(item)
                        }
                        stopButton(item)
                    }
                }
            }
        }
    }

    /// A command the chat runs in the background, with its output a tap away on a machine that reads it, as the chip
    /// over the composer opens it; elsewhere, and for a wakeup, the button stops it.
    private func backgroundRow(_ task: ChatInfoBackgroundItem) -> some View {
        let title = ChatBackground.name(
            id: task.id, description: task.description, command: task.command, kind: task.kind)
        let wakeup = ChatBackground.wakesAt(task.id) != nil
        let opens = ChatBackgroundOutput.offered(model.client) && !wakeup
        let time = ChatBackground.time(id: task.id, startedAt: task.startedAt, now: .now)
        return PageRow(
            title: title, subtitle: wakeup ? time : time.map { String(localized: "Running for \($0)") }
        ) {
            PageGlyph(icon: ChatBackground.icon(shell: task.kind == .shell, wakeupsOnly: wakeup))
        } trailing: {
            if opens {
                Button(String(localized: "Output")) { output = ChatBackgroundRoute(task: task) }
                    .buttonStyle(.mobileCapsule)
            } else {
                Button(String(localized: "Stop"), role: .destructive) { stopBackground(task) }
                    .buttonStyle(.mobileCapsule)
            }
        }
    }

    private func stopBackground(_ task: ChatInfoBackgroundItem) {
        Task {
            do {
                _ = try await model.client.request(.chatStopTask, payload: model.target(["taskId": .string(task.id)]))
            } catch {
                backgroundFailure = error.localizedDescription
            }
        }
    }

    @ViewBuilder private func stopButton(_ item: ChatSubagentItem) -> some View {
        let turnRunning = model.working
        switch ChatSubagents.stop(item, turnRunning: turnRunning) {
        case .task:
            Button(String(localized: "Stop task"), lucideIcon: "square", role: .destructive) {
                askBeforeStoppingTask(item)
            }
            .tint(MobileStyle.swipeDestructive)
        case .mark:
            // No CLI stops one sub-agent on its own, so it may keep working until the chat's process ends.
            Button(String(localized: "Mark as stopped"), lucideIcon: "square", role: .destructive) {
                Task { await stop(item) }
            }
            .tint(MobileStyle.swipeDestructive)
        case nil:
            EmptyView()
        }
    }

    private func askBeforeStoppingTask(_ item: ChatSubagentItem) {
        Task { ending = await model.stopTaskQuestion(item) { await stop(item) } }
    }

    private func stop(_ item: ChatSubagentItem) async {
        do {
            try await model.stopSubagent(item)
        } catch {
            failure = error.localizedDescription
        }
    }
}

extension ChatModel {
    func stopSubagent(_ item: ChatSubagentItem) async throws {
        _ = try await client.request(
            .chatStopSubagent, payload: target(["toolUseId": .string(item.toolUseId)]))
    }

    /// The question before a task stops, since that ends the agent working on it and every agent that one opened.
    func stopTaskQuestion(_ item: ChatSubagentItem, run: @escaping () async -> Void) async -> EndingAgents? {
        guard let childID = item.childId else { return nil }
        let agents = await ChatSubagents.agentsEnded(with: [childID], client: client)
        return EndingAgents(
            title: String(localized: "Stop \(ChatSubagents.title(item))?"),
            message: ChatSubagents.stopsTaskWarning(agents), run: run)
    }
}

/// Keeps the sub-agent page's lists until the chat's subagent revision moves. It reads `items` only to derive them
/// again, so the page does not observe every word the main thread streams.
@MainActor final class SubagentListDerivation {
    struct Lists {
        var active: [ChatSubagentItem] = []
        var done: [ChatSubagentItem] = []
        var work: [String: [ChatItem]] = [:]
        var isEmpty: Bool { active.isEmpty && done.isEmpty }
    }

    private var key: Int?
    private var cached = Lists()

    func lists(revision: Int, items: () -> [ChatItem]) -> Lists {
        if key == revision { return cached }
        key = revision
        let all = items()
        let work = ChatSubagents.threadWork(all)
        let sections = ChatSubagents.sections(ChatSubagents.openable(all), work: work)
        cached = Lists(active: sections.active, done: sections.done, work: work)
        return cached
    }
}

private struct SubagentEntryRow: View {
    let item: ChatSubagentItem
    let task: AgentTask?
    let work: [ChatItem]
    let client: any MachineRequesting
    let chatID: String
    let open: () -> Void
    @State private var tail: SubagentConversation?

    // The newest end is all an entry shows, so a few items are enough to find the last call or reply in.
    private static let tailPage = 10

    private var needsTail: Bool { ChatSubagents.needsTail(item, work: work) }

    var body: some View {
        let word = ChatSubagents.statusWord(item, task: task)
        let title = ChatSubagents.title(item)
        Button(action: open) {
            PageRow(title: title, subtitle: subtitle) {
                SubagentStatusIcon(word: word, size: 18).frame(width: PageMetrics.glyph)
            } trailing: {
                PageChevron()
            }
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(title), \(word.title)")
        .task(id: needsTail) {
            guard needsTail else {
                tail?.stop()
                tail = nil
                return
            }
            let conversation = SubagentConversation(
                client: client, chatID: chatID, toolUseID: item.toolUseId, limit: Self.tailPage)
            tail = conversation
            conversation.start()
        }
        .onDisappear {
            tail?.stop()
            tail = nil
        }
    }

    /// One that works says what kind of agent it is and what it does; one that settled what it did last and when.
    private var subtitle: String? {
        let preview: String? =
            switch ChatSubagents.preview(item, work: work, tail: tail?.items) {
            case .text(let text): text
            case .tool(let name, let detail): detail.isEmpty ? name : "\(name) \(detail)"
            case nil: nil
            }
        let parts =
            item.status == .running
            ? [item.subagentType, preview] : [preview, ChatSubagents.entryTime(item, task: task, now: .now)]
        let line = parts.compactMap { $0?.isEmpty == false ? $0 : nil }.joined(separator: " · ")
        return line.isEmpty ? nil : line
    }
}

struct SubagentStatusIcon: View {
    let word: SubagentStatusWord
    var size: CGFloat = 16

    var body: some View {
        Group {
            switch word {
            case .running: Spinner(size: size)
            case .paused: Image(lucide: "circle-pause", size: size)
            case .done: Image(lucide: "circle-check", size: size)
            case .failed: Image(lucide: "circle-x", size: size)
            case .cancelled: Image(lucide: "circle-slash", size: size)
            }
        }
        .foregroundStyle(word.look.color)
        .frame(width: size + 2, height: size + 2)
        .accessibilityHidden(true)
    }
}

/// How long a running entry has run, ticking each second while it is on screen, or when a settled one ended.
struct SubagentEntryTime: View {
    let item: ChatSubagentItem
    let task: AgentTask?
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        Group {
            if item.status == .running {
                TimelineView(.periodic(from: .now, by: 1)) { context in
                    label(ChatSubagents.entryTime(item, task: task, now: context.date))
                }
            } else {
                label(ChatSubagents.entryTime(item, task: task, now: .now))
            }
        }
    }

    @ViewBuilder private func label(_ text: String?) -> some View {
        if let text {
            Text(text).font(.footnote).monospacedDigit().foregroundStyle(MobileStyle.muted).fixedSize()
        }
    }
}

/// What a sub-agent is, over its conversation: its state and time, the model it runs on and what it spent, and the
/// task it was given behind a disclosure.
struct SubagentInfoBar: View {
    let item: ChatSubagentItem
    @State private var showsTask = false

    var body: some View {
        let facts = ChatSubagents.facts(item)
        let prompt = item.prompt.flatMap { $0.isEmpty ? nil : $0 }
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                let word = ChatSubagents.statusWord(item, task: nil)
                SubagentStatusIcon(word: word, size: 14)
                Text(word.title).font(.footnote).foregroundStyle(MobileStyle.text)
                SubagentEntryTime(item: item, task: nil)
                Spacer(minLength: 0)
                if prompt != nil {
                    Button(showsTask ? "Hide task" : "Show task") { showsTask.toggle() }
                        .font(.footnote)
                }
            }
            if !facts.isEmpty {
                Text(facts.joined(separator: " · ")).font(.footnote).foregroundStyle(MobileStyle.muted).lineLimit(2)
            }
            if showsTask, let prompt {
                // A short task at its own height, a long one scrolling inside the bar.
                ViewThatFits(in: .vertical) {
                    taskText(prompt)
                    ScrollView { taskText(prompt) }
                }
                .frame(maxHeight: 200)
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.bar)
    }

    private func taskText(_ prompt: String) -> some View {
        Text(verbatim: prompt).font(.footnote).foregroundStyle(MobileStyle.text).textSelection(.enabled)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// A sub-agent's conversation read back in place of the chat. There is nobody to write to, but the chat's composer
/// stays under it for the approvals and questions the chat asks meanwhile.
struct SubagentConversationPage: View {
    let model: ChatModel
    let crumb: SubagentCrumb
    let session: SharedMachineSession?
    @State private var conversation: SubagentConversation
    @State private var presentation = ChatPresentation()
    @State private var prompts: ChatPromptState
    @State private var viewportHeight: CGFloat = 700

    private var client: any MachineRequesting { model.client }
    private var chatID: String { model.chatID }
    private var parent: ChatPresentation { model.presentation }

    /// The requests of the delegated chat this conversation is, answered in that chat and not the parent.
    private var delegatedPrompts: [ChatPromptSubject] {
        guard let delegated = conversation.delegatedChat else { return [] }
        return conversation.pending.map { ChatPromptSubject(chatID: delegated.chatID, item: $0) }
    }

    init(model: ChatModel, crumb: SubagentCrumb, session: SharedMachineSession?) {
        self.model = model
        self.crumb = crumb
        self.session = session
        _conversation = State(
            initialValue: SubagentConversation(client: model.client, chatID: model.chatID, toolUseID: crumb.toolUseID))
        _prompts = State(
            initialValue: ChatPromptState(machineID: model.machineID, chatID: model.chatID, drafts: .shared))
    }

    var body: some View {
        MobileScrollViewport(edges: .vertical) { insets in
            ChatTimeline(
                presentation: presentation, client: client, chatID: chatID, topInset: insets.top,
                bottomInset: insets.bottom,
                onNearTop: { if conversation.status == .ready { conversation.loadEarlier() } }
            )
            .modifier(ChatToolCallsSetting(presentation: presentation))
        }
        .safeAreaInset(edge: .top, spacing: 0) {
            if let agent = parent.subagent(toolUseID: crumb.toolUseID)?.item.subagentItem {
                SubagentInfoBar(item: agent)
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            SubagentComposerDock(
                model: model, prompts: prompts, delegatedProvider: conversation.delegatedChat?.provider,
                availableHeight: viewportHeight)
        }
        .onGeometryChange(for: CGFloat.self) {
            $0.size.height
        } action: {
            viewportHeight = $0
        }
        .onChange(of: model.pending, initial: true) { _, requests in
            prompts.update(requests, others: delegatedPrompts, loaded: model.isAttached)
        }
        .onChange(of: conversation.pending) { _, _ in
            prompts.update(model.pending, others: delegatedPrompts, loaded: model.isAttached)
        }
        .overlay {
            switch conversation.status {
            case .loading:
                MobileLoadingRow(String(localized: "Loading conversation…")).allowsHitTesting(false)
            case .failed where conversation.items.isEmpty:
                ContentUnavailableView {
                    Label(String(localized: "Could not open"), lucideIcon: "triangle-alert", iconSize: 48)
                } description: {
                    Text(conversation.error ?? String(localized: "The machine did not answer."))
                } actions: {
                    Button("Retry") { conversation.refresh() }
                }
            case .ready where conversation.items.isEmpty:
                ContentUnavailableView(
                    String(localized: "Nothing to show yet"), lucideIcon: "bot",
                    description: Text("What this agent does appears here.")
                ).allowsHitTesting(false)
            default:
                EmptyView()
            }
        }
        .overlay(alignment: .top) {
            if conversation.loadingEarlier {
                MobileLoadingRow(String(localized: "Loading earlier messages"))
                    .padding(.top, 8)
                    .allowsHitTesting(false)
            }
        }
        .background(MobileStyle.surface.ignoresSafeArea())
        .navigationTitle(crumb.description)
        .navigationBarTitleDisplayMode(.inline)
        .navigationDestination(item: $presentation.conversationRequest) { nested in
            SubagentConversationPage(model: model, crumb: nested, session: session)
        }
        .onAppear {
            let cwd = model.info?.cwd ?? ""
            presentation.setCwd(cwd)
            presentation.agentSources = parent.agentSources
            conversation.onChange = { [presentation] change in
                switch change {
                case .replaced(let items): presentation.replace(items, info: nil)
                case .updated(let items): for item in items { presentation.upsert(item) }
                case .prepended(let items): presentation.prepend(items)
                }
            }
            conversation.start()
        }
        .onDisappear { conversation.stop() }
        .modifier(HoldsChat(model: model, session: session))
    }
}

/// A page pushed over a chat screen makes that screen let go of its chat, which the session then stops 30 seconds
/// later or at a reconnect, and with it the questions and approvals the page shows. The page holds the chat itself.
private struct HoldsChat: ViewModifier {
    let model: ChatModel
    let session: SharedMachineSession?
    @State private var held: ChatModel?

    func body(content: Content) -> some View {
        content
            .onAppear {
                guard let session, held == nil else { return }
                held = session.retainChat(model)
            }
            .onDisappear {
                guard let session, let held else { return }
                self.held = nil
                session.releaseChat(held)
            }
    }
}

/// The chat's composer under a sub-agent's conversation. Nothing is written to a sub-agent, so the field only says
/// where to go to write, while the chat's approvals and questions come up and are answered here as under the chat.
private struct SubagentComposerDock: View {
    let model: ChatModel
    let prompts: ChatPromptState
    let delegatedProvider: String?
    let availableHeight: CGFloat

    var body: some View {
        ChatComposerMorph(request: prompts.active) {
            HStack(alignment: .bottom, spacing: 6) {
                Text("Go back to the main chat to write")
                    .foregroundStyle(MobileStyle.muted)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.vertical, 15)
                Image(lucide: "arrow-up", size: 19)
                    .frame(width: 40, height: 40)
                    .modifier(ChatComposerAction(prompt: false, enabled: false, emphasized: false))
                    .padding(.vertical, 6)
                    .accessibilityHidden(true)
            }
            .padding(.leading, 20).padding(.trailing, 6)
        } prompt: { pending in
            if let chatID = prompts.subjects.first(where: { $0.item == pending })?.chatID {
                ChatPromptCard(
                    prompts: prompts, item: pending, connected: model.connected, hasDraft: false,
                    denyReason: model.takesDenyReason(provider: delegatedProvider), availableHeight: availableHeight
                ) { action, values in
                    var payload = values
                    payload["chatId"] = .string(chatID)
                    _ = try await model.client.request(action, payload: .object(payload))
                }
            } else {
                ChatPromptCard(
                    prompts: prompts, item: pending, model: model, hasDraft: false, availableHeight: availableHeight)
            }
        }
        .frame(maxWidth: MobileMetrics.chatColumn)
        .padding(.horizontal, 14).padding(.vertical, 12)
        .frame(maxWidth: .infinity)
    }
}

/// A sub-agent beside its chat on an iPad, as an inspector: its conversation with Stop, and Open as view, which shows
/// it in the content on this iPad only, as the desktop does. The chat stays usable beside it, and what the
/// conversation opens is pushed in the inspector's own stack.
struct SubagentInspector: View {
    let model: ChatModel
    let crumb: SubagentCrumb
    let session: SharedMachineSession?
    let openAsView: () -> Void
    let close: () -> Void
    @State private var ending: EndingAgents?
    @State private var failure: String?

    var body: some View {
        NavigationStack {
            SubagentConversationPage(model: model, crumb: crumb, session: session)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { CloseButton(action: close) }
                    if let record, let stop = ChatSubagents.stop(record, turnRunning: turnRunning) {
                        ToolbarItem(placement: .primaryAction) {
                            Button(String(localized: "Stop"), lucideIcon: "square", role: .destructive) {
                                switch stop {
                                case .task: Task { ending = await model.stopTaskQuestion(record) { await run(record) } }
                                case .mark: Task { await run(record) }
                                }
                            }
                        }
                    }
                    ToolbarItem(placement: .primaryAction) {
                        Button(String(localized: "Open as view"), lucideIcon: "columns-2", action: openAsView)
                    }
                }
        }
        .modifier(InspectorEdge())
        .endingAgentsConfirmation($ending)
        .alert(
            "Could not stop sub-agent",
            isPresented: $failure.isPresent()
        ) {
            Button("OK", role: .cancel) { failure = nil }
        } message: {
            Text(failure ?? "")
        }
    }

    private var record: ChatSubagentItem? { model.presentation.subagent(toolUseID: crumb.toolUseID)?.item.subagentItem }
    private var turnRunning: Bool { model.working }

    private func run(_ item: ChatSubagentItem) async {
        do {
            try await model.stopSubagent(item)
        } catch {
            failure = error.localizedDescription
        }
    }
}
