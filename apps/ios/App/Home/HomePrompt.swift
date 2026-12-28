import RuimtePulsar
import RuimteShared
import SwiftUI

/// The whole conversation behind Home, as a page of its own.
struct HomeConversation: Hashable {
    let machineID: String
    let chatID: String
}

struct HomeConversationPage: View {
    let runtime: AppRuntime
    let home: HomeModel
    let conversation: HomeConversation
    let open: (ProjectViewTarget) -> Void
    /// The link on which the machine had its chance to load the chat, which it puts away once it was quiet for a while.
    @State private var prepared: ObjectIdentifier?
    /// Why the machine did not load the chat, or a message did not go out.
    @State private var trouble: String?

    private var store: HomeStore? { home.machineID == conversation.machineID ? home.store : nil }
    /// The machine makes another chat where the view of this one went.
    private var chatID: String { store?.state?.chat?.chatID ?? conversation.chatID }

    var body: some View {
        if let session = runtime.session(machineID: conversation.machineID) {
            ChatScreen(
                client: session.rpc, chatID: chatID, title: String(localized: "Home"),
                isPrepared: prepared == ObjectIdentifier(session), blocksReady: store?.ready == true, session: session,
                home: links
            )
            // A new link brings a new session, whose chat this page has to hold instead of the old one.
            .id(HomeScreenID(session: ObjectIdentifier(session), chatID: chatID))
            .task(id: HomeLinkID(session: ObjectIdentifier(session), connected: store?.connected)) {
                if store?.connected == true {
                    prepared = nil
                    // The chat may still be read, and the page says why nothing can be sent.
                    try? await prepare()
                    guard !Task.isCancelled else { return }
                } else {
                    trouble = nil
                }
                prepared = ObjectIdentifier(session)
            }
        } else {
            ContentUnavailableView(String(localized: "This machine is gone"), lucideIcon: "server-off")
        }
    }

    private var links: ChatHome {
        ChatHome(
            projectID: { store?.state?.chat?.projectID },
            openNode: { projectID, viewID, nodeID in
                open(
                    ProjectViewTarget(
                        machineID: conversation.machineID, projectID: projectID, viewID: viewID, itemID: nodeID))
            },
            prepare: prepare, send: send, trouble: { trouble })
    }

    private func prepare() async throws {
        do {
            try await standing().wake()
            trouble = nil
        } catch {
            if !Task.isCancelled { trouble = HomeStore.message(for: error) }
            throw error
        }
    }

    private func send(_ model: ChatModel, _ delivery: ChatDelivery?) async {
        do {
            try await standing().send(delivery, in: model)
            trouble = nil
        } catch { trouble = error.localizedDescription }
    }

    private func standing() throws -> HomeStore {
        guard let store else { throw DraftFailure(String(localized: "Your Home is on another machine now.")) }
        return store
    }
}

/// What the page behind Home draws anew for: another chat, or another link to it.
private struct HomeScreenID: Hashable {
    let session: ObjectIdentifier
    let chatID: String
}

private struct HomeLinkID: Hashable {
    let session: ObjectIdentifier
    let connected: Bool?
}

/// The end of the last turn, short, for above the prompt box.
struct HomeAnswer: Equatable {
    /// How long an answer is news once its turn ended.
    static let freshSeconds: Double = 600

    let id: String
    let text: String
    /// The turn ended on this error instead of an answer.
    let failed: Bool

    /// Nil once it is old, and for a turn that said nothing yet.
    init?(items: [ChatItem], working: Bool, now: Date) {
        for item in items.reversed() {
            let said: (id: String, text: String, turnID: String?, at: Double, failed: Bool)
            switch item {
            case .user: return nil
            case .assistant(let answer) where answer.parentToolUseId.present == nil:
                said = (answer.id, answer.text, answer.turnId, answer.createdAt, false)
            case .note(let note) where note.level == .error:
                said = (note.id, note.text, note.turnId, note.createdAt, true)
            default: continue
            }
            guard !said.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { continue }
            // An answer starts long before its turn ends when the agent works on after its first words.
            let endedAt = Self.end(of: said.turnID, in: items) ?? said.at
            guard working || now.timeIntervalSince1970 - endedAt / 1000 < Self.freshSeconds else { return nil }
            id = said.id
            text = said.text
            failed = said.failed
            return
        }
        return nil
    }

