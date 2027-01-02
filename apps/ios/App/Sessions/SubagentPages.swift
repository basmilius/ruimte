import RuimtePulsar
import RuimteTransport
import SwiftUI

/// A question asked before a stop that ends agents, with how many.
struct EndingAgents {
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

extension ChatModel {
    /// `chatID` is the chat that started it, which for one below another agent is not this chat. A stop of a task names
    /// the agent it is for, since the machine may have given the task to another one that this app has yet to hear of.
    func stopSubagent(_ toolUseID: String, in chatID: String, kind: SubagentStop) async throws {
        var payload: [String: JSONValue] = ["chatId": .string(chatID), "toolUseId": .string(toolUseID)]
        if case .task(let childID) = kind { payload["childId"] = .string(childID) }
        _ = try await client.request(.chatStopSubagent, payload: .object(payload))
    }

    /// The question before a task stops, since that ends the agent working on it and every agent that one opened.
    func stopTaskQuestion(_ childID: String, title: String, run: @escaping () async -> Void) async -> EndingAgents {
        let agents = await ChatSubagents.agentsEnded(with: [childID], client: client)
        return EndingAgents(
            title: String(localized: "Stop \(title)?"), message: ChatSubagents.stopsTaskWarning(agents), run: run)
    }
}

struct SubagentStatusIcon: View {
    let word: SubagentStatusWord
    var size: CGFloat = 16

