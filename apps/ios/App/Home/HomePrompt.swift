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
    let conversation: HomeConversation

    var body: some View {
        if let session = runtime.session(machineID: conversation.machineID) {
            ChatScreen(
                client: session.rpc, chatID: conversation.chatID, title: String(localized: "Home"), session: session)
        } else {
            ContentUnavailableView(String(localized: "This machine is gone"), lucideIcon: "server-off")
        }
    }
}

/// The end of the last turn, short, for above the prompt box.
struct HomeAnswer: Equatable {
    /// How long an answer is news once its turn ended.
    static let freshSeconds: Double = 600

    let id: String
    let text: String

    /// Nil once it is old, and for a turn that said nothing yet.
    init?(items: [ChatItem], working: Bool, now: Date) {
        for item in items.reversed() {
            if case .user = item { return nil }
            guard case .assistant(let answer) = item, answer.parentToolUseId.present == nil,
                !answer.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            else { continue }
            guard working || now.timeIntervalSince1970 - answer.createdAt / 1000 < Self.freshSeconds else { return nil }
            id = answer.id
            text = answer.text
            return
        }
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
            if let problem = home.store?.problem, home.store?.connected == true { problemLine(problem) }
            if let store = home.store, let session = home.session, !store.tooOld {
                if session.lost {
                    HomeMachineAway(name: home.machineName) { session.tryAgain() }
                        .padding(.horizontal, 14).padding(.vertical, 2)
                        .glassEffect(.regular, in: .rect(cornerRadius: 22))
                }
                if let chat = store.state?.chat {
                    HomeChatComposer(
                        chat: chat, store: store, session: session, availableHeight: availableHeight,
                        openConversation: conversation(chat)
                    ) { bar(chat: chat, model: $0) }
                    .id(chat)
                } else {
                    HomeFirstQuestion(store: store, machineID: session.machine.id) { bar(chat: nil, model: nil) }
                }
            } else if runtime.machines.count > 1 {
                bar(chat: nil, model: nil)
                    .glassEffect(.regular, in: .rect(cornerRadius: 26))
            }
        }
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
            Text("Its Home is removed too.")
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
            }
            if !devices.isEmpty {
                Menu(String(localized: "Remove a device")) {
                    ForEach(devices) { device in
                        Button(device.name, role: .destructive) { forgetting = device }
                    }
                }
            }
        } label: {
            icon("ellipsis")
        }
        .accessibilityLabel("Home actions")
        .accessibilityIdentifier("home.more")
        .disabled(home.store?.connected != true)
    }
}

private struct HomeFirstQuestion<Bar: View>: View {
    @Bindable var store: HomeStore
    let machineID: String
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
                    Task { await store.ask(machineID: machineID) }
                } label: {
                    Group {
                        if store.asking { ProgressView() } else { Image(lucide: "arrow-up", size: 19) }
                    }
                    .foregroundStyle(ready ? MobileStyle.onAccent : MobileStyle.muted)
                    .frame(width: 40, height: 40)
                    .background(ready ? MobileStyle.accent : MobileStyle.inset, in: .circle)
                }
                .buttonStyle(.plain)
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
    @State private var dismissed: String?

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
            model.draft = text
            store.draft = ""
            focused = true
        }
        .task(id: store.connected) { await hold() }
        .onDisappear(perform: letGo)
    }

    @ViewBuilder private var answer: some View {
        TimelineView(.periodic(from: .now, by: 60)) { timeline in
            let answer = HomeAnswer(items: model.items, working: model.working, now: timeline.date)
            if let answer, answer.id != dismissed {
                HStack(alignment: .top, spacing: 0) {
                    Button(action: openConversation) {
                        HomeAnswerText(text: answer.text)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.vertical, 13)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint("Opens the whole conversation")
                    if !model.working {
                        Button {
                            dismissed = answer.id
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
        dismissed = nil
        Task {
            // The machine may have put the quiet chat away since this box came up.
            await store.wake()
            await model.send(delivery)
        }
    }

    /// Attaches only once the machine has the chat loaded. Without a link it shows the draft in the meantime.
    private func hold() async {
        if store.connected { await store.wake() }
        guard !Task.isCancelled else { return }
        visible = true
        if !holding {
            holding = true
            model = session.retainChat(model)
        } else if model.error != nil {
            model.attach()
        }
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

    var body: some View {
        Text(styled).font(.subheadline).foregroundStyle(MobileStyle.text).lineLimit(4)
            .multilineTextAlignment(.leading)
    }

    private var styled: AttributedString {
        let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        return (try? AttributedString(markdown: text, options: options)) ?? AttributedString(text)
    }
}