    private static func end(of turnID: String?, in items: [ChatItem]) -> Double? {
        for case .turn(let turn) in items.reversed() where turn.id == turnID { return turn.endedAt }
        return nil
    }
}

/// The box at the bottom of Home: the composer of the one chat behind it, or the first question while there is none.
struct HomePromptBox: View {
    let runtime: AppRuntime
    let now: NowModel
    let home: HomeModel
    let availableHeight: CGFloat
    let openConversation: (HomeConversation) -> Void

    var body: some View {
        VStack(spacing: MobileSpacing.small) {
            if let problem = home.store?.problem { problemLine(problem) }
            if let store = home.store, let session = home.session, !store.tooOld {
                if session.lost && !saysAway(store) {
                    HomeMachineAway(name: home.machineName) { session.tryAgain() }
                        .padding(.horizontal, 14).padding(.vertical, 2)
                        .glassEffect(.regular, in: .rect(cornerRadius: 22))
                }
                if let chat = store.state?.chat {
                    HomeChatComposer(
                        chat: chat, store: store, session: session, availableHeight: availableHeight,
                        openConversation: conversation(chat)
                    ) { bar(chat: chat, model: $0) }
                    // A new link brings a new session, whose chats the composer has to hold instead of the old ones.
                    .id(HomeComposerID(session: ObjectIdentifier(session), chat: chat))
                } else {
                    HomeFirstQuestion(store: store) { bar(chat: nil, model: nil) }
                }
            } else if runtime.machines.count > 1 || home.store?.tooOld == true {
                bar(chat: nil, model: nil)
                    .glassEffect(.regular, in: .rect(cornerRadius: 26))
            }
        }
    }

    /// Whether a column in view already names the machine that is away: the first always does, and the one after it
    /// while there is no page to show.
    private func saysAway(_ store: HomeStore) -> Bool {
        home.pager.lit.contains(0) || (store.document == nil && home.pager.lit.contains(1))
    }

    private func conversation(_ chat: HomeChat) -> () -> Void {
        { [home, openConversation] in
            guard let machineID = home.machineID else { return }
            openConversation(HomeConversation(machineID: machineID, chatID: chat.chatID))
        }
    }

    private func bar(chat: HomeChat?, model: ChatModel?) -> some View {
        HomePromptBar(
            runtime: runtime, now: now, home: home, model: model, openConversation: chat.map(conversation))
    }

    private func problemLine(_ problem: String) -> some View {
        HStack(spacing: MobileSpacing.small) {
            Text(verbatim: problem).font(.footnote).foregroundStyle(MobileStyle.statusError)
                .frame(maxWidth: .infinity, alignment: .leading)
            Button {
                home.store?.problem = nil
            } label: {
                Image(lucide: "x", size: 14)
            }
            .buttonStyle(.mobileIcon)
            .accessibilityLabel("Dismiss")
        }
        .padding(.leading, 14).padding(.trailing, MobileSpacing.xSmall)
        .glassEffect(.regular, in: .rect(cornerRadius: 22))
    }
}

private struct HomeComposerID: Hashable {
    let session: ObjectIdentifier
    let chat: HomeChat
}

/// The row in the box: which machine this Home stands on, what else there is to do with it, and the mic.
private struct HomePromptBar: View {
    let runtime: AppRuntime
    let now: NowModel
    let home: HomeModel
    let model: ChatModel?
    let openConversation: (() -> Void)?
    @State private var forgetting: HomeDeviceEntry?
    @Environment(\.voiceScene) private var voiceScene

