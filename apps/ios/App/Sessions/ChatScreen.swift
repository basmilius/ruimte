import RuimtePulsar
import RuimteTransport
import SwiftUI

struct ChatScreen: View {
    @AppStorage(Settings.chatStreaming) private var streamingMode
    @State private var model: ChatModel
    @State private var visible = false
    @State private var holdingChat = false
    /// Whether the session already held this chat's model when the screen took it, for a report of a missing card.
    @State private var openedShared = false
    @State private var showingClear = false
    @State private var clearDraft: String?
    @State private var agentScope: ChatAgentScope?
    @State private var showingPlans = false
    @State private var renaming = false
    @State private var renameText = ""
    @State private var endingAgents: EndingAgents?
    @State private var activityFailure: ChatActivityFailure?
    @State private var backgroundOutput: ChatBackgroundRoute?
    @State private var prompts: ChatPromptState
    @State private var promptFeed: ChatPromptFeed
    @State private var viewportHeight: CGFloat = 700
    @State private var composerFocused = false
    @State private var draftFocus = ChatDraftFocusHandoff()
    @State private var composerSheets = ChatComposerSheets()
    @State private var messagesBelow = false
    /// Whether a person reads back in the thread, where the composer shows its field alone.
    @State private var readsBack = false
    @State private var viewportWidth: CGFloat = 0
    @State private var showingIndex = false
    @State private var indexOnScreen: Set<String> = []
    @State private var openedAtQuestion = false
    /// A fork asked for from the message index, shown once the index has gone.
    @State private var forkAfterIndex: String?
    @State private var showingBookmarks = false
    /// A rename asked for from the bookmark list, asked once the list has gone.
    @State private var renameAfterList: String?
    @State private var namingBookmark: String?
    @State private var bookmarkName = ""
    @Environment(\.horizontalSizeClass) private var sizeClass
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.projectNavigator) private var navigator
    /// The router that shows a sub-agent beside the chat; a chat pushed over a list opens it in its own stack.
    private var inspector: (any ProjectNavigator)? { navigator?.placement == .beside ? navigator : nil }
    let title: String
    let isPrepared: Bool
    /// Whether the machine takes what a block of this chat asks, which Home says once its watch stands.
    let blocksReady: Bool
    /// The project the chat stands in, which is what a fork's way back and a summary's way to the fork need.
    let workspace: MobileWorkspace?
    /// Passed in rather than read from the environment, which a pushed navigation destination does not inherit from
    /// the view that declared it.
    let machineSession: SharedMachineSession?
    /// Under the title, such as the run of a routine this chat is.
    let subtitle: String?
    /// Set for the conversation behind Home.
    let home: ChatHome?

    init(
        client: any MachineRequesting, chatID: String, title: String, isPrepared: Bool = true,
        blocksReady: Bool = true, workspace: MobileWorkspace? = nil, session: SharedMachineSession? = nil,
        subtitle: String? = nil, home: ChatHome? = nil
    ) {
        self.home = home
        let machineID = (session ?? workspace?.session)?.machine.id ?? "local"
        _model = State(initialValue: ChatModel(client: client, chatID: chatID, machineID: machineID))
        _prompts = State(initialValue: ChatPromptState(machineID: machineID, chatID: chatID, drafts: .shared))
        self.title = title
        self.isPrepared = isPrepared
        self.blocksReady = blocksReady
        self.workspace = workspace
        machineSession = session ?? workspace?.session
        _promptFeed = State(initialValue: ChatPromptFeed(session: session ?? workspace?.session))
        self.subtitle = subtitle
    }

    var body: some View {
        VStack(spacing: 0) {
            if let error = home?.trouble() ?? model.error {
                SessionErrorBanner(
                    message: error, retryTitle: String(localized: "Reload conversation"), retry: reload)
            }
            if let missing = model.missingProvider {
                PageBanner(icon: "circle-alert", title: missing, warning: true) {
                    if model.presentation.forkable, let turnID = model.presentation.lastSettledTurnID,
                        model.presentation.forkRefusal(turnID: turnID) == nil
                    {
                        Button(String(localized: "Continue with another provider")) {
                            model.presentation.forkRequest = ChatForkRequest(turnID: turnID)
                        }
                    }
                }
            }
            MobileScrollViewport(edges: .top) { insets in
                ChatTimeline(
                    presentation: model.presentation, client: model.client, chatID: model.chatID,
                    uiModels: model.uiModels, workspace: workspace,
                    topInset: insets.top, composer: AnyView(composerDock), composerFolded: composerFolded,
                    latestButton: showScrollButton && !scrollButtonBesideComposer ? AnyView(scrollToBottomButton) : nil,
                    status: timelineStatus,
                    onViewportHeightChanged: { viewportHeight = $0 }, dismissKeyboard: { composerFocused = false },
                    onMessagesBelowChanged: { messagesBelow = $0 },
                    onReadsBackChanged: { readsBack = $0 },
                    onNearTop: { model.loadOlderIfIdle() }
                )
                .modifier(ChatToolCallsSetting(presentation: model.presentation))
            }
            .overlay(alignment: .top) {
                if model.loadingHistory {
                    MobileLoadingRow(String(localized: "Loading earlier messages"))
                        .padding(.top, 8)
                        .allowsHitTesting(false)
                }
            }
        }
        .onGeometryChange(for: CGSize.self) {
            $0.size
        } action: {
            viewportWidth = $0.width
        }
        .modifier(
            ChatPromptFeedTracking(
                feed: promptFeed, prompts: prompts, model: model, attention: machineSession?.attention,
                visible: visible)
        )
        .task(id: promptGap) { await reportGap(model.chatID) { promptGap } }
        .task(id: childPromptGap) { await reportGap("\(model.chatID)/children") { childPromptGap } }
        .onChange(of: prompts.activeID) { previous, next in
            if let focus = draftFocus.focus(from: previous, to: next, focused: composerFocused, visible: visible) {
                composerFocused = focus
            }
        }
        .ignoresSafeArea(edges: .bottom)
        .background(MobileStyle.surface.ignoresSafeArea())
        .navigationTitle(title)
        .modifier(
            ChatForkTitle(subtitle: forkSubtitle, plain: subtitle) { Section(forkLine ?? "") { forkBackItems } }
        )
        .navigationBarTitleDisplayMode(.inline)
        .accessibilityAction(.escape) { composerFocused = false }
        .toolbar {
            ToolbarItem(id: "chat.actions", placement: .topBarTrailing) {
                Menu {
                    ChatMenuContent { chatMenu }
                } label: {
                    Image(lucide: "ellipsis")
                }
                .accessibilityLabel("Conversation actions")
                .accessibilityIdentifier("chat.menu")
            }
        }
        .modifier(ChatStateToolbar(model: model, alerts: machineSession?.alerts))
        // Kept off the toolbar item: presentations inside it went with the item's host whenever the menu opened.
        .popover(isPresented: $showingIndex, attachmentAnchor: .point(.topTrailing), arrowEdge: .top) {
            ChatMessageIndex(
                marks: messageMarks, onScreen: indexOnScreen, olderCursor: model.history.cursor,
                presentation: model.presentation,
                loadOlder: { model.loadOlderIfIdle() },
                jump: { model.presentation.reveal(entryID: $0, flashing: true) },
                fork: { turnID in
                    forkAfterIndex = turnID
                    showingIndex = false
                }
            )
            .modifier(MobileSheetSurface())
        }
        .popover(isPresented: $showingBookmarks, attachmentAnchor: .point(.topTrailing), arrowEdge: .top) {
            ChatBookmarkList(
                presentation: model.presentation,
                jump: { id in Task { await model.revealBookmark(id) } },
                rename: { id in
                    renameAfterList = id
                    showingBookmarks = false
                },
                remove: { id in Task { await model.removeBookmark(id) } }
            )
            .modifier(MobileSheetSurface())
        }
        .alert("Rename chat", isPresented: $renaming) {
            TextField("Name", text: $renameText)
            Button("Cancel", role: .cancel) {}
            Button("Save", action: rename)
        }
        .onChange(of: showingIndex) { _, showing in
            guard !showing, let turnID = forkAfterIndex else { return }
            forkAfterIndex = nil
            model.presentation.forkRequest = ChatForkRequest(turnID: turnID)
        }
        .onChange(of: showingBookmarks) { _, showing in
            guard !showing, let id = renameAfterList else { return }
            renameAfterList = nil
            askBookmarkName(id)
        }
        .task(id: openingQuestion) {
            guard let id = openingQuestion else { return }
            openedAtQuestion = true
            model.presentation.reveal(entryID: id, staying: true)
        }
        .task(id: model.presentation.uiChoiceRequest) { await revealRequestedChoice() }
        .task(id: model.presentation.quoteRequest) {
            if let jump = model.presentation.quoteRequest { await model.revealQuote(jump) }
        }
        .onChange(of: model.presentation.promptRequest) { _, chatID in
            guard let chatID else { return }
            model.presentation.promptRequest = nil
            prompts.show(chatID: chatID)
        }
        .onChange(of: model.presentation.bookmarkRequest) { _, request in
            guard let request else { return }
            model.presentation.bookmarkRequest = nil
            handle(request)
        }
        .alert(
            "This commit is no longer on this machine.",
            isPresented: Bindable(model.presentation.commits).gone
        ) {
            Button("OK", role: .cancel) {}
        }
        .alert(
            namingBookmark.flatMap { model.presentation.bookmarks[$0]?.name } == nil
                ? "Name this bookmark" : "Rename bookmark",
            isPresented: $namingBookmark.isPresent()
        ) {
            TextField("Name, optional", text: $bookmarkName)
            Button("Cancel", role: .cancel) { namingBookmark = nil }
            Button("Save") {
                guard let id = namingBookmark else { return }
                namingBookmark = nil
                let name = bookmarkName
                Task { await model.nameBookmark(id, name: name) }
            }
        }
        .modifier(ChatVisualDialogs(model: model))
        .modifier(ChatImageSaveRouting(coordinator: model.uiModels.imageSave))
        .mobileSheet(
            item: Binding(
                get: { model.presentation.forkRequest }, set: { model.presentation.forkRequest = $0 })
        ) { request in
            let origin = workspace.flatMap { ChatForking.origin(in: $0.storedViews, chatID: model.chatID) }
            ChatForkSheet(
                model: model, turnID: request.turnID, originalTitle: origin?.title ?? title, origin: origin?.shape,
                forked: openFork)
        }
        .mobileSheet(
            item: Binding(
                get: { model.presentation.pointsRequest }, set: { model.presentation.pointsRequest = $0 })
        ) { request in
            ChatQuoteSheet(request: request) { points in
                model.composition.ask(points, from: request.itemID)
                composerFocused = true
            }
        }
        .navigationDestination(
            item: Binding(get: { model.presentation.openRequest }, set: { model.presentation.openRequest = $0 })
        ) { id in
            if let workspace, let item = workspace.item(id) {
                ProjectItemPage(workspace: workspace, item: item)
            } else {
                ContentUnavailableView(
                    String(localized: "This chat is no longer in the project"), lucideIcon: "square-x")
            }
        }
        .mobileSheet(isPresented: compact($composerSheets.settings)) { ChatRunSettings(model: model) }
        // Beside an iPad's sidebar it grows out of the composer, where the model's pill stands.
        .popover(
            isPresented: regular($composerSheets.settings), attachmentAnchor: .point(.bottom), arrowEdge: .bottom
        ) {
            ChatRunSettings(model: model)
                .frame(minWidth: 380, idealWidth: 420, minHeight: 520)
                .modifier(MobileSheetSurface())
        }
        // From the screen, like Run settings: the pill sits in the composer's own hosting controller, inside the
        // timeline's UIKit container.
        .mobileSheet(isPresented: $composerSheets.queue) {
            ChatQueueSheet(model: model) { composerFocused = true }
        }
        .onChange(of: composerSheets.queue) { _, showing in
            chatPresentationLog.notice("queue \(showing ? "opens" : "closed", privacy: .public)")
        }
        .mobileSheet(isPresented: $showingPlans) {
            if let plans = machineSession?.plans {
                PlanSheet(store: plans, chatID: model.chatID, chatTitle: title, model: model)
            }
        }
        .mobileSheet(item: $backgroundOutput) { route in
            ChatBackgroundOutputSheet(model: model, task: route.task)
        }
        .mobileSheet(item: $agentScope) { scope in
            ChatAgentSheet(
                model: model, tasks: machineSession?.tasks, attention: machineSession?.attention, scope: scope
            ) { model.presentation.conversationRequest = $0 }
        }
        .navigationDestination(
            item: Binding(
                get: { inspector == nil ? model.presentation.conversationRequest : nil },
                set: { model.presentation.conversationRequest = $0 })
        ) { crumb in
            SubagentOpener(model: model, crumb: crumb, session: machineSession) { opener in
                SubagentConversationPage(
                    model: opener, crumb: crumb, session: machineSession, root: model.presentation)
            }
        }
        .navigationDestination(item: Bindable(model.presentation).designRequest) { design in
            if let workspace {
                AgentDesignPage(design: design, workspace: workspace)
            }
        }
        .navigationDestination(item: Bindable(model.presentation).outputRequest) { open in
            if let context = outputContext {
                OutputItemPage(context: context, artifactID: open.artifactID, title: open.title, pinned: open.versionID)
            }
        }
        .onChange(of: model.presentation.conversationRequest) { _, crumb in
            guard let crumb, let inspector else { return }
            model.presentation.conversationRequest = nil
            inspector.inspect(PadSubagentPane(model: model, crumb: crumb, session: machineSession))
        }
        .onAppear {
            chatPresentationLog.notice("chat appeared \(model.chatID, privacy: .public)")
            visible = true
            if isPrepared { start() }
            promptFeed.follow(
                promptFeed.wanted(under: model, attention: machineSession?.attention), client: model.client,
                machineID: model.machineID)
        }
        .onChange(of: isPrepared) { _, prepared in
            guard prepared && visible else { return }
            // The machine loaded the chat only now, so what this screen asked before was refused.
            let retry = holdingChat && !model.isAttached
            start()
            if retry { model.attach() }
        }
        .onChange(of: blocksReady) { _, ready in model.presentation.blocksReady = ready }
        .onDisappear {
            chatPresentationLog.notice("chat disappeared \(model.chatID, privacy: .public)")
            visible = false
            promptFeed.stop()
            model.uiModels.imageSave.close()
            if holdingChat {
                holdingChat = false
                if let machineSession { machineSession.releaseChat(model) } else { model.stop() }
            }
        }
        .endingAgentsConfirmation($endingAgents)
        .alert(
            activityFailure?.title ?? "",
            isPresented: $activityFailure.isPresent(),
            presenting: activityFailure
        ) { _ in
            Button("OK") {}
        } message: { failure in
            Text(failure.message)
        }
        .alert("Clear this conversation?", isPresented: $showingClear) {
            Button("Cancel", role: .cancel) { clearDraft = nil }
            Button("Clear conversation", role: .destructive) {
                let snapshot = clearDraft
                clearDraft = nil
                Task {
                    if await model.perform(.chatClear, ["force": .bool(true)]), let snapshot, model.draft == snapshot {
                        model.draft = ""
                    }
                }
            }
        } message: {
            Text("Deletes the conversation on every device and stops the current turn.")
        }
        .onAppear { AppUsage.screen(.screenChat) }
    }

    private var timelineStatus: AnyView? {
        if !isPrepared || model.loading {
            return AnyView(MobileLoadingRow(String(localized: "Loading conversation…")))
        }
        if model.messageCount == 0 {
            return AnyView(
                ContentUnavailableView(
                    String(localized: "Start a conversation"), lucideIcon: "messages-square",
                    description: Text("Messages and agent work appear here.")))
        }
        return nil
    }

    /// Clears the request once it was revealed, so tapping the same line again asks again.
    private func revealRequestedChoice() async {
        guard let target = model.presentation.uiChoiceRequest else { return }
        await model.revealUiChoice(target)
        if !Task.isCancelled, model.presentation.uiChoiceRequest == target {
            model.presentation.uiChoiceRequest = nil
        }
    }

    private func start() {
        guard !holdingChat else { return }
        holdingChat = true
        if let machineSession {
            let fallback = model
            model = machineSession.retainChat(fallback)
            openedShared = model !== fallback
        } else {
            model.start()
        }
        let chat = model
        chat.steersByDefault = { [weak machineSession] in machineSession?.icons.steerMessages ?? false }
        model.presentation.home = home
        model.presentation.blocksReady = blocksReady
        model.furnish(session: machineSession, workspace: workspace)
        let skillSession = machineSession
        model.ruimteSkills = { [weak skillSession] in skillSession?.skills.skills ?? [] }
        if let workspace {
            let chatID = model.chatID
            let session = machineSession
            let output =
                model.presentation.projectOutput ?? ProjectOutput(client: model.client, projectID: workspace.projectID)
            model.presentation.projectOutput = output
            output.start(gated: true)
            model.referenceSource = ChatReferenceSource(
                items: { [weak workspace, weak chat, weak session, weak output] in
                    guard let workspace else { return [] }
                    return ChatReferables.withReached(
                        ChatReferables.project(
                            views: workspace.storedViews, chatID: chatID, place: workspace.artworkSource.place)
                            + (session?.icons.outputReferences == true
                                ? ChatReferables.output(output?.items ?? []) : []),
                        ownID: workspace.projectID, ownName: workspace.summary?.name ?? "",
                        reached: chat?.reachedProjects ?? [])
                },
                viewReferences: { [weak session] in session?.icons.viewReferences ?? false })
            // Up front as well as at a `#`, so a chip of a message already sent shows where it points.
            Task { await chat.refreshReachedProjects() }
            model.presentation.places = ChatPlaces(
                title: { ChatForking.origin(in: workspace.storedViews, chatID: $0)?.title },
                shape: { ChatForking.origin(in: workspace.storedViews, chatID: $0)?.shape },
                waitingChild: { [weak session] id in
                    guard ChatForking.origin(in: workspace.storedViews, chatID: id) == nil,
                        let task = session?.tasks.childTask(id), task.parentId == chatID, task.status == .open
                    else { return nil }
                    return task.title
                },
                arrival: { await workspace.arrival(of: $0) })
        }
    }

    /// An answer of Home opens at its question, so a person reads it from the start.
    private var openingQuestion: String? {
        guard home != nil, holdingChat, !openedAtQuestion, !model.loading else { return nil }
        return messageMarks.last?.id
    }

    private var messageMarks: [ChatMessageMark] { model.presentation.marks }

    private var forkOf: String? { model.info?.forkOf?.chatId }
    private var originalTitle: String? { forkOf.flatMap { model.presentation.places?.title($0) } }

    private var forkLine: String? {
        ChatForking.forkLine(
            forkOf: model.info?.forkOf,
            turnIDs: model.presentation.turnIDs,
            complete: model.history.cursor == nil, moment: { ChatLimits.moment($0) })
    }

    private var forkSubtitle: String? {
        guard forkOf != nil else { return nil }
        return originalTitle.map { String(localized: "Fork of \($0)") }
            ?? String(localized: "Fork", comment: "A forked conversation")
    }

    /// The chat's menu: a row for the chat itself, what opens over it, snoozing and how replies show, then clearing it.
    @ViewBuilder private var chatMenu: some View {
        ControlGroup {
            if workspace.map({ ChatForking.origin(in: $0.storedViews, chatID: model.chatID) != nil }) == true {
                Button(String(localized: "Rename"), lucideIcon: "square-pen") {
                    renameText = title
                    renaming = true
                }
            }
            forkItem
            Button(String(localized: "Reload"), lucideIcon: "rotate-cw", action: reload)
        }
        .disabled(!isPrepared)
        if forkOf != nil {
            Section(forkLine ?? "") { forkBackItems }
        }
        Section {
            if let plans = machineSession?.plans, let plan = plans.plans(for: model.chatID).first {
                Button {
                    showingPlans = true
                } label: {
                    Label(String(localized: "Plan"), lucideIcon: "list-checks")
                    Text(
                        plans.unseen.contains(model.chatID)
                            ? "New · \(plan.progress.finished) of \(plan.progress.total)"
                            : "\(plan.progress.finished) of \(plan.progress.total)")
                }
                .accessibilityIdentifier("chat.plan")
            }
            if model.hasSubagentRows {
                Button(String(localized: "Sub-agents"), lucideIcon: "bot") {
                    agentScope = .all
                }
                .accessibilityIdentifier("chat.subagents")
            }
            if !model.presentation.bookmarks.isEmpty {
                Button {
                    showingBookmarks = true
                } label: {
                    Label(String(localized: "Bookmarks"), lucideIcon: "bookmark")
                    Text("\(model.presentation.bookmarks.count)")
                }
                .accessibilityIdentifier("chat.bookmarks")
            }
            if messageMarks.count >= 3 {
                Button(String(localized: "Messages"), lucideIcon: "list") {
                    indexOnScreen = Set(model.presentation.visibleEntryIDs())
                    showingIndex = true
                }
                .accessibilityIdentifier("chat.messages")
            }
        }
        Section {
            Group { snoozeItems }.disabled(!isPrepared)
            Picker(selection: $streamingMode) {
                ForEach(ChatStreamingMode.allCases, id: \.self) { mode in Text(mode.label).tag(mode) }
            } label: {
                Label(String(localized: "Show replies"), lucideIcon: "message-square")
                Text(streamingMode.label)
            }
            .pickerStyle(.menu)
        }
        Section {
            Button(String(localized: "Clear conversation…"), lucideIcon: "eraser", role: .destructive) {
                showingClear = true
            }
            .disabled(!isPrepared)
        }
    }

    /// Snooze while the chat has none, and Unsnooze with its time once it has, as the desktop sidebar offers them.
    @ViewBuilder private var snoozeItems: some View {
        if let snoozes = machineSession?.snoozes {
            if let until = snoozes.until(model.chatID) {
                Button {
                    snoozes.clear(model.chatID)
                } label: {
                    Label(String(localized: "Unsnooze"), lucideIcon: "alarm-clock-off")
                    Text("Snoozed until \(SnoozeChoice.moment(until, from: .now))")
                }
            } else {
                Menu {
                    SnoozeChoices { snoozes.snooze(model.chatID, until: $0) }
                } label: {
                    Label(String(localized: "Snooze"), lucideIcon: "alarm-clock")
                }
            }
        }
    }

    private func reload() {
        guard let home else {
            model.attach()
            return
        }
        Task {
            // Read what there is all the same. The banner says why a message would not go out.
            try? await home.prepare()
            model.attach()
        }
    }

    private func rename() {
        guard let workspace else { return }
        Task { await workspace.rename(model.chatID, to: renameText) }
    }

    /// Forks after the last turn that ended. The row has no room to say why it cannot; "Fork from here" on a message does.
    @ViewBuilder private var forkItem: some View {
        if model.presentation.forkable, let turnID = model.presentation.lastSettledTurnID {
            let refusal = model.presentation.forkRefusal(turnID: turnID)
            Button(String(localized: "Fork", comment: "Starts a new chat from this one"), lucideIcon: "git-fork") {
                model.presentation.forkRequest = ChatForkRequest(turnID: turnID)
            }
            .disabled(refusal != nil)
            .accessibilityHint(refusal ?? "")
        }
    }

    @ViewBuilder private var forkBackItems: some View {
        if let forkOf {
            let refusal = ChatForking.summaryRefusal(
                info: model.info, originalPresent: workspace == nil || originalTitle != nil)
            Button {
                Task { await model.perform(.chatSummarize) }
            } label: {
                Label(String(localized: "Summarize for the original"), lucideIcon: "message-square-share")
                Text(refusal ?? originalTitle ?? "")
            }
            .disabled(refusal != nil)
            Button(String(localized: "Show original"), lucideIcon: "undo-2") {
                model.presentation.openRequest = forkOf
            }
            .disabled(originalTitle == nil)
        }
    }

    /// Opens the fork once the machine has written it into the project, as the desktop reveals it.
    private func openFork(_ id: String) {
        let model = model
        Task {
            await model.refreshForks()
            guard !id.isEmpty, let places = model.presentation.places, await places.arrival(id) else { return }
            model.presentation.openRequest = id
        }
    }

    private func handle(_ request: ChatBookmarkRequest) {
        switch request.action {
        case .add:
            Task {
                if await model.addBookmark(request.itemID) { askBookmarkName(request.itemID) }
            }
        case .rename: askBookmarkName(request.itemID)
        case .remove: Task { await model.removeBookmark(request.itemID) }
        }
    }

    private func askBookmarkName(_ id: String) {
        bookmarkName = model.presentation.bookmarks[id]?.name ?? ""
        namingBookmark = id
    }

    private func compact(_ binding: Binding<Bool>) -> Binding<Bool> {
        sizeClass == .regular ? .constant(false) : binding
    }

    private func regular(_ binding: Binding<Bool>) -> Binding<Bool> {
        sizeClass == .regular ? binding : .constant(false)
    }

    private var showScrollButton: Bool { messagesBelow && !model.loading }

    private var outputContext: OutputContext? {
        if let workspace { return OutputContext(workspace: workspace) }
        return machineSession.map { OutputContext(session: $0, client: model.client) }
    }
    private var scrollButtonBesideComposer: Bool {
        // It stands outside the column, which stays in the middle, so both sides need the room.
        sizeClass == .regular && viewportWidth >= MobileMetrics.chatColumn + 2 * (44 + 16 + 14)
    }

    private var scrollToBottomButton: some View {
        Button {
            model.presentation.goToLatest()
        } label: {
            Image(lucide: "arrow-down", size: 16)
                .frame(width: 36, height: 36)
                .glassEffect(.regular.interactive(), in: .circle)
                .frame(width: 44, height: 44)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .hoverEffect(.highlight)
        .accessibilityLabel("Scroll to latest message")
        .accessibilityIdentifier("chat.scroll-to-bottom")
    }

    private var composerFolded: Bool { readsBack && !composerFocused && prompts.active == nil }

    private var composerDock: some View {
        VStack(spacing: 0) {
            if prompts.active == nil {
                if let proposals = machineSession?.proposals {
                    ChatProposalDock(
                        store: proposals, chatID: model.chatID, client: model.client, connected: model.connected)
                    ChatSecretDock(
                        store: proposals, chatID: model.chatID, client: model.client, connected: model.connected)
                }
                ChatLimitBanner(
                    model: model, resumeAllowed: machineSession?.icons.resumeAtReset ?? false, openFork: openFork)
                VStack(spacing: 0) {
                    ChatGoalDock(model: model)
                    ChatCompactionDock(model: model)
                    ChatActivityChips(
                        model: model, tasks: machineSession?.tasks,
                        openAgents: { agentScope = .current },
                        failure: $activityFailure,
                        opened: $backgroundOutput,
                        plans: machineSession?.plans,
                        openPlans: { showingPlans = true }
                    )
                }
                .modifier(ComposerHostedFold(open: !composerFolded, standsOver: true))
                ChatComposerAccessory(model: model, focused: $composerFocused, availableHeight: viewportHeight)
            }
            ChatComposerRow(showsStop: model.working && prompts.active == nil && !composerFolded) {
                promptComposer
            } stop: {
                stopButton
            }
            if prompts.active == nil {
                ChatComposerPills(model: model, sheets: composerSheets, focused: $composerFocused)
                    .padding(.top, 4)
                    .modifier(ComposerHostedFold(open: !composerFolded))
            }
        }
        .frame(maxWidth: MobileMetrics.chatColumn)
        .overlay(alignment: .bottomTrailing) {
            if scrollButtonBesideComposer {
                scrollToBottomButton
                    .opacity(showScrollButton ? 1 : 0)
                    .allowsHitTesting(showScrollButton)
                    .accessibilityHidden(!showScrollButton)
                    .padding(.bottom, 8)
                    .alignmentGuide(.trailing) { $0[.leading] - 16 }
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .frame(maxWidth: .infinity)
        .fixedSize(horizontal: false, vertical: true)
    }

    /// Reports a gap that is still there after the reporter's delay; `gap` is read again then.
    private func reportGap(_ key: String, _ gap: () -> ChatPromptGap?) async {
        let reporter = ChatPromptGapReporter.shared
        reporter.observe(chatID: key, gap: gap(), now: .now)
        guard gap() != nil else { return }
        try? await Task.sleep(for: .seconds(ChatPromptGapReporter.delay))
        guard !Task.isCancelled else { return }
        reporter.observe(chatID: key, gap: gap(), now: .now)
    }

    /// A request the thread shows as waiting on a person that the composer has no card for, while the chat is in
    /// sight and up to date.
    private var promptGap: ChatPromptGap? {
        guard visible, model.connected, !model.loading else { return nil }
        let answerable = Set(prompts.subjects.filter { $0.chatID == nil }.map(\.item.id))
        guard let missing = model.presentation.holdingTurn.subtracting(answerable).sorted().first else { return nil }
        let approval = if case .approval = model.presentation.item(missing) { true } else { false }
        return ChatPromptGap(
            pending: model.pending.count, subjects: prompts.subjects.count, answered: prompts.answeredCount,
            activeSet: prompts.activeID != nil, approval: approval, sharedModel: openedShared,
            rejectedEvent: model.reattachedOverRejectedEvent)
    }

    /// A chat a row of this one opened that the row says waits on the person, while no card of it is here.
    private var childPromptGap: ChatPromptGap? {
        guard visible, model.connected, !model.loading else { return nil }
        let carded = Set(prompts.subjects.compactMap(\.chatID))
        let attention = machineSession?.attention
        guard
            let childID = model.subagentRows.lazy.map({
                ChatSubagents.current($0, in: machineSession?.tasks, forkedAt: model.info?.forkOf?.at)
            }).first(
                where: { row in
                    guard let id = row.childId, !carded.contains(id) else { return false }
                    return row.status == .running && ChatSubagents.childWaiting(row, attention: attention)
                })?.childId
        else { return nil }
        let child = promptFeed.model(for: childID)
        let attach: ChatPromptGap.Child.Attach =
            if let child {
                child.loading ? .inFlight : child.error != nil ? .failed : child.info != nil ? .finished : .none
            } else {
                .none
            }
        let status = child?.info.flatMap { AgentStatus(rawValue: $0.status)?.rawValue } ?? "unknown"
        var gap = ChatPromptGap(
            pending: model.pending.count, subjects: prompts.subjects.count, answered: prompts.answeredCount,
            activeSet: prompts.activeID != nil, approval: false, sharedModel: openedShared,
            rejectedEvent: model.reattachedOverRejectedEvent)
        gap.child = ChatPromptGap.Child(
            followed: child != nil, attach: attach, status: status, pending: child?.pending.count ?? 0)
        return gap
    }

    private var promptComposer: some View {
        ChatComposerMorph(request: prompts.active) {
            ChatComposerView(
                model: model, sheets: composerSheets, focused: $composerFocused, availableHeight: viewportHeight,
                placeholder: home == nil
                    ? String(localized: "Message the agent…") : String(localized: "Ask a follow-up"),
                send: send)
        } prompt: { pending in
            let subject = prompts.subjects.first { $0.item == pending }
            ChatPromptCard(
                prompts: prompts, item: pending,
                model: subject?.chatID.flatMap(promptFeed.model(for:)) ?? model,
                hasDraft: model.composition.hasContent, availableHeight: viewportHeight, source: subject?.source)
        }
    }

    private var stopButton: some View {
        Menu {
            Button(String(localized: "Stop turn"), lucideIcon: "square") { Task { await model.perform(.chatCancel) } }
            Button(
                String(localized: "Stop with sub-agents"), lucideIcon: "square", role: .destructive,
                action: stopWithSubagents)
        } label: {
            RoundedRectangle(cornerRadius: 4).fill(MobileStyle.text).frame(width: 16, height: 16)
                .frame(width: 52, height: 52)
        }
        .buttonStyle(MobileGlassButtonStyle(shape: .circle))
        .disabled(!model.connected)
        .accessibilityLabel("Stop")
        .accessibilityIdentifier("chat.stop")
    }

    /// Stops the turn, ends every agent the chat opened and marks its CLI's own sub-agents stopped; asks first unless
    /// the machine says that ends no agents.
    private func stopWithSubagents() {
        let model = model
        Task {
            let agents = await ChatSubagents.agentsEnded(with: [model.chatID], client: model.client)
            let run = { _ = await model.perform(.chatCancel, ["subagents": .bool(true)]) }
            if agents == 0 {
                await run()
            } else {
                endingAgents = EndingAgents(
                    title: String(localized: "Stop the turn and its sub-agents?"),
                    message: ChatSubagents.stopsSubagentsWarning(agents),
                    run: run)
            }
        }
    }

    private func send(_ delivery: ChatDelivery?) {
        guard model.canSend else { return }
        if model.editingQueued != nil {
            Task {
                do { try await home?.prepare() } catch { return }
                await model.send()
            }
            return
        }
        let snapshot = model.draft
        let command = model.composition.outgoingText.trimmingCharacters(in: .whitespacesAndNewlines)
        switch command {
        case "/model":
            composerFocused = false
            composerSheets.settings = true
            model.draft = ""
        case "/clear":
            clearDraft = snapshot
            showingClear = true
        case "/stop", "/compact":
            Task {
                model.sending = true
                defer { model.sending = false }
                let action: WireRequest = command == "/stop" ? .chatCancel : .chatCompact
                if action == .chatCompact { do { try await home?.prepare() } catch { return } }
                if await model.perform(action), model.draft == snapshot { model.draft = "" }
            }
        default:
            Task {
                if let home { await home.send(model, delivery) } else { await model.send(delivery) }
            }
        }
    }
}

struct SessionErrorBanner: View {
    let message: String
    var retryTitle = String(localized: "Retry")
    let retry: () -> Void
    var body: some View {
        HStack {
            HStack(alignment: .firstTextBaseline) {
                Image(lucide: "circle-alert").centeredOnFirstLine(of: .callout)
                Text(message).font(.callout).frame(maxWidth: .infinity, alignment: .leading)
            }
            Button(retryTitle, action: retry).buttonStyle(.mobileCapsuleSmall)
        }.padding().background(.regularMaterial).accessibilityElement(children: .contain)
    }
}

/// The composer with the stop button beside it. The dock reaches its host as a new root view, which drops the
/// transaction that changed it, so the stop button animates from state of its own.
private struct ChatComposerRow<Composer: View, Stop: View>: View {
    let showsStop: Bool
    @ViewBuilder let composer: () -> Composer
    @ViewBuilder let stop: () -> Stop
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var stopShown: Bool

    init(showsStop: Bool, @ViewBuilder composer: @escaping () -> Composer, @ViewBuilder stop: @escaping () -> Stop) {
        self.showsStop = showsStop
        self.composer = composer
        self.stop = stop
        _stopShown = State(initialValue: showsStop)
    }

    var body: some View {
        GlassEffectContainer(spacing: 8) {
            HStack(alignment: .bottom, spacing: 8) {
                composer()
                if stopShown { stop().transition(.scale.combined(with: .opacity)) }
            }
        }
        // From the first appearance on, since the row can be rebuilt while a request already holds the composer.
        .onChange(of: showsStop, initial: true) { _, next in
            guard next != stopShown else { return }
            // The composer's own morph runs this long, so the width settles with the height.
            withAnimation(reduceMotion ? nil : .smooth(duration: 0.35)) { stopShown = next }
        }
    }
}

/// Reads what the menu shows in a body of its own, so a change of it does not build the whole screen again.
private struct ChatMenuContent<Items: View>: View {
    @ViewBuilder let items: () -> Items

    var body: some View { items() }
}

/// Puts the mark in the bar, before the chat's menu.
private struct ChatStateToolbar: ViewModifier {
    let model: ChatModel
    let alerts: ProcessAlertStore?

    func body(content: Content) -> some View {
        let mark = model.info.flatMap { ChatStateMark($0, silent: alerts?.silentSince[model.chatID] != nil) }
        content.toolbar {
            if let mark {
                ToolbarItem(id: "chat.state", placement: .topBarTrailing) { mark }
                    .sharedBackgroundVisibility(.hidden)
            }
        }
    }
}

/// What asks for attention in a chat, with the mark its rows wear in the lists.
struct ChatStateMark: View {
    let tone: MobileTone
    let stop: NodeStop?

    /// Nil for a chat at rest or at work. Its last row and the stop button already say that it works.
    init?(_ info: ChatInfo, silent: Bool) {
        stop = NodeStop(info)
        switch AgentStatus(rawValue: info.status) {
        case .needsYou: tone = .waiting
        case .running:
            guard silent else { return nil }
            tone = .silent
        case .error where stop == nil: tone = .failed
        default:
            guard let stop else { return nil }
            tone = stop.hasFailed ? .failed : .paused
        }
    }

    var body: some View {
        MobileStateMark(tone: tone, label: stop?.label(now: .now))
    }
}

/// "Fork of <original>" under a fork's title, and the title opens the ways back to the original.
private struct ChatForkTitle<Items: View>: ViewModifier {
    let subtitle: String?
    /// The line under the title of a chat that is no fork.
    let plain: String?
    @ViewBuilder let items: () -> Items

    func body(content: Content) -> some View {
        if let subtitle {
            content
                .navigationSubtitle(subtitle)
                .toolbarTitleMenu { items() }
        } else if let plain {
            content.navigationSubtitle(plain)
        } else {
            content
        }
    }
}