    var body: some View {
        Group {
            if word == .running {
                Spinner(size: size)
            } else {
                Image(lucide: word.icon, size: size)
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

    var body: some View {
        Group {
            if item.status == .running {
                TimelineView(.periodic(from: .now, by: 1)) { context in
                    label(ChatSubagents.entryTime(item, task: nil, now: context.date))
                }
            } else {
                label(ChatSubagents.entryTime(item, task: nil, now: .now))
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
    var task: AgentTask?
    @State private var showsTask = false

    var body: some View {
        let facts = ChatSubagents.facts(item)
        let prompt = item.prompt.flatMap { $0.isEmpty ? nil : $0 }
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                let word = ChatSubagents.statusWord(item, task: task)
                SubagentStatusIcon(word: word, size: 14)
                Text(word.title).font(.footnote).foregroundStyle(MobileStyle.text)
                SubagentEntryTime(item: item)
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

/// Shows something of an agent from the chat whose row follows it. The row a fork copied keeps the first agent of a
/// task that was handed over, so what is open moves to the chat that gave the task as soon as that is known.
struct SubagentOpener<Content: View>: View {
    let model: ChatModel
    let crumb: SubagentCrumb
    let session: SharedMachineSession?
    @ViewBuilder let content: (ChatModel) -> Content

    var body: some View {
        if let chatID = crumb.chatID, chatID != model.chatID {
            HeldChat(chatID: chatID, beside: model, title: crumb.description, session: session) { followed(from: $0) }
        } else {
            followed(from: model)
        }
    }

    @ViewBuilder private func followed(from opener: ChatModel) -> some View {
        if let giver = giver(from: opener), giver != opener.chatID {
            if giver == model.chatID {
                content(model)
            } else {
                HeldChat(chatID: giver, beside: model, title: crumb.description, session: session, content: content)
                    .id(giver)
            }
        } else {
            content(opener)
        }
    }

    /// The chat that gave the task, once the row of `opener` names another agent than the one that has it.
    private func giver(from opener: ChatModel) -> String? {
        let tasks = session?.tasks ?? model.presentation.agentSources?.tasks
        guard let row = opener.subagentRow(toolUseID: crumb.toolUseID) ?? crumb.row else {
            return ChatSubagents.taskID(id: crumb.toolUseID, origin: "ruimte").flatMap { tasks?.task($0)?.parentId }
        }
        let task = ChatSubagents.taskID(row).flatMap { tasks?.task($0) }
        guard case .handedOver(_, let giver) = AgentCall(row).agent(task: task, forkedAt: opener.info?.forkOf?.at)
        else { return nil }
        return giver
    }
}

/// Holds a chat for as long as something of an agent it started shows. The machine only finds an agent in a chat it has
/// loaded, and that chat says how the agent stands and what it asks.
private struct HeldChat<Content: View>: View {
    let chatID: String
    /// The chat this was opened from, on the same machine.
    let beside: ChatModel
    let title: String
    let session: SharedMachineSession?
    @ViewBuilder let content: (ChatModel) -> Content
    @State private var opener: ChatModel?
    /// Stays set once the machine answered, or a lost link would take the page away again.
    @State private var answered = false

    var body: some View {
        Group {
            if let opener, answered || hasAnswer {
                content(opener)
            } else {
                MobileLoadingRow(String(localized: "Loading conversation…"))
                    .navigationTitle(title).navigationBarTitleDisplayMode(.inline)
            }
        }
        .onAppear {
            let chat = opener ?? ChatModel(client: beside.client, chatID: chatID, machineID: beside.machineID)
            opener = session?.retainChat(chat) ?? chat
            if session == nil { chat.start() }
        }
        .onChange(of: hasAnswer, initial: true) { _, has in answered = answered || has }
        .onDisappear {
            guard let opener else { return }
            if let session { session.releaseChat(opener) } else { opener.stop() }
        }
    }

    private var hasAnswer: Bool { opener?.info != nil || opener?.error != nil }
}

/// A sub-agent's conversation read back in place of the chat. There is nobody to write to, but the chat's composer
/// stays under it for the approvals and questions the chat asks meanwhile.
struct SubagentConversationPage: View {
    /// The chat that started the agent.
    let model: ChatModel
    let crumb: SubagentCrumb
    let session: SharedMachineSession?
    /// What the screen this was opened from knows of the agents of its chat and of the machine.
    let root: ChatPresentation
    @State private var conversation: SubagentConversation
    @State private var presentation = ChatPresentation()
    @State private var prompts: ChatPromptState
    @State private var viewportHeight: CGFloat = 700
    /// Whether the conversation was asked for again since the chat last loaded. A chat that was there before the page
    /// has nothing to wait for.
    @State private var askedAgain = true

    private var client: any MachineRequesting { model.client }
    /// The chat whose thread this is: a delegated agent's own, else the one that started the agent.
    private var chatID: String { conversation.delegatedChat?.chatID ?? model.chatID }
    private var workspace: MobileWorkspace? { root.agentSources?.workspace }
    private var record: ChatSubagentItem? {
        (model.subagentRow(toolUseID: crumb.toolUseID) ?? crumb.row)
            .map {
                ChatSubagents.current(
                    $0, in: root.agentSources?.tasks,
                    forkedAt: model.info?.forkOf?.at ?? root.agentSources?.attention?.forkedAt[model.chatID])
            }
    }
    private var task: AgentTask? {
        (record.flatMap(ChatSubagents.taskID) ?? ChatSubagents.taskID(id: crumb.toolUseID, origin: "ruimte"))
            .flatMap { root.agentSources?.tasks?.task($0) }
    }
    /// What the agent handed in, for one whose conversation the machine no longer has.
    private var report: String? {
        [task?.result?.text, record?.result].compactMap { $0 }.first { !$0.isEmpty }
    }

    /// The requests of the delegated chat this conversation is, answered in that chat and not the parent. None while
    /// the machine still reads the agent that had the task before.
    private var delegatedPrompts: [ChatPromptSubject] {
        guard let delegated = conversation.delegatedChat, record.map({ $0.childId == delegated.chatID }) ?? true
        else { return [] }
        let source = ChatPromptSource(label: crumb.description, provider: delegated.provider)
        return conversation.pending.map { ChatPromptSubject(chatID: delegated.chatID, item: $0, source: source) }
    }

    init(
        model: ChatModel, crumb: SubagentCrumb, session: SharedMachineSession?, root: ChatPresentation? = nil
    ) {
        self.model = model
        self.crumb = crumb
        self.session = session
        self.root = root ?? model.presentation
        _conversation = State(
            initialValue: SubagentConversation(
                client: model.client, chatID: model.chatID, toolUseID: crumb.toolUseID, machineID: model.machineID))
        _prompts = State(
            initialValue: ChatPromptState(machineID: model.machineID, chatID: model.chatID, drafts: .shared))
    }

    var body: some View {
        MobileScrollViewport(edges: .vertical) { insets in
            ChatTimeline(
                presentation: presentation, client: client, chatID: chatID, uiModels: conversation.uiModels,
                workspace: workspace, topInset: insets.top, bottomInset: insets.bottom,
                onNearTop: { if conversation.status == .ready { conversation.loadEarlier() } }
            )
            // The timeline keeps the chat it was made for, which is only known once the machine answered.
            .id(chatID)
            .modifier(ChatToolCallsSetting(presentation: presentation))
        }
        .safeAreaInset(edge: .top, spacing: 0) {
            VStack(spacing: 0) {
                if let record { SubagentInfoBar(item: record, task: task) }
                if let failure = conversation.earlierFailure {
                    SessionErrorBanner(message: failure, retry: conversation.retryEarlier)
                }
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            SubagentComposerDock(
                model: model, prompts: prompts, sources: root.agentSources,
                delegatedProvider: conversation.delegatedChat?.provider,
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
        .onChange(of: delegatedPrompts) { _, others in
            prompts.update(model.pending, others: others, loaded: model.isAttached)
        }
        .task(id: conversation.status == .failed ? task?.id : nil) {
            guard conversation.status == .failed, let id = task?.id else { return }
            await root.agentSources?.tasks?.readResult(id)
        }
        .overlay {
            switch conversation.status {
            case .loading where conversation.items.isEmpty:
                MobileLoadingRow(String(localized: "Loading conversation…")).allowsHitTesting(false)
            case .failed where conversation.items.isEmpty && model.loading:
                MobileLoadingRow(String(localized: "Loading conversation…")).allowsHitTesting(false)
            case .failed where conversation.items.isEmpty && report != nil:
                savedReport
            case .failed where conversation.items.isEmpty:
                ContentUnavailableView {
                    Label(String(localized: "Could not open"), lucideIcon: "triangle-alert", iconSize: 48)
                } description: {
                    Text(conversation.error ?? String(localized: "The machine did not answer."))
                } actions: {
                    Button("Retry", action: retry)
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
            let crumb = SubagentCrumb(
                toolUseID: nested.toolUseID, description: nested.description, chatID: nested.chatID ?? chatID,
                row: nested.row)
            SubagentOpener(model: model, crumb: crumb, session: session) { opener in
                SubagentConversationPage(model: opener, crumb: crumb, session: session, root: root)
            }
        }
        .navigationDestination(item: $presentation.designRequest) { design in
            if let workspace { AgentDesignPage(design: design, workspace: workspace) }
        }
        .alert("This commit is no longer on this machine.", isPresented: Bindable(presentation.commits).gone) {
            Button("OK", role: .cancel) {}
        }
        .onAppear {
            presentation.isReadBack = true
            // The machine answers what a block asks only for a chat this device attached to.
            presentation.blocksReady = false
            presentation.agentSources = root.agentSources
            presentation.computer = root.computer
            presentation.browsers = root.browsers
            conversation.onChange = { [presentation] change in
                switch change {
                case .replaced(let items): presentation.replace(items, info: nil)
                case .updated(let items): for item in items { presentation.upsert(item) }
                case .prepended(let items): presentation.prepend(items)
                }
            }
            conversation.start()
        }
        // The row of the chat that gave the task moves to the next agent by itself.
        .onChange(of: model.subagentRow(toolUseID: crumb.toolUseID)?.childId) { old, _ in
            if old != nil { conversation.refresh() }
        }
        .onChange(of: root.agentSources?.attention?.forkedAt[chatID], initial: true) { _, forkedAt in
            presentation.readBackForkedAt = forkedAt
        }
        .onChange(of: model.connected, initial: true) { _, connected in presentation.setConnected(connected) }
        .onChange(of: conversation.cwd ?? model.info?.cwd ?? "", initial: true) { _, cwd in presentation.setCwd(cwd) }
        .onChange(of: conversation.live, initial: true) { _, live in presentation.setLive(live) }
        .onChange(of: conversation.delegatedChat?.provider ?? model.info?.provider, initial: true) { _, provider in
            presentation.readBackProvider = provider
        }
        .onChange(of: model.loading, initial: true) { _, loading in
            if loading { askedAgain = false } else { askAgain() }
        }
        .onChange(of: conversation.status) { _, _ in askAgain() }
        .onDisappear { conversation.stop() }
        .modifier(HoldsChat(model: model, session: session))
        .modifier(
            SubagentStopButton(model: model, crumb: crumb, offered: offersStop, tasks: root.agentSources?.tasks))
    }

    /// A fork that led to the chat of its original may not stop the agent there.
    private var offersStop: Bool {
        crumb.chatID.map { $0 == model.chatID } ?? (root === model.presentation)
    }

    private var savedReport: some View {
        ScrollView {
            VStack(spacing: 12) {
                ChatReportCard(text: report ?? "")
                Button("Retry", action: retry).buttonStyle(.bordered)
            }
            .padding(ChatTimeline.rowInset)
            .frame(maxWidth: MobileMetrics.chatColumn)
            .frame(maxWidth: .infinity)
        }
        .modifier(
            ChatLinkRouting(
                context: ChatContentContext(
                    client: client, chatID: chatID, cwd: presentation.cwd, workspace: workspace,
                    connected: presentation.connected, commits: presentation.commits)))
    }

    /// The machine finds the agent only in a chat it has, so a chat that did not load goes first.
    private func retry() {
        if model.isAttached || !model.connected { conversation.retry() } else if !model.loading { model.attach() }
    }

    /// The machine may have been asked before it had the chat again. Once, since the next failure is a real one.
    private func askAgain() {
        guard conversation.status == .failed, model.isAttached, !askedAgain else { return }
        askedAgain = true
        conversation.retry()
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
    let sources: ChatAgentSources?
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
            let subject = prompts.subjects.first { $0.item == pending }
            if let chatID = subject?.chatID {
                ChatPromptCard(
                    prompts: prompts, item: pending, connected: model.connected, hasDraft: false,
                    denyReason: model.takesDenyReason(provider: delegatedProvider), availableHeight: availableHeight,
                    source: subject?.source
                ) { action, values in
                    var payload = values
                    payload["chatId"] = .string(chatID)
                    _ = try await model.client.request(action, payload: .object(payload))
                }
            } else {
                ChatPromptCard(
                    prompts: prompts, item: pending, model: model, hasDraft: false, availableHeight: availableHeight,
                    source: ChatPromptSource(asking: model, sources: sources))
            }
        }
        .frame(maxWidth: MobileMetrics.chatColumn)
        .padding(.horizontal, 14).padding(.vertical, 12)
        .frame(maxWidth: .infinity)
    }
}

/// A sub-agent over its chat on an iPad: its conversation, and Open as view, which shows it in the content on this iPad
/// only, as the desktop does.
struct SubagentSheet: View {
    let model: ChatModel
    let crumb: SubagentCrumb
    let session: SharedMachineSession?
    let openAsView: () -> Void
    let close: () -> Void

    var body: some View {
        NavigationStack {
            SubagentOpener(model: model, crumb: crumb, session: session) { opener in
                SubagentConversationPage(model: opener, crumb: crumb, session: session, root: model.presentation)
            }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { CloseButton(action: close) }
                ToolbarItem(placement: .primaryAction) {
                    Button(String(localized: "Open as view"), lucideIcon: "columns-2", action: openAsView)
                }
            }
        }
    }
}

/// Stop in the toolbar over a sub-agent's conversation, where the list of agents would offer it.
private struct SubagentStopButton: ViewModifier {
    /// The chat that started the agent.
    let model: ChatModel
    let crumb: SubagentCrumb
    let offered: Bool
    let tasks: TaskStore?
    @State private var ending: EndingAgents?
    @State private var failure: String?

    func body(content: Content) -> some View {
        content
            .toolbar {
                if let record, let stop {
                    ToolbarItem(placement: .primaryAction) {
                        Button(String(localized: "Stop"), lucideIcon: "square", role: .destructive) {
                            Task {
                                if case .task(let childID) = stop {
                                    ending = await model.stopTaskQuestion(
                                        childID, title: ChatSubagents.title(record)
                                    ) { await send(stop) }
                                } else {
                                    await send(stop)
                                }
                            }
                        }
                    }
                }
            }
            .endingAgentsConfirmation($ending)
            .failureAlert("Could not stop sub-agent", $failure)
    }

    private var record: ChatSubagentItem? { model.subagentRow(toolUseID: crumb.toolUseID) }
    private var task: AgentTask? { record.flatMap(ChatSubagents.taskID).flatMap { tasks?.task($0) } }
    private var stop: SubagentStop? {
        guard offered else { return nil }
        return record.flatMap {
            ChatSubagents.stop(
                AgentCall($0), task: task, in: model.chatID, forkedAt: model.info?.forkOf?.at,
                turnRunning: model.working)
        }
    }

    private func send(_ kind: SubagentStop) async {
        // The task may have settled or gone to another agent while the question stood.
        guard stop == kind else { return }
        do {
            try await model.stopSubagent(crumb.toolUseID, in: model.chatID, kind: kind)
        } catch {
            failure = error.localizedDescription
        }
    }
}