    var body: some View {
        HStack(spacing: 0) {
            machine
            Spacer(minLength: MobileSpacing.small)
            if model?.working == true {
                Button {
                    Task { await model?.perform(.chatCancel) }
                } label: {
                    icon("square")
                }
                .accessibilityLabel("Stop")
            }
            if openConversation != nil || !devices.isEmpty { more }
            if let voiceScene, runtime.showsVoice(in: voiceScene) {
                VoiceMicButton(voice: runtime.voice, scene: voiceScene, target: runtime.voiceStartingPoint(now: now))
                    .foregroundStyle(MobileStyle.muted)
                    .frame(width: 44, height: 44)
            }
        }
        .buttonStyle(.plain)
        .padding(.leading, 20).padding(.trailing, 6)
        .alert(
            "Remove \(forgetting?.name ?? "")?", isPresented: $forgetting.isPresent(), presenting: forgetting
        ) { device in
            Button("Cancel", role: .cancel) {}
            Button("Remove", role: .destructive) { Task { await home.store?.forget(device) } }
        } message: { _ in
            Text("This deletes its page. If you open Home there again, it starts empty.")
        }
    }

    private func icon(_ name: String) -> some View {
        Image(lucide: name, size: 18).foregroundStyle(MobileStyle.muted)
            .frame(width: 44, height: 44)
            .contentShape(Rectangle())
    }

    private var devices: [HomeDeviceEntry] { home.store?.state?.otherDevices ?? [] }

    @ViewBuilder private var machine: some View {
        let name = home.machineID == nil ? String(localized: "Choose a machine") : home.machineName
        let label = Label(name, lucideIcon: "monitor", iconSize: 15)
            .font(.footnote).foregroundStyle(MobileStyle.muted).lineLimit(1)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        if runtime.machines.count > 1 {
            Menu {
                Picker(
                    "Machine",
                    selection: Binding(
                        get: { home.machineID ?? "" }, set: { home.pick($0, runtime: runtime) })
                ) {
                    ForEach(runtime.machines, id: \.id) { machine in
                        Text(verbatim: runtime.session(for: machine).endpoint.label ?? machine.name).tag(machine.id)
                    }
                }
            } label: {
                label
            }
            .accessibilityIdentifier("home.machine")
        } else {
            label
        }
    }

    private var more: some View {
        Menu {
            if let openConversation {
                Button(
                    String(localized: "Whole conversation"), lucideIcon: "messages-square", action: openConversation)
            }
            let written = devices.filter(\.written)
            if !written.isEmpty {
                Menu(String(localized: "Use the Home of")) {
                    ForEach(written) { device in
                        Button(device.name) { Task { await home.store?.requestTake(from: device) } }
                    }
                }
                .disabled(offline)
            }
            if !devices.isEmpty {
                Menu(String(localized: "Remove a device")) {
                    ForEach(devices) { device in
                        Button(device.name, role: .destructive) { forgetting = device }
                    }
                }
                .disabled(offline)
            }
        } label: {
            icon("ellipsis")
        }
        .accessibilityLabel("Home actions")
        .accessibilityIdentifier("home.more")
    }

    private var offline: Bool { home.store?.connected != true }
}

private struct HomeFirstQuestion<Bar: View>: View {
    @Bindable var store: HomeStore
    @ViewBuilder let bar: Bar
    @FocusState private var focused: Bool

    private var ready: Bool {
        store.connected && !store.asking && !store.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(alignment: .bottom, spacing: 6) {
                TextField("Ask or change Home", text: $store.draft, axis: .vertical)
                    .lineLimit(1...6)
                    .focused($focused)
                    .padding(.vertical, 15)
                    .accessibilityIdentifier("home.prompt")
                Button {
                    focused = false
                    Task { await store.ask() }
                } label: {
                    Group {
                        if store.asking { ProgressView() } else { Image(lucide: "arrow-up", size: 19) }
                    }
                    .foregroundStyle(ready ? MobileStyle.onAccent : MobileStyle.muted)
                    .frame(width: 40, height: 40)
                    .background(ready ? MobileStyle.accent : MobileStyle.inset, in: .circle)
                }
                .buttonStyle(.plain)
                .keyboardShortcut(.return, modifiers: .command)
                .disabled(!ready)
                .padding(.vertical, 6)
                .accessibilityLabel("Send message")
            }
            .padding(.leading, 20).padding(.trailing, 6)
            bar
        }
        .glassEffect(.regular, in: .rect(cornerRadius: 26))
        .disabled(store.asking)
    }
}

