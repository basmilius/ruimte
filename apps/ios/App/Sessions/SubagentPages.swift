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
    /// `chatID` is the chat that started it, which for one below another agent is not this chat.
    func stopSubagent(_ toolUseID: String, in chatID: String) async throws {
        _ = try await client.request(
            .chatStopSubagent, payload: .object(["chatId": .string(chatID), "toolUseId": .string(toolUseID)]))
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
    @State private var showsTask = false

    var body: some View {
        let facts = ChatSubagents.facts(item)
        let prompt = item.prompt.flatMap { $0.isEmpty ? nil : $0 }
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                let word = ChatSubagents.statusWord(item, task: nil)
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
    /// The chat whose thread this is: a delegated agent's own, else the one that started the agent.
    private var chatID: String { conversation.delegatedChat?.chatID ?? crumb.chatID ?? model.chatID }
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
            initialValue: SubagentConversation(
                client: model.client, chatID: crumb.chatID ?? model.chatID, toolUseID: crumb.toolUseID))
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
            // The timeline keeps the chat it was made for, which is only known once the machine answered.
            .id(chatID)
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
            SubagentConversationPage(
                model: model,
                crumb: SubagentCrumb(
                    toolUseID: nested.toolUseID, description: nested.description,
                    chatID: nested.chatID ?? (chatID == model.chatID ? nil : chatID)),
                session: session)
        }
        .onAppear {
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
        .onChange(of: model.connected, initial: true) { _, connected in presentation.setConnected(connected) }
        .onChange(of: conversation.cwd ?? model.info?.cwd ?? "", initial: true) { _, cwd in presentation.setCwd(cwd) }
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
                    if let record, let stop = ChatSubagents.stop(AgentCall(record), turnRunning: model.working) {
                        ToolbarItem(placement: .primaryAction) {
                            Button(String(localized: "Stop"), lucideIcon: "square", role: .destructive) {
                                Task {
                                    if stop == .task, let childID = record.childId {
                                        ending = await model.stopTaskQuestion(
                                            childID, title: ChatSubagents.title(record), run: send)
                                    } else {
                                        await send()
                                    }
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
        .failureAlert("Could not stop sub-agent", $failure)
    }

    private var record: ChatSubagentItem? { model.presentation.subagent(toolUseID: crumb.toolUseID)?.item.subagentItem }

    private func send() async {
        do {
            try await model.stopSubagent(crumb.toolUseID, in: crumb.chatID ?? model.chatID)
        } catch {
            failure = error.localizedDescription
        }
    }
}
