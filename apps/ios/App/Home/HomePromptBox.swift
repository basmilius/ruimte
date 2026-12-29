import RuimtePulsar
import RuimteShared
import SwiftUI

/// The box at the bottom of Home: the composer of the chat for the next question with the latest answer over it, or a
/// plain field while there is no chat yet.
struct HomePromptBox: View {
    let runtime: AppRuntime
    let now: NowModel
    let home: HomeModel
    /// Whether the person types in the box, kept by the page so it survives the first question making way for a chat.
    @Binding var focused: Bool
    let availableHeight: CGFloat
    let openConversation: (HomeConversation) -> Void

    private struct Waiting: Hashable {
        let store: ObjectIdentifier?
        let connected: Bool
        let next: HomeChat?
    }

    var body: some View {
        VStack(spacing: MobileSpacing.small) {
            if let problem = home.store?.problem { problemLine(problem) }
            if let store = home.store, let session = home.session, !store.tooOld {
                if session.lost && !saysAway(store) {
                    HomeMachineAway(name: home.machineName) { session.tryAgain() }
                        .padding(.horizontal, 14).padding(.vertical, 2)
                        .glassEffect(.regular, in: .rect(cornerRadius: 22))
                }
                if let state = store.state, state.chat != nil || state.next != nil {
                    HomeChatComposer(
                        store: store, session: session, focused: $focused, availableHeight: availableHeight,
                        openConversation: state.chat.map(conversation)
                    ) { bar(chat: state.chat) }
                    // A new link brings a new session, whose chats the box has to hold instead of the old ones.
                    .id(ObjectIdentifier(session))
                } else {
                    HomeFirstQuestion(store: store, focused: $focused) { bar(chat: nil) }
                }
            } else if runtime.machines.count > 1 || home.store?.tooOld == true {
                bar(chat: nil)
                    .glassEffect(.regular, in: .rect(cornerRadius: 26))
            }
        }
        // A question takes the chat that waited for it, and the next one gets another.
        .task(id: waiting) { await home.store?.keepNext() }
    }