/// The composer of the chat behind Home, holding that chat while it stands, with its latest answer above.
private struct HomeChatComposer<Bar: View>: View {
    let store: HomeStore
    let session: SharedMachineSession
    let availableHeight: CGFloat
    let openConversation: () -> Void
    @ViewBuilder let bar: (ChatModel) -> Bar
    @State private var model: ChatModel
    @State private var holding = false
    @State private var visible = false
    @State private var prompts: ChatPromptState
    @State private var feed: ChatPromptFeed
    @State private var sheets = ChatComposerSheets()
    @State private var focused = false
    @State private var waking = false
    /// Why the machine did not load the chat.
    @State private var failure: String?

    init(
        chat: HomeChat, store: HomeStore, session: SharedMachineSession, availableHeight: CGFloat,
        openConversation: @escaping () -> Void, @ViewBuilder bar: @escaping (ChatModel) -> Bar
    ) {
        self.store = store
        self.session = session
        self.availableHeight = availableHeight
        self.openConversation = openConversation
        self.bar = bar
        let machineID = session.machine.id
        _model = State(
            initialValue: ChatModel(client: session.rpc, chatID: chat.chatID, machineID: machineID))
        _prompts = State(
            initialValue: ChatPromptState(machineID: machineID, chatID: chat.chatID, drafts: .shared))
        _feed = State(initialValue: ChatPromptFeed(session: session))
    }

    var body: some View {
        VStack(spacing: 0) {
            if prompts.active == nil {
                ChatProposalDock(
                    store: session.proposals, chatID: model.chatID, client: model.client, connected: model.connected)
                ChatSecretDock(
                    store: session.proposals, chatID: model.chatID, client: model.client, connected: model.connected)
                answer
                trouble
                // Before the chat is held it would call the box offline.
                if holding && !session.lost {
                    ChatComposerAccessory(model: model, focused: $focused, availableHeight: availableHeight)
                }
            }
            // Glass that follows a touch keeps it from the items of a menu that opens over the box.
            ChatComposerMorph(request: prompts.active, interactive: false) {
                VStack(spacing: 0) {
                    ChatComposerView(
                        model: model, sheets: sheets, focused: $focused, availableHeight: availableHeight,
                        placeholder: String(localized: "Ask or change Home"), send: send)
                    bar(model)
                }
            } prompt: { pending in
                let subject = prompts.subjects.first { $0.item == pending }
                ChatPromptCard(
                    prompts: prompts, item: pending, model: subject?.chatID.flatMap(feed.model(for:)) ?? model,
                    hasDraft: model.composition.hasContent, availableHeight: availableHeight, source: subject?.source)
            }
        }
        .modifier(
            ChatPromptFeedTracking(
                feed: feed, prompts: prompts, model: model, attention: session.attention, visible: visible)
        )
        .onChange(of: store.draft, initial: true) { _, text in
            guard !text.isEmpty else { return }
            // The session may hold this chat already, and its draft is the one that shows.
            retain()
            model.draft = HomeKept.adding(text, to: model.draft)
            store.draft = ""
            focused = true
        }
        .onAppear(perform: retain)
        .task(id: store.connected) { await hold() }
        .onDisappear(perform: letGo)
    }

