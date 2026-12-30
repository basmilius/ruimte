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
    @Environment(\.homeFieldInTabBar) private var inTabBar
    @Environment(\.movedOn) private var movedOn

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
                        openConversation: openConversation
                    ) { bar }
                    // A new link brings a new session, whose chats the box has to hold instead of the old ones.
                    .id(ObjectIdentifier(session))
                } else {
                    HomeFirstQuestion(store: store, focused: $focused) { bar }
                }
            } else if (home.asksMachine(runtime) && !inTabBar) || home.store?.tooOld == true {
                bar.glassEffect(.regular, in: .rect(cornerRadius: 26))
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
        home.pager.shows(.own) || (store.document == nil && home.pager.shows(.first))
    }

    /// Nil before the first question, when there is no conversation.
    private var openConversation: (() -> Void)? {
        guard let answer = home.store?.kept.answer, answer.exchange != nil else { return nil }
        return movedOn.then { answer.open() }
    }

    private var bar: some View {
        HomePromptBar(runtime: runtime, now: now, home: home, openConversation: openConversation)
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
            // The bar over the content of an iPad has the mic on every page.
            if !MobileDevice.isPad, let voiceScene, runtime.showsVoice(in: voiceScene) {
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
            HomeMachineMenu(runtime: runtime, home: home) { label }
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
    /// Whether that line stands there now, which it does not yet right after another page or tab.
    @Entry var homeFieldStands = false
}

private struct HomeMachineMenu<Words: View>: View {
    let runtime: AppRuntime
    let home: HomeModel
    @ViewBuilder let label: Words
    @Environment(\.movedOn) private var movedOn

    var body: some View {
        Menu {
            Picker(
                "Machine",
                selection: Binding(
                    get: { home.machineID ?? "" },
                    set: { machineID in
                        movedOn()
                        home.pick(machineID, runtime: runtime)
                    })
            ) {
                ForEach(runtime.machines, id: \.id) { machine in
                    Text(verbatim: runtime.session(for: machine).endpoint.label ?? machine.name).tag(machine.id)
                }
            }
        } label: {
            label
        }
        .accessibilityIdentifier("home.machine")
    }
}

/// The line in the tab bar that opens the prompt box, over the tabs or between them once a scroll folded them. While
/// Home has no machine to ask, it is where a person picks one.
struct HomeTabBarField: View {
    let runtime: AppRuntime
    let home: HomeModel
    @Environment(\.movedOn) private var movedOn

    private var view: HomeAnswerView { home.store?.kept.answer.view ?? .none }

    var body: some View {
        if home.asksMachine(runtime) {
            HomeMachineMenu(runtime: runtime, home: home) {
                Label("Choose a machine", lucideIcon: "monitor", iconSize: 15)
                    .font(.subheadline).foregroundStyle(MobileStyle.muted).lineLimit(1)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
                    .padding(.horizontal, 18)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        } else {
            field
        }
    }

    private var field: some View {
        HStack(spacing: 0) {
            Button {
                movedOn()
                home.typing = true
            } label: {
                HStack(spacing: MobileSpacing.small) {
                    Group {
                        if view == .working || view == .updated {
                            HomeAnswerWords(view: view)
                        } else {
                            Text(home.store?.continues == true ? "Ask a follow-up" : "Ask or change Home")
                                .font(.subheadline).foregroundStyle(MobileStyle.muted)
                                .lineLimit(1)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    if view != .working { send }
                }
                .frame(maxHeight: .infinity)
                .padding(.leading, 18).padding(.trailing, view == .working ? 18 : 6)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("home.tabBarField")
            if view == .working, let store = home.store { HomeStopButton(store: store) }
        }
    }

    /// The send button of the composer while it is empty. A tap on it opens the composer, as one on the words does.
    private var send: some View {
        Image(lucide: "arrow-up", size: 18)
            .foregroundStyle(MobileStyle.muted)
            .frame(width: 36, height: 36)
            .background(MobileStyle.inset, in: .circle)
            .accessibilityHidden(true)
    }
}

/// Folds the composer away while its line stands in the tab bar. Disabled as well, or UIKit gives the field its focus
/// back when a person returns to the tab.
private struct HomeRestingField: ViewModifier {
    let rests: Bool

    func body(content: Content) -> some View {
        content.disabled(rests).modifier(ComposerFold(open: !rests))
    }
}

private struct HomeFirstQuestion<Bar: View>: View {
    @Bindable var store: HomeStore
    @Binding var focused: Bool
    @ViewBuilder let bar: Bar
    @FocusState private var editing: Bool
    @Environment(\.homeFieldInTabBar) private var inTabBar
    @Environment(\.movedOn) private var movedOn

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
            bar.modifier(ComposerFold(open: open))
        }
        .glassEffect(.regular, in: .rect(cornerRadius: 26))
        .disabled(store.asking)
        .modifier(HomeRestingField(rests: !open && inTabBar))
        .onChange(of: open, initial: true) { _, open in store.resting = !open }
        .onChange(of: editing) { _, editing in
            // The app sets `focused` first, so a field that gets the cursor before it was touched.
            if editing, !focused { movedOn() }
            focused = editing
        }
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
        let held: Bool
    }

    private var standing: Standing {
        let chat = store.state?.chat
        return Standing(
            chat: chat, next: store.state?.next,
            held: chat.map { !session.cardHolders(under: $0.chatID).isEmpty } == true)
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
                HomeAnswerReader(model: last.model, answer: store.kept.answer).id(last.model.chatID)
            }
        }
        .onChange(of: store.draft, initial: true) { _, _ in takeDraft() }
        .onChange(of: chats.boxed?.chatID) { _, _ in takeDraft() }
        // Away from the screen it holds only the chat in the box, and takes the last one again when it comes back.
        .onChange(of: standing) { _, _ in if visible { follow() } }
        .onChange(of: chats.turns) { _, turns in if turns { chats.turn() } }
        .onChange(of: store.unprepared) { _, unprepared in if unprepared == nil { chats.attach() } }
        // A chat read before the machine loaded it was refused, and nothing else reads it again.
        .onChange(of: store.prepared) { _, prepared in if prepared != nil { chats.attach() } }
        .onAppear {
            visible = true
            follow()
        }
        .onDisappear {
            visible = false
            chats.rest()
        }
        .mobileSheet(isPresented: $sheets.settings) {
            if let model = chats.boxed { ChatRunSettings(model: model) }
        }
        .mobileSheet(isPresented: $sheets.queue) {
            if let model = chats.boxed { ChatQueueSheet(model: model) { focused = true } }
        }
    }

    @ViewBuilder private func box(_ model: ChatModel) -> some View {
        let last = chats.last
        let asked = last?.prompts.active
        let open = focused || model.composition.hasContent
        if asked == nil {
            if let last {
                let chat = last.model
                ForEach(session.askers(under: chat.chatID), id: \.chatID) { asker in
                    ChatProposalDock(
                        store: session.proposals, chatID: asker.chatID, client: chat.client, connected: chat.connected)
                    ChatSecretDock(
                        store: session.proposals, chatID: asker.chatID, client: chat.client, connected: chat.connected)
                }
            }
            HomeAnswerLine(store: store, inTabBar: inTabBar && !open)
            trouble(model)
            if !session.lost {
                ChatComposerAccessory(
                    model: model, focused: $focused, availableHeight: availableHeight, suggests: open
                )
                .id(model.chatID)
            }
        }
        // Glass that follows a touch keeps it from the items of a menu that opens over the box.
        ChatComposerMorph(request: asked, interactive: false) {
            VStack(spacing: 0) {
                ChatComposerView(
                    model: model, sheets: sheets, focused: $focused, availableHeight: availableHeight,
                    placeholder: chats.continues
                        ? String(localized: "Ask a follow-up") : String(localized: "Ask or change Home")
                ) { send($0, in: model) }
                .id(model.chatID)
                bar.modifier(ComposerFold(open: open))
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
        .modifier(HomeRestingField(rests: !open && asked == nil && inTabBar))
        .onChange(of: !open && asked == nil, initial: true) { _, resting in store.resting = resting }
        .onChange(of: chats.continues, initial: true) { _, continues in store.continues = continues }
        // Out of the way of the page until a person asks something.
        if asked == nil {
            ChatComposerPills(model: model, sheets: sheets, focused: $focused, switchAgent: switchAgent)
                .padding(.top, MobileSpacing.small)
                .modifier(ComposerFold(open: open))
        }
    }

    /// Another CLI takes another chat, which the last one does not become.
    private var switchAgent: ((ProviderInfo, ProviderModel) -> Void)? {
        guard !chats.continues else { return nil }
        return { [store] agent, model in
            Task { await store.switchNext(to: agent.kind, model: model.slug) }
        }
    }

    private func follow() {
        let standing = standing
        chats.follow(chat: standing.chat, next: standing.next, held: standing.held)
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

    private func send(_ delivery: ChatDelivery?, in model: ChatModel) {
        guard model.canSend else { return }
        focused = false
        if runs(command: model.draft.trimmingCharacters(in: .whitespacesAndNewlines), in: model) { return }
        let continues = chats.continues
        Task { [store] in
            do {
                if continues {
                    try await store.send(delivery, in: model)
                } else {
                    try await store.ask(delivery, in: model)
                }
            } catch { store.problem = error.localizedDescription }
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