    private var waiting: Waiting {
        Waiting(
            store: home.store.map(ObjectIdentifier.init), connected: home.store?.connected == true,
            next: home.store?.state?.next)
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

    private func bar(chat: HomeChat?) -> some View {
        HomePromptBar(runtime: runtime, now: now, home: home, openConversation: chat.map(conversation))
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
    let openConversation: (() -> Void)?
    @State private var forgetting: HomeDeviceEntry?
    @Environment(\.voiceScene) private var voiceScene

    var body: some View {
        HStack(spacing: 0) {
            machine
            Spacer(minLength: MobileSpacing.small)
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

extension EnvironmentValues {
    /// Whether the tab bar holds a line for the field while the composer rests.
    @Entry var homeFieldInTabBar = false
}

/// The line in the tab bar that opens the prompt box, over the tabs or between them once a scroll folded them.
struct HomeTabBarField: View {
    let home: HomeModel

    var body: some View {
        Button {
            home.typing = true
        } label: {
            Text("Ask or change Home").font(.subheadline).foregroundStyle(MobileStyle.muted).lineLimit(1)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
                .padding(.horizontal, 18)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("home.tabBarField")
    }
}

/// Folds a part of the box away until a person asks something. It stays in place, since what it has up would go with
/// it and a composer that is gone takes no focus.
private struct HomeBarFold: ViewModifier {
    let open: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        content
            .frame(height: open ? nil : 0, alignment: .top)
            // Open, it leaves the shadow of the glass alone.
            .clipShape(Rectangle().inset(by: open ? -40 : 0))
            .opacity(open ? 1 : 0)
            .allowsHitTesting(open)
            .accessibilityHidden(!open)
            .animation(reduceMotion ? nil : .smooth(duration: 0.25), value: open)
    }
}

private struct HomeFirstQuestion<Bar: View>: View {
    @Bindable var store: HomeStore
    @Binding var focused: Bool
    @ViewBuilder let bar: Bar
    @FocusState private var editing: Bool
    @Environment(\.homeFieldInTabBar) private var inTabBar

    private var open: Bool { focused || store.asking || !store.draft.isEmpty }

    private var ready: Bool {
        store.connected && !store.asking && !store.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(alignment: .bottom, spacing: 6) {
                TextField("Ask or change Home", text: $store.draft, axis: .vertical)
                    .lineLimit(1...6)
                    .focused($editing)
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
            bar.modifier(HomeBarFold(open: open))
        }
        .glassEffect(.regular, in: .rect(cornerRadius: 26))
        .disabled(store.asking)
        .modifier(HomeBarFold(open: open || !inTabBar))
        .onChange(of: open, initial: true) { _, open in store.resting = !open }
        .onChange(of: editing) { _, editing in focused = editing }
        .onChange(of: focused) { _, focused in if editing != focused { editing = focused } }
    }
}

/// The composer of the empty chat with the latest answer above, holding both chats while it stands.
private struct HomeChatComposer<Bar: View>: View {
    let store: HomeStore
    let session: SharedMachineSession
    @Binding var focused: Bool
    let availableHeight: CGFloat
    /// Nil before the first question, when there is no conversation.
    let openConversation: (() -> Void)?
    @ViewBuilder let bar: Bar
    @State private var chats: HomeBoxChats
    @State private var visible = false
    @State private var sheets = ChatComposerSheets()
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.homeFieldInTabBar) private var inTabBar

    init(
        store: HomeStore, session: SharedMachineSession, focused: Binding<Bool>, availableHeight: CGFloat,
        openConversation: (() -> Void)?, @ViewBuilder bar: () -> Bar
    ) {
        self.store = store
        self.session = session
        _focused = focused
        self.availableHeight = availableHeight
        self.openConversation = openConversation
        self.bar = bar()
        _chats = State(initialValue: HomeBoxChats(session: session))
    }

    private struct Standing: Equatable {
        let chat: HomeChat?
        let next: HomeChat?
    }

    var body: some View {
        VStack(spacing: 0) {
            if let model = chats.boxed { box(model) }
        }
        .background {
            if let last = chats.last {
                Color.clear
                    .modifier(
                        ChatPromptFeedTracking(
                            feed: last.feed, prompts: last.prompts, model: last.model, attention: session.attention,
                            visible: visible)
                    )
                    .id(last.model.chatID)
            }
        }
        .onChange(of: store.draft, initial: true) { _, _ in takeDraft() }
        .onChange(of: chats.boxed?.chatID) { _, _ in takeDraft() }
        .onChange(of: Standing(chat: store.state?.chat, next: store.state?.next)) { _, _ in follow() }
        .onChange(of: chats.turns) { _, turns in if turns { chats.turn() } }
        .onChange(of: store.unprepared) { _, unprepared in if unprepared == nil { chats.attach() } }
        .onAppear {
            visible = true
            follow()
        }
        .onDisappear {
            visible = false
            chats.letGo()
        }
        .mobileSheet(isPresented: $sheets.settings) {
            if let model = chats.boxed { ChatRunSettings(model: model) }
        }
    }

    @ViewBuilder private func box(_ model: ChatModel) -> some View {
        let last = chats.last
        let asked = last?.prompts.active
        let open = focused || model.composition.hasContent
        if asked == nil {
            if let last {
                let chat = last.model
                ChatProposalDock(
                    store: session.proposals, chatID: chat.chatID, client: chat.client, connected: chat.connected)
                ChatSecretDock(
                    store: session.proposals, chatID: chat.chatID, client: chat.client, connected: chat.connected)
                answer(chat)
            }
            trouble(model)
            if !session.lost {
                ChatComposerAccessory(model: model, focused: $focused, availableHeight: availableHeight)
                    .id(model.chatID)
            }
        }
        // Glass that follows a touch keeps it from the items of a menu that opens over the box.
        ChatComposerMorph(request: asked, interactive: false) {
            VStack(spacing: 0) {
                ChatComposerView(
                    model: model, sheets: sheets, focused: $focused, availableHeight: availableHeight,
                    placeholder: String(localized: "Ask or change Home")
                ) { send($0, in: model) }
                .id(model.chatID)
                bar.modifier(HomeBarFold(open: open))
            }
        } prompt: { pending in
            if let last {
                let subject = last.prompts.subjects.first { $0.item == pending }
                ChatPromptCard(
                    prompts: last.prompts, item: pending,
                    model: subject?.chatID.flatMap(last.feed.model(for:)) ?? last.model,
                    hasDraft: model.composition.hasContent, availableHeight: availableHeight, source: subject?.source)
            }
        }
        .modifier(HomeBarFold(open: open || asked != nil || !inTabBar))
        .onChange(of: !open && asked == nil, initial: true) { _, resting in store.resting = resting }
        // Out of the way of the page until a person asks something.
        if asked == nil && open {
            ChatComposerPills(model: model, sheets: sheets, focused: $focused) { agent, model in
                Task { [store] in await store.switchNext(to: agent.kind, model: model.slug) }
            }
            .padding(.top, MobileSpacing.small)
            .transition(reduceMotion ? .identity : .opacity)
        }
    }

    private func follow() {
        chats.follow(chat: store.state?.chat, next: store.state?.next)
    }

    /// Puts what was typed or suggested outside a composer in the one that stands here now.
    private func takeDraft() {
        guard let model = chats.boxed, !store.draft.isEmpty else { return }
        model.draft = HomeKept.adding(store.draft, to: model.draft)
        store.draft = ""
        focused = true
    }

    @ViewBuilder private func trouble(_ model: ChatModel) -> some View {
        if store.connected, let problem = store.unprepared ?? (model.loading ? nil : model.error) {
            HStack(spacing: MobileSpacing.small) {
                Text(verbatim: problem).font(.footnote).foregroundStyle(MobileStyle.statusError)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Button("Try again") {
                    model.error = nil
                    Task {
                        await store.keepNext()
                        chats.attach()
                    }
                }
                .buttonStyle(.mobileCapsuleSmall)
            }
            .padding(.leading, 18).padding(.trailing, 10).padding(.vertical, 6)
            .glassEffect(.regular, in: .rect(cornerRadius: 22))
            .padding(.bottom, MobileSpacing.small)
            .accessibilityIdentifier("home.trouble")
        }
    }

    private func answer(_ model: ChatModel) -> some View {
        TimelineView(.periodic(from: .now, by: 60)) { timeline in
            let answer = HomeAnswer(items: model.items, working: model.working, now: timeline.date)
            if let answer, answer.id != store.kept.dismissed {
                HStack(alignment: .top, spacing: 0) {
                    Button {
                        openConversation?()
                    } label: {
                        HomeAnswerText(text: answer.text, failed: answer.failed)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.vertical, 13)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint("Opens the whole conversation")
                    if model.working {
                        stop(model)
                    } else {
                        Button {
                            store.kept.dismissed = answer.id
                        } label: {
                            Image(lucide: "x", size: 14)
                        }
                        .buttonStyle(.mobileIcon)
                        .accessibilityLabel("Dismiss")
                    }
                }
                .padding(.leading, 18).padding(.trailing, 2)
                .glassEffect(.regular, in: .rect(cornerRadius: 22))
                .padding(.bottom, MobileSpacing.small)
                .accessibilityIdentifier("home.answer")
            } else if model.working {
                HStack(spacing: MobileSpacing.small) {
                    MobileStateMark(tone: .working)
                    Text("Working").font(.footnote).foregroundStyle(MobileStyle.muted)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityElement(children: .combine)
                .overlay(alignment: .trailing) { stop(model) }
                .frame(minHeight: 44)
                .padding(.leading, 18).padding(.trailing, 2)
                .glassEffect(.regular, in: .rect(cornerRadius: 22))
                .padding(.bottom, MobileSpacing.small)
            }
        }
    }

    private func stop(_ model: ChatModel) -> some View {
        Button {
            Task { await model.perform(.chatCancel) }
        } label: {
            Image(lucide: "square", size: 14)
        }
        .buttonStyle(.mobileIcon)
        .accessibilityLabel("Stop")
    }

    private func send(_ delivery: ChatDelivery?, in model: ChatModel) {
        guard model.canSend else { return }
        focused = false
        if runs(command: model.draft.trimmingCharacters(in: .whitespacesAndNewlines), in: model) { return }
        store.kept.dismissed = nil
        Task { [store] in
            do { try await store.ask(delivery, in: model) } catch { store.problem = error.localizedDescription }
        }
    }

    /// The commands of the app itself. Every question starts a chat of its own, so the ones about a thread go on in
    /// the conversation of the last one.
    private func runs(command: String, in model: ChatModel) -> Bool {
        switch command {
        case "/model": sheets.settings = true
        case "/stop":
            let last = chats.last?.model
            Task { await last?.perform(.chatCancel) }
        case "/clear", "/compact":
            guard let last = chats.last?.model, let openConversation else { break }
            if !last.composition.hasContent { last.draft = command }
            openConversation()
        default: return false
        }
        model.draft = ""
        return true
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