    @ViewBuilder private var trouble: some View {
        if store.connected, !waking, let problem = failure ?? (model.loading ? nil : model.error) {
            HStack(spacing: MobileSpacing.small) {
                Text(verbatim: problem).font(.footnote).foregroundStyle(MobileStyle.statusError)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Button("Try again") {
                    model.error = nil
                    Task { await hold() }
                }
                .buttonStyle(.mobileCapsuleSmall)
            }
            .padding(.leading, 18).padding(.trailing, 10).padding(.vertical, 6)
            .glassEffect(.regular, in: .rect(cornerRadius: 22))
            .padding(.bottom, MobileSpacing.small)
            .accessibilityIdentifier("home.trouble")
        }
    }

    @ViewBuilder private var answer: some View {
        TimelineView(.periodic(from: .now, by: 60)) { timeline in
            let answer = HomeAnswer(items: model.items, working: model.working, now: timeline.date)
            if let answer, answer.id != store.kept.dismissed {
                HStack(alignment: .top, spacing: 0) {
                    Button(action: openConversation) {
                        HomeAnswerText(text: answer.text, failed: answer.failed)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.vertical, 13)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint("Opens the whole conversation")
                    if !model.working {
                        Button {
                            store.kept.dismissed = answer.id
                        } label: {
                            Image(lucide: "x", size: 14)
                        }
                        .buttonStyle(.mobileIcon)
                        .accessibilityLabel("Dismiss")
                    }
                }
                .padding(.leading, 18).padding(.trailing, model.working ? 18 : 2)
                .glassEffect(.regular, in: .rect(cornerRadius: 22))
                .padding(.bottom, MobileSpacing.small)
                .accessibilityIdentifier("home.answer")
            } else if model.working {
                HStack(spacing: MobileSpacing.small) {
                    MobileStateMark(tone: .working)
                    Text("Working").font(.footnote).foregroundStyle(MobileStyle.muted)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 18).padding(.bottom, MobileSpacing.small)
                .accessibilityElement(children: .combine)
            }
        }
    }

    private func send(_ delivery: ChatDelivery?) {
        guard model.canSend else { return }
        // A command asks or shows something the conversation has the room for, and its draft goes along.
        if model.draft.trimmingCharacters(in: .whitespacesAndNewlines).hasPrefix("/") {
            focused = false
            openConversation()
            return
        }
        focused = false
        store.kept.dismissed = nil
        Task { [store, model] in
            do { try await store.send(delivery, in: model) } catch { store.problem = error.localizedDescription }
        }
    }

    /// Takes the chat the session holds, so the draft here is the one every other screen of it has.
    private func retain() {
        visible = true
        guard !holding else { return }
        holding = true
        let chat = session.retainChat(model)
        model = chat
        chat.steersByDefault = { [weak session] in session?.icons.steerMessages ?? false }
        chat.ruimteSkills = { [weak session] in session?.skills.skills ?? [] }
    }

    /// Has the machine load the chat, then reads what it refused to say before.
    private func hold() async {
        retain()
        guard store.connected else {
            waking = false
            return
        }
        waking = true
        do {
            let chat = try await store.wake()
            // Before the cancel, since another chat brings a composer of its own.
            if let chat, chat.chatID != model.chatID { store.handOver(model) }
            guard !Task.isCancelled else { return }
            failure = nil
        } catch {
            guard !Task.isCancelled else { return }
            failure = HomeStore.message(for: error)
        }
        waking = false
        if failure == nil, !model.isAttached { model.attach() }
        feed.follow(
            feed.wanted(under: model, attention: session.attention), client: model.client, machineID: model.machineID)
    }

    private func letGo() {
        visible = false
        feed.stop()
        guard holding else { return }
        holding = false
        session.releaseChat(model)
    }
}

/// The start of an answer as running text, since a few lines have no room for a table or a list.
private struct HomeAnswerText: View {
    let text: String
    let failed: Bool

    var body: some View {
        Text(styled).font(.subheadline).foregroundStyle(failed ? MobileStyle.statusError : MobileStyle.text)
            .lineLimit(4)
            .multilineTextAlignment(.leading)
    }

    private var styled: AttributedString {
        let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        return (try? AttributedString(markdown: text, options: options)) ?? AttributedString(text)
    }
}
