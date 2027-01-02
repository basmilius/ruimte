import Foundation
import Observation
import RuimteIntelligentUI
import RuimtePulsar
import RuimteShared
import RuimteTransport

@MainActor @Observable
final class ChatModel {
    let client: any MachineRequesting
    let chatID: String
    let uiModels: ChatUiModels
    /// The machine the chat runs on, which is what a remembered account is kept for.
    let machineID: String
    let presentation = ChatPresentation()
    /// Nil until the machine answered the attach.
    var info: ChatInfo? {
        didSet {
            refreshQueue()
            refreshTurn()
        }
    }
    /// The messages that wait, without one the thread shows already. The agent takes a steered message before the
    /// machine says it left the queue.
    private(set) var queue: [ChatInfoQueueItem] = []
    /// What the running turn started with. A turn names its model; its mode and account are those from when this chat
    /// first saw it.
    private struct Turn {
        let id: String
        let mode: String
        let account: String?
        var selection: ChatTurnItemSelection?
    }
    @ObservationIgnored private var turn: Turn?
    /// Whether the running turn waits for its agent to start. Kept apart from `items` like `hasSubagentRows`.
    private(set) var turnStarts = false
    var items: [ChatItem] = []
    private(set) var messageCount = 0
    private(set) var pending: [ChatItem] = []
    /// Whether the thread holds a subagent row, or may before the loaded messages; kept apart from `items` so the
    /// screen does not observe every streamed delta.
    private(set) var hasSubagentRows = false
    /// Moves only when a subagent row or the work under one changes, unlike `revision`, which moves on every streamed
    /// word.
    private(set) var subagentRevision = 0
    /// Moves only when a Workflow call changes, for the same reason.
    private(set) var workflowRevision = 0
    let composition: ChatComposition
    var draft: String {
        get { composition.text }
        set { composition.text = newValue }
    }
    var attachments: [ChatUpload] {
        get { composition.uploads }
        set { composition.uploads = newValue }
    }
    var mentions: [String] {
        get { composition.mentions }
        set { composition.mentions = newValue }
    }
    var skills: [String] {
        get { composition.skills }
        set { composition.skills = newValue }
    }
    var providers: [ProviderInfo] = []
    /// Nil from a machine before accounts.
    var accounts: ProviderAccountList?
    /// The machine's plan windows per account, `usage.limits`; nil until something on screen asked for them.
    var limits: UsageLimits?
    var continuing = false
    @ObservationIgnored private let activity = ChatActivityDerivation()
    /// The sub-agents the composer's chip speaks for, derived again only when a subagent row or the thread's length
    /// moves, so a reader does not observe every streamed word.
    var activitySubagents: [ChatSubagentItem] {
        activity.subagents(revision: subagentRevision, count: messageCount) { history.subagents + items }
    }
    @ObservationIgnored private let rows = ChatActivityDerivation { $0.compactMap(\.subagentItem) }
    /// Every subagent row of the thread, loaded or not, derived again only when a subagent row or the thread's length
    /// moves.
    var subagentRows: [ChatSubagentItem] {
        rows.subagents(revision: subagentRevision, count: messageCount) { history.subagents + items }
    }
    /// The row of one agent, loaded or not.
    func subagentRow(toolUseID: String) -> ChatSubagentItem? { subagentRows.last { $0.toolUseId == toolUseID } }

    @ObservationIgnored private let workflowActivity = ChatWorkflowDerivation()
    /// The workflows the composer's chip speaks for, derived again only when a Workflow call or the thread's length
    /// moves.
    var activityWorkflows: [WorkflowCall] {
        workflowActivity.workflows(revision: workflowRevision, count: messageCount) { history.workflows + items }
    }
    var suggestions: [ChatSuggestion] = []
    var suggestionKind = ""
    var searching = false
    var searchProblem: String?
    @ObservationIgnored var referenceSource = ChatReferenceSource()
    /// The skills the chat's machine ships, offered after `$` above the CLI's own.
    @ObservationIgnored var ruimteSkills: () -> [RuimteSkill] = { [] }
    /// The machine's `steerMessages`: what a plain send does while a turn runs.
    @ObservationIgnored var steersByDefault: () -> Bool = { false }
    /// The other open projects a `#` may point at, while the machine lets agents reach them.
    var reachedProjects: [JSONValue] = []
    var referables: [ChatReferable] { referenceSource.items() }
    /// A machine from before `viewReferences` drops `references`, so its `#` reaches chats only.
    var chatsOnly: Bool { !referenceSource.viewReferences() }
    /// The next prompt the agent's CLI expects; nil while it expects none.
    private(set) var suggestion: String?
    private var dismissedSuggestion: String?
    /// The suggestion as the composer offers it: over an empty field, while nothing else asks for the person.
    var offeredPrompt: String? {
        guard let suggestion, suggestion != dismissedSuggestion, connected, !loading, !working, !sending,
            pending.isEmpty, composition.isEmpty, !composition.isBusy
        else { return nil }
        return suggestion
    }
    /// The earlier prompt the composer was last given.
    var recalled: ChatRecalledPrompt?
    /// The message a send held back for its open questions, which the next send lets go.
    private var heldText: String?
    var sendProblem: String? { didSet { failedDelivery = nil } }
    /// How a person asked to send the message `sendProblem` is about; nil where they left it to the machine's setting.
    private var failedDelivery: ChatDelivery?
    var sendUncertain: Bool {
        get { composition.deliveryUncertain }
        set { composition.deliveryUncertain = newValue }
    }
    var queueBusy = false
    var queueProblem: String?
    var settingsProblem: String?
    var configuring = false
    @ObservationIgnored private var searchGeneration = 0
    var error: String?
    var connected = false
    var loading = false
    private(set) var loadingHistory = false
    /// A page that failed is not asked for again until the conversation is read again; a scroll asks on every frame.
    @ObservationIgnored private var failedHistoryCursor: String?
    private(set) var history = ChatHistory()
    @ObservationIgnored private var historyRevision = 0
    var sending = false
    var revision = 0
    // Only the events and the link: the attach below resumes from `since` and rebuilds the thread, which no re-read
    // of a resource does.
    @ObservationIgnored private lazy var live = LiveResource(
        client: client,
        events: [
            .apply(
                .chatEvent,
                raw: { [weak self] payload in
                    guard let self, self.isAttached,
                        let envelope = try? payload.decoded(as: ChatEventEnvelope.self),
                        envelope.chatId == self.chatID, self.follows(envelope.seq.map { Int($0) })
                    else { return }
                    self.apply(envelope.event)
                }),
            .apply(.accountsChanged, as: AccountsSnapshot.self) { [weak self] snapshot in
                self?.accounts = ProviderAccountList(snapshot)
            },
            .apply(
                .chatBookmarks,
                raw: { [weak self] payload in
                    guard let self, payload["chatId"]?.stringValue == self.chatID else { return }
                    self.presentation.setBookmarks(ChatBookmarks.parse(payload["bookmarks"]?.arrayValue ?? []))
                }),
            .apply(
                .chatSuggestion,
                raw: { [weak self] payload in
                    guard let self, payload["chatId"]?.stringValue == self.chatID else { return }
                    self.suggestion = payload["suggestion"]?.stringValue
                }),
            .apply(
                .chatVisuals,
                raw: { [weak self] payload in
                    guard let self, payload["chatId"]?.stringValue == self.chatID else { return }
                    self.presentation.setVisuals(ChatVisuals.parse(payload.list("visuals")))
                }),
            .apply(.usageLimitsChanged, as: UsageLimits.self) { [weak self] limits in
                guard let self, self.limits != nil else { return }
                self.limits = limits
            },
            .rejected(.chatEvent) { [weak self] payload in
                guard let self, payload["chatId"]?.stringValue == self.chatID, self.isAttached,
                    self.follows(payload["seq"]?.numberValue.map { Int($0) })
                else { return }
                self.reloadOverUnreadEvent()
            },
        ],
        connection: { [weak self] available in
            guard let self else { return }
            self.connected = available
            self.presentation.setConnected(available)
            if available {
                self.attach()
            } else {
                self.reattachedOverRejectedEvent = false
                self.generation += 1
                self.attachTask?.cancel()
                self.loading = false
                self.isAttached = false
                error = nil
            }
        })
    @ObservationIgnored private var attachTask: Task<Void, Never>?
    @ObservationIgnored private var attachment: MachineAttachment?
    @ObservationIgnored private lazy var output = ChatOutputWatch(client: client, chatID: chatID) {
        [weak self] saved in
        self?.presentation.setSaved(saved)
    }
    @ObservationIgnored private var positions: [String: Int] = [:]
    /// The place of the last event applied here in the chat's stream, offered as `since` on the next attach so the
    /// machine answers only what came after it.
    @ObservationIgnored private(set) var lastSeq: Int?
    /// Whether the machine answered the last attach on this link. Until then the thread here may miss events, and one
    /// applied over that gap would move `lastSeq` past it for good.
    @ObservationIgnored private(set) var isAttached = false
    @ObservationIgnored private var generation = 0
    /// One reattach per connection is enough, since the snapshot brings the thread up to date. A machine that keeps
    /// sending unreadable events would otherwise cause a reattach on every one.
    @ObservationIgnored private(set) var reattachedOverRejectedEvent = false

    init(client: any MachineRequesting, chatID: String, machineID: String = "local", draftRoot: URL? = nil) {
        self.client = client
        self.chatID = chatID
        uiModels = ChatUiModels(scopeID: machineID, chatID: chatID, client: client) { [presentation] in
            presentation.sent($0)
        }
        self.machineID = machineID
        composition = ChatDraftInbox.shared(machineID: machineID, chatID: chatID, root: draftRoot)
        if composition.deliveryUncertain { sendProblem = Self.uncertainSendMessage }
        presentation.ownThread = true
        presentation.machine = client
    }

    /// The turn a person stopped that Continue would pick up; kept apart from `items` like `hasSubagentRows`.
    private(set) var continuableTurn: String?
    /// The stopped turn Continue went out for, since the chat takes a moment to answer and Continue must not stand
    /// there meanwhile.
    private(set) var continuedFor: String?
    /// The turn and its end a compaction could be offered for, whatever the time; nil while none could be.
    private(set) var compactionTurn: (id: String, endedAt: Double)?
    /// The turn a person kept the full history for. In memory only: the offer comes at most once per silence, and
    /// a refusal is not a setting.
    private(set) var keptHistoryFor: String?

    private func refreshResume() {
        let continuable = info.flatMap { ChatResume.continuableTurn(info: $0, items: items) }
        if continuable != continuableTurn { continuableTurn = continuable }
        let turn = info.flatMap {
            ChatResume.offerableTurn(
                info: $0, compaction: capabilities?.compaction.rawValue, items: items, dismissed: keptHistoryFor)
        }
        if turn?.id != compactionTurn?.id || turn?.endedAt != compactionTurn?.endedAt { compactionTurn = turn }
    }

    func compactionOffer(now: Date) -> ChatCompactionOffer? {
        guard let info, let turn = compactionTurn else { return nil }
        return ChatResume.compactionOffer(info: info, turn: turn, now: now.timeIntervalSince1970 * 1000)
    }

    func keepFullHistory(_ turnID: String) {
        keptHistoryFor = turnID
        refreshResume()
    }

    /// Continue stands where the send button would while a person stopped the last turn and the box is empty.
    var offersContinue: Bool {
        guard let continuableTurn, continuableTurn != continuedFor else { return false }
        return connected && !loading && !sending && !composition.hasContent && pending.isEmpty
    }

    func continueTurn() async {
        guard offersContinue else { return }
        continuedFor = continuableTurn
        sending = true
        sendProblem = nil
        defer { sending = false }
        do {
            let answer = try await client.request(
                .chatSend,
                payload: target([
                    "text": .string(ChatResume.continuePrompt), "mentions": .array([]), "skills": .array([]),
                    "chats": .array([]), "attachments": .array([]),
                ]))
            presentation.sent(answer)
            AppUsage.count(.messageSent)
        } catch {
            continuedFor = nil
            sendProblem = error.localizedDescription
        }
    }

    private func refreshPending() {
        refreshResume()
        messageCount = items.count
        // Of the messages not loaded the machine names only the agents at work; the list looks further back for the rest.
        let next =
            history.cursor != nil
            || (history.subagents + items).contains { $0.subagentItem.map { !$0.toolUseId.isEmpty } ?? false }
        if next != hasSubagentRows { hasSubagentRows = next }
        let visibleIDs = Set(items.map(\.id))
        // `isPending` holds only what this app can answer; a request it cannot read stays a row in the thread.
        let before = history.pending.values.filter { !visibleIDs.contains($0.id) && $0.isPending }
            .sorted { $0.id < $1.id }
        let requests = before + items.filter(\.isPending)
        if requests != pending { pending = requests }
        presentation.setRequestsBefore(before)
    }

    /// The machine's entry for the chat's CLI in `provider.list`.
    private var providerEntry: ProviderInfo? {
        guard let info else { return nil }
        return providers.first { $0.kind == info.provider }
    }

    var models: [ProviderModel] { providerEntry?.models ?? [] }

    /// What the desktop says of a chat whose CLI the machine no longer offers, one that left Ruimte,
    /// or no longer has installed; nil while it runs, or before the machine listed its CLIs.
    var missingProvider: String? {
        guard let kind = info?.provider, !kind.isEmpty, !providers.isEmpty else { return nil }
        guard let entry = providerEntry else {
            return String(
                localized: "\(kind) is not available on this machine.", comment: "%@ is a CLI's id, such as grok")
        }
        return entry.installed
            ? nil : String(localized: "\(entry.name) is not installed on this machine.", comment: "%@ is a CLI")
    }

    /// Gives the thread what its machine and project know, for whichever screen shows it first.
    func furnish(session: SharedMachineSession?, workspace: MobileWorkspace?) {
        presentation.agentSources = ChatAgentSources(tasks: session?.tasks, attention: session?.attention) {
            [weak self] provider in
            self?.providers.first { $0.kind == provider }?.models ?? []
        }
        presentation.agentSources?.workspace = workspace
        presentation.computer = session?.computer
        presentation.browsers = session?.browsers
        presentation.chatModels = { [weak self] in self?.models ?? [] }
    }

    func start() {
        guard !live.isStarted else { return }
        // Not in `init`: a model that is dropped again would take the names from the one that shares its composition.
        composition.referenceName = { [weak self] id in self?.referables.first { $0.id == id }?.name }
        attachment = client.acquireAttachment(.chat, id: chatID)
        output.start()
        presentation.projectOutput?.start(gated: true)
        live.start()
    }

    func stop() {
        Task { await composition.flush() }
        generation += 1
        attachTask?.cancel()
        uiModels.imageSave.stop()
        output.stop()
        presentation.projectOutput?.stop()
        live.stop()
        loading = false
        isAttached = false
        let held = attachment
        attachment = nil
        Task { await held?.release() }
    }

    func attach() {
        generation += 1
        let current = generation
        attachTask?.cancel()
        isAttached = false
        loading = true
        attachTask = Task { [weak self] in
            guard let self else { return }
            do {
                guard let attachment else { throw CancellationError() }
                async let providerResult = loadProviders()
                async let accountResult = loadAccounts()
                let since = lastSeq
                var payload: [String: JSONValue] = ["historyLimit": .number(60)]
                if let since { payload["since"] = .number(Double(since)) }
                _ = try await attachment.snapshot(payload: target(payload)) { [weak self] result in
                    guard let self, self.generation == current else { return }
                    self.attached(result, since: since)
                    self.loading = false
                    self.error = nil
                }
                guard !Task.isCancelled, generation == current else { return }
                let result = try await providerResult
                guard !Task.isCancelled, generation == current else { return }
                providers = result.providers
                refreshResume()
                accounts = await accountResult.map(ProviderAccountList.init)
                await refreshForks()
            } catch is CancellationError {} catch {
                guard generation == current else { return }
                loading = false
                self.error = error.localizedDescription
            }
        }
    }

    private func loadProviders() async throws -> ProviderListResult {
        let result = try await client.request(.providerList, payload: .object([:])).decoded(as: ProviderListResult.self)
        AgentDirectory.shared.learn(result.providers, from: client)
        return result
    }

    /// Nil from a machine before accounts, which does not know the request.
    private func loadAccounts() async -> AccountsSnapshot? {
        try? await client.request(.accountsList).decoded(as: AccountsSnapshot.self)
    }

    /// Applies what came after `since` when the machine still held all of it, and its snapshot otherwise.
    func attached(_ result: JSONValue, since: Int?) {
        // A machine validates every frame it sends, so an answer that does not decode never comes.
        guard let snapshot = try? result.decoded(as: ChatAttachResult.self) else {
            lastSeq = nil
            return
        }
        let bookmarks = ChatBookmarks.parse(result["bookmarks"]?.arrayValue ?? [])
        let visuals = ChatVisuals.parse(result.list("visuals"))
        if since != nil, let events = snapshot.events {
            if events.contains(where: { if case .unknown = $0 { true } else { false } }), !reattachedOverRejectedEvent {
                // After this answer is done, so the attach it started does not finish the new one.
                Task { [weak self] in self?.reloadOverUnreadEvent() }
                return
            }
            presentation.batch {
                for event in events { apply(event) }
            }
            if snapshot.info != info {
                info = snapshot.info
                presentation.setInfo(info)
            }
            presentation.setBookmarks(bookmarks)
            presentation.setVisuals(visuals)
        } else {
            replace(
                info: snapshot.info, items: snapshot.items, history: snapshot.history, pending: snapshot.pending ?? [],
                subagents: snapshot.subagents ?? [], workflows: snapshot.workflows ?? [], bookmarks: bookmarks,
                visuals: visuals)
        }
        suggestion = snapshot.suggestion
        isAttached = true
        lastSeq = snapshot.seq.map { Int($0) }
    }

    /// Takes an event's place in the stream. The machine numbers every event it logs one after the other, so another
    /// number than the next means the thread here misses something, and it loads again whole.
    private func follows(_ seq: Int?) -> Bool {
        // A preview or a passing status has no number.
        guard let seq else { return true }
        if let lastSeq, seq != lastSeq + 1 {
            self.lastSeq = nil
            attach()
            return false
        }
        lastSeq = seq
        return true
    }

    /// A machine without bookmarks or visuals sends none, and then this chat has none.
    private func replace(
        info: ChatInfo, items: [ChatItem], history page: ChatHistoryPage?, pending: [ChatItem],
        subagents: [ChatSubagentItem] = [], workflows: [ChatToolItem] = [], bookmarks: [ChatBookmark],
        visuals: [ChatVisual]
    ) {
        historyRevision += 1
        loadingHistory = false
        failedHistoryCursor = nil
        history.replace(history: page, pending: pending, subagents: subagents, workflows: workflows)
        self.info = info
        self.items = items
        reindex()
        refreshPending()
        presentation.earlierPageWaits = history.cursor != nil
        presentation.replace(items, info: info)
        presentation.setBookmarks(bookmarks)
        presentation.setVisuals(visuals)
        subagentRevision += 1
        workflowRevision += 1
        revision += 1
    }

    func apply(_ event: ChatEvent) {
        switch event {
        case .reset(let reset):
            replace(info: reset.info, items: reset.items, history: nil, pending: [], bookmarks: [], visuals: [])
        case .info(let change):
            info = change.info
            presentation.setInfo(info)
            refreshResume()
        case .item(let change):
            let item = change.item
            defer { if item.userItem != nil { refreshQueue() } }
            guard history.includes(item, index: change.historyIndex) else {
                refreshPending()
                if item.subagentItem != nil { subagentRevision += 1 }
                if Self.isWorkflow(item) { workflowRevision += 1 }
                return
            }
            if let index = positions[item.id] {
                items[index] = item
            } else {
                positions[item.id] = items.count
                items.append(item)
            }
            refreshPending()
            if turnStarts || item.turnItem != nil { refreshTurn() }
            presentation.upsert(item)
            if Self.concernsSubagent(item) { subagentRevision += 1 }
            if Self.isWorkflow(item) { workflowRevision += 1 }
            revision += 1
        case .delta(let delta):
            guard let index = positions[delta.itemId] else { return }
            let item = ChatUiDelta.apply(delta, to: items[index])
            items[index] = item
            presentation.upsert(item, textOnly: true)
            if Self.concernsSubagent(item) { subagentRevision += 1 }
            revision += 1
        case .unknown:
            reloadOverUnreadEvent()
        }
    }

    /// An event this app cannot read may change anything it shows, so the thread loads again whole.
    private func reloadOverUnreadEvent() {
        guard !reattachedOverRejectedEvent else { return }
        reattachedOverRejectedEvent = true
        // With `since` the machine would answer with the very event this app could not read.
        lastSeq = nil
        attach()
    }

    /// Finds the forks after each turn among the chats the machine has loaded; a machine that cannot say leaves
    /// the turns unmarked.
    func refreshForks() async {
        guard let chats = try? await client.request(.chatList, payload: .object(["omitCommands": .bool(true)])) else {
            return
        }
        presentation.setForks(ChatForking.forks(chats: chats.list("chats"), chatID: chatID))
    }

    /// The page before, unless one is on its way or there is none; cheap enough to ask on every scroll.
    func loadOlderIfIdle() {
        guard connected, !loading, !loadingHistory, let cursor = history.cursor, cursor != failedHistoryCursor else {
            return
        }
        Task { await loadOlder() }
    }

    /// The page before, waited for; what a jump to a message that is not loaded yet reads through. False when no
    /// page came, because there is none, one is on its way already or it failed.
    func loadOlderNow() async -> Bool {
        let before = history.cursor
        await loadOlder()
        return history.cursor != before
    }

    private func loadOlder() async {
        guard connected, !loading, !loadingHistory, let cursor = history.cursor else { return }
        let current = generation
        let currentHistory = historyRevision
        loadingHistory = true
        defer { if currentHistory == historyRevision { loadingHistory = false } }
        do {
            _ = try await client.request(
                .chatHistory, payload: target(["cursor": .string(cursor), "limit": .number(60)])
            ) { [weak self] page in
                guard let self, self.generation == current, self.historyRevision == currentHistory,
                    let page = try? page.decoded(as: ChatHistoryResult.self)
                else { return }
                self.items = self.history.prepend(page, to: self.items)
                self.reindex()
                self.refreshPending()
                self.presentation.earlierPageWaits = self.history.cursor != nil
                self.presentation.prepend(page.items)
                self.subagentRevision += 1
                self.workflowRevision += 1
                self.revision += 1
            }
        } catch {
            guard generation == current, historyRevision == currentHistory else { return }
            if error.machineCode == .historyExpired {
                lastSeq = nil
                attach()
            } else {
                failedHistoryCursor = cursor
                self.error = error.localizedDescription
            }
        }
    }

    private func reindex() {
        positions = Dictionary(
            items.enumerated().map { ($0.element.id, $0.offset) }, uniquingKeysWith: { _, newest in newest })
        refreshQueue()
        refreshTurn()
    }

    private func refreshQueue() {
        let next = (info?.queue ?? []).filter { positions["user-" + $0.id] == nil }
        if next != queue { queue = next }
    }

    private func refreshTurn() {
        guard let info, let id = info.activeTurnId else {
            turn = nil
            if turnStarts { turnStarts = false }
            return
        }
        if turn?.id != id { turn = Turn(id: id, mode: info.runtimeMode, account: info.account) }
        var item: ChatTurnItem?
        if let index = positions[id], items.indices.contains(index), case .turn(let found) = items[index],
            found.id == id
        {
            item = found
        }
        let starts = Self.starts(item, info: info, items: items)
        if starts != turnStarts { turnStarts = starts }
        if turn?.selection == nil { turn?.selection = item?.selection }
    }

    /// Whether the running turn still waits for its agent. A CLI does not say it took a slash command, so work in the turn
    /// shows that too. A compaction and a turn from before the loaded messages carry no mark here. For those a process
    /// that has not reported its permissions yet counts, since every start clears them.
    private static func starts(_ turn: ChatTurnItem?, info: ChatInfo, items: [ChatItem]) -> Bool {
        let unreported = info.permissionMode == nil && info.effectiveRuntimeMode == nil
        guard let turn else { return unreported }
        if turn.resumePending == true { return true }
        guard turn.deliveryPending == true || unreported else { return false }
        return !items.reversed().contains { item in
            guard item.turnId == turn.id else { return false }
            return switch item {
            case .assistant, .thinking, .tool, .subagent: true
            default: false
            }
        }
    }

    private static func concernsSubagent(_ item: ChatItem) -> Bool {
        if case .subagent = item { return true }
        return !(item.parentToolUseID ?? "").isEmpty
    }

    private static func isWorkflow(_ item: ChatItem) -> Bool {
        item.toolItem?.name == "Workflow"
    }

    func target(_ values: [String: JSONValue] = [:]) -> JSONValue {
        .object(values.merging(["chatId": .string(chatID)], uniquingKeysWith: { _, target in target }))
    }

    @discardableResult
    func perform(_ name: WireRequest, _ values: [String: JSONValue] = [:]) async -> Bool {
        do {
            _ = try await client.request(name, payload: target(values))
            error = nil
            return true
        } catch {
            self.error = error.localizedDescription
            return false
        }
    }

    var capabilities: ProviderCapabilities? { providerEntry?.capabilities }
    var canAttach: Bool { capabilities?.attachments != false }
    var canMention: Bool { capabilities?.mentions != false }
    /// Whether a message sent while a turn runs may join it; false until the machine listed its CLIs.
    var canSteer: Bool { capabilities?.steer == true }
    var sendDelivery: ChatDelivery { canSteer && steersByDefault() ? .steer : .queue }

    /// Whether tasks of the list wait; a message sent into the running turn is none.
    var tasksWait: Bool { queue.contains { $0.steering != true } }
    /// Whether the machine keeps the queue as a list of tasks that can pause, and takes a queued message into a turn.
    private var ordersQueue: Bool { client.machineAnswers(.chatMoveQueued) && client.machineAnswers(.chatStopQueue) }

    /// Whether the running turn can take `text`. A goal runs turns of its own and a command opens one.
    private func joinsTurn(_ text: String) -> Bool {
        canSteer && info?.goal?.status != .active && !opensWithCommand(text)
    }

    /// As the machine reads it (`isSlashCommand` in ADE CORE): a first word with a second slash is a path, unless the
    /// CLI listed it or it names a skill of a subfolder, such as `/apps/web:deploy`.
    private func opensWithCommand(_ text: String) -> Bool {
        guard let first = text.split(whereSeparator: \.isWhitespace).first, first.hasPrefix("/") else { return false }
        let word = String(first.dropFirst())
        return !word.contains("/") || info?.slashCommands.contains(word) == true
            || !ChatDraftSyntax.matches(#":[A-Za-z][^/]*$"#, in: word).isEmpty
    }

    /// Where the draft goes now: `listed` makes it a task of the queue, also while that is paused. Mirrors the desktop's
    /// `sendDestination`.
    func destination(_ asked: ChatDelivery? = nil) -> (delivery: ChatDelivery, listed: Bool) {
        if working {
            let joins = (asked ?? sendDelivery) == .steer && joinsTurn(composition.outgoingText)
            return joins ? (.steer, false) : (.queue, true)
        }
        guard tasksWait else { return (canSteer ? asked ?? sendDelivery : .queue, false) }
        if asked == .queue { return (.queue, true) }
        // The list waits for the person, so what they write is their answer and no task.
        if info?.queueAsked != nil || info?.queueStops == true { return (.steer, false) }
        return ordersQueue && (asked == .steer || steersByDefault()) ? (.steer, false) : (.queue, true)
    }

    /// The messages for the running turn the agent did not get, which only the person sends again.
    var undelivered: Int { queue.count { $0.undelivered != nil } }

    /// Whether the running turn takes no message in: the person stopped it, or picked another model, mode or account
    /// since, which needs a new process first.
    private var turnIsClosed: Bool {
        guard let info, let turn else { return false }
        if info.queuePaused == true || turn.mode != info.runtimeMode || turn.account != info.account { return true }
        guard let ran = turn.selection else { return false }
        return ran.model != info.selection.model || ran.options != info.selection.options
    }

    /// Whether Send now on a queued message ends the turn in its way rather than join it. The machine joins none that
    /// still starts.
    func sendNowStops(_ message: ChatInfoQueueItem) -> Bool {
        working && !(ordersQueue && joinsTurn(message.text) && !turnIsClosed && !turnStarts)
    }

    /// The `@`, `$`, `/` or `#` word the caret is in, unless it is already a chip or `#` has nothing to offer.
    var draftQuery: ChatDraftQuery? {
        guard
            let query = ChatDraftSyntax.query(
                in: draft, selection: composition.selection, outside: composition.quotes),
            !composition.tokens.contains(where: { $0.range.location == query.range.location }),
            !composition.quotes.contains(where: { NSIntersectionRange($0.question, query.range).length > 0 })
        else { return nil }
        if query.kind == "#" && !ChatReferables.offers(referables, chatsOnly: chatsOnly) { return nil }
        return query
    }
    var working: Bool { info?.activeTurnId != nil }
    var canSend: Bool {
        connected && !loading && !sending && !queueBusy && !configuring && !sendUncertain && composition.hasContent
            && composition.imports.isEmpty && composition.validation == nil
    }

    /// The draft as the machine takes it, for a new message and for a queued one written anew alike.
    private func outgoing(_ snapshot: ChatDraftRecord, uploads: [ChatUpload]) async throws -> [String: JSONValue] {
        let picks = snapshot.chats + (snapshot.references ?? [])
        let body = snapshot.body.markdown()
        let tokens = ChatDraftSyntax.tokens(
            in: body.text, mentions: snapshot.mentions, skills: snapshot.skills, references: picks,
            outside: body.quotes)
        let placed = ChatDraftSyntax.presentReferences(in: body.text, references: picks, outside: body.quotes)
        let chatIDs = Set(snapshot.chats.map(\.id))
        let chats = placed.filter { chatIDs.contains($0) }
        // A machine without `viewReferences` drops the field, so only the chats it does know reach it.
        let references = chatsOnly ? [] : placed.filter { !chatIDs.contains($0) }
        let sent = ChatDraftSyntax.sent(body.text, tokens: tokens)
        let wire = ChatAttachmentText.wire(
            sent.text, slots: ChatAttachmentText.slots(body.text, pills: body.pills), uploads: uploads.map(\.descriptor)
        )
        let ordered = wire.order.compactMap { id in uploads.first { $0.id == id } }
        let payloads = try await Task.detached {
            try ordered.map { upload -> JSONValue in
                let data = try Data(contentsOf: upload.url, options: .mappedIfSafe)
                guard data.count == upload.size else {
                    throw DraftFailure(String(localized: "An attachment changed. Attach it again before sending."))
                }
                return .object([
                    "name": .string(upload.name), "mime": .string(upload.mime),
                    "data": .string(data.base64EncodedString()),
                ])
            }
        }.value
        var values: [String: JSONValue] = [
            "text": .string(wire.text),
            "mentions": .array(
                snapshot.mentions.filter { value in tokens.contains { $0.kind == "@" && $0.value == value } }
                    .map(JSONValue.string)),
            "skills": .array(
                snapshot.skills.filter { value in tokens.contains { $0.kind == "$" && $0.value == value } }.map(
                    JSONValue.string)),
            "chats": .array(chats.map(JSONValue.string)),
            "attachments": .array(payloads),
        ]
        if !references.isEmpty { values["references"] = .array(references.map(JSONValue.string)) }
        let names = picks.filter { chats.contains($0.id) || references.contains($0.id) }.map {
            ($0.id, JSONValue.string($0.title))
        }
        if !names.isEmpty { values["referenceNames"] = .object(Dictionary(names) { first, _ in first }) }
        if !body.quotes.isEmpty {
            values["quotes"] = try JSONValue(encoding: wire.rewrite.place(sent.place(body.quotes)))
        }
        return values
    }

    /// Sends the draft. While a turn runs, `delivery` says whether it joins that turn or waits for the next one; nil
    /// follows the machine's setting. `prepare` runs once the message is taken out and before anything goes to the
    /// machine, so its failure puts the draft back as a message that was never sent.
    func send(_ delivery: ChatDelivery? = nil, prepare: (@MainActor () async throws -> Void)? = nil) async {
        guard canSend else { return }
        if let editing = composition.editing {
            await saveQueueEdit(editing.messageID)
            return
        }
        let asked = delivery
        let (delivery, listed) = destination(asked)
        sending = true
        sendProblem = nil
        defer { sending = false }
        // Taken out before the first wait, so what a person types meanwhile is a message of its own.
        let (message, uploads) = composition.takeOut()
        do {
            do { try await prepare?() } catch { throw DraftFailure(error.localizedDescription) }
            var values = try await outgoing(message, uploads: uploads)
            values["delivery"] = .string(delivery.rawValue)
            if listed { values["listed"] = .bool(true) }
            // An interrupted or killed client cannot know whether the machine accepted this request.
            sendUncertain = true
            await composition.flush()
            let answer = try await client.request(.chatSend, payload: target(values))
            // One for the running turn waits in the queue until the agent takes it, and still goes to the agent now.
            if delivery == .steer { presentation.goToLatest() } else { presentation.sent(answer) }
            AppUsage.count(.messageSent)
            sendUncertain = false
            composition.sent()
            await composition.flush()
        } catch {
            composition.putBack()
            if Self.mayHaveArrived(error) {
                sendUncertain = true
                sendProblem = Self.uncertainSendMessage
                if connected { attach() }
            } else {
                if error is MachineClientError { sendUncertain = false }
                sendProblem = error.localizedDescription
            }
            failedDelivery = asked
            await composition.flush()
        }
    }

    /// Sends the message that did not go out the way it was asked the first time.
    func sendAgain() async { await send(failedDelivery) }

    // MARK: What the composer offers

    func acceptSuggestion() {
        guard let offeredPrompt else { return }
        draft = offeredPrompt
        composition.selection = NSRange(location: (draft as NSString).length, length: 0)
    }

    func dismissSuggestion() { dismissedSuggestion = suggestion }

    /// Whether the last send waits for a second one, since questions in it have no answer.
    var heldForQuestions: Bool { heldText == draft && !composition.openQuestions.isEmpty }

    /// Holds the first send of a message with open questions. An edit makes it another message, held anew.
    func holdForQuestions() -> Bool {
        guard editingQueued == nil, !heldForQuestions, !composition.openQuestions.isEmpty else { return false }
        heldText = draft
        return true
    }

    func showOpenQuestion() {
        guard let place = composition.openQuestions.first?.answer?.to else { return }
        composition.selection = NSRange(location: place, length: 0)
    }

    /// The other way to send while a turn runs, for a shortcut; nil where there is only one.
    var otherDelivery: ChatDelivery? {
        guard working, canSteer, editingQueued == nil else { return nil }
        return destination().delivery == .steer ? .queue : .steer
    }

    /// Makes chips of the skills and references a pasted text spells.
    func pasted(_ text: String) async {
        guard !ChatDraftSyntax.matches(#"(?:^|\s)[$#]\p{L}"#, in: text).isEmpty else { return }
        let known = referables.filter { !$0.name.isEmpty && (!chatsOnly || $0.kind == "chat") }
        let named = Set(
            ChatDraftSyntax.presentReferences(
                in: text, references: known.map { ChatDraftReference(id: $0.id, title: $0.name) }))
        // A name the draft already stands for keeps that meaning.
        let taken = Set(composition.picked.map(\.title))
        let found = known.filter { named.contains($0.id) && !taken.contains($0.name) }
        func picks(_ items: [ChatReferable]) -> [ChatDraftReference] {
            items.map { ChatDraftReference(id: $0.id, title: $0.name) }
        }
        if !found.isEmpty {
            composition.pick(
                chats: picks(found.filter { $0.kind == "chat" }), references: picks(found.filter { $0.kind != "chat" }))
        }
        guard !ChatDraftSyntax.matches(#"(?:^|\s)\$\p{L}"#, in: text).isEmpty else { return }
        let listed = try? await client.request(.skillsList, payload: target()).decoded(as: SkillsListResult.self)
        let skills = ruimteSkills().map(\.name) + (listed?.skills.map(\.name) ?? [])
        let spelled = ChatDraftSyntax.tokens(in: text, mentions: [], skills: skills).map(\.value)
        // The message may have left while the machine answered.
        let held = ChatDraftSyntax.tokens(
            in: draft, mentions: [], skills: spelled, outside: composition.quotes
        ).map(\.value)
        if !held.isEmpty { composition.pick(skills: held) }
    }

    /// Whether a request that failed this way may still have reached the machine.
    static func mayHaveArrived(_ error: Error) -> Bool {
        switch error as? MachineClientError {
        case .disconnected?, .timeout?, .invalid?: true
        default: false
        }
    }

    /// What the composer says of the last message. One kept from outside the composer brings only the mark on its draft.
    var shownSendProblem: String? { sendProblem ?? (sendUncertain && !sending ? Self.uncertainSendMessage : nil) }

    static let uncertainSendMessage =
        String(
            localized:
                "This message may already be sent. Check the chat before you send it again."
        )

    func addAttachment(data: Data, name: String, mime: String) async {
        guard let id = composition.reserve(name) else { return }
        await composition.finishImport(id, data: data, name: name, mime: mime)
    }

    func configure(_ values: [String: JSONValue]) async -> Bool {
        guard connected, !configuring, !sending else { return false }
        configuring = true
        defer { configuring = false }
        do {
            _ = try await client.request(.chatConfigure, payload: target(values))
            settingsProblem = nil
            return true
        } catch {
            settingsProblem = error.localizedDescription
            return false
        }
    }

    func queueAction(_ message: ChatInfoQueueItem, edit: Bool = false, sendNow: Bool = false) async {
        guard connected, !queueBusy, !sending, !composition.importing, editingQueued != message.id else { return }
        queueBusy = true
        queueProblem = nil
        defer { queueBusy = false }
        if edit && canEditQueued {
            await beginQueueEdit(message)
            return
        }
        var recovered: [ChatUpload] = []
        var requestedRemoval = false
        let incoming = draftRecord(of: message)
        do {
            if edit {
                recovered = try await stageAttachments(of: message)
                if let problem = MessageLimits.attachmentProblem(
                    count: attachments.count + recovered.count,
                    bytes: (attachments + recovered).reduce(0) { $0 + $1.size })
                {
                    throw DraftFailure(problem)
                }
            }
            requestedRemoval = !sendNow
            _ = try await client.request(
                sendNow ? .chatSendNow : .chatUnqueue, payload: target(["messageId": .string(message.id)]))
            if sendNow {
                presentation.goToLatest()
            } else if let info {
                self.info = info.with(queue: (info.queue ?? []).filter { $0.id != message.id })
            }
            if edit {
                try composition.takeBack(incoming, uploads: recovered)
                await composition.flush()
            }
        } catch {
            var problem = error.localizedDescription
            if edit, requestedRemoval, Self.mayHaveArrived(error) {
                do {
                    try composition.takeBack(incoming, uploads: recovered)
                    sendUncertain = true
                    sendProblem = String(
                        localized: "Could not take the message out of the queue. A copy is in your draft.")
                    queueProblem = sendProblem
                    await composition.flush()
                    if connected { attach() }
                    return
                } catch { problem = error.localizedDescription }
            }
            for upload in recovered { await composition.files.discard(upload) }
            queueProblem = problem
        }
    }

    /// Whether Edit on a queued message changes it where it stands; an older machine takes it back into the draft.
    var canEditQueued: Bool { client.machineAnswers(.chatEditQueued) }

    /// The queued message the composer holds while a person edits it.
    var editingQueued: String? { composition.editing?.messageID }

    func cancelQueueEdit() {
        guard !queueBusy else { return }
        composition.endEdit(keepingEdit: false)
        sendProblem = nil
    }

    private func beginQueueEdit(_ message: ChatInfoQueueItem) async {
        do {
            let uploads = try await stageAttachments(of: message)
            composition.beginEdit(message.id, message: draftRecord(of: message), uploads: uploads)
            sendProblem = nil
            await composition.flush()
        } catch {
            queueProblem = error.localizedDescription
        }
    }

    /// Edits go out without `sendUncertain`: writing the same text anew twice does no harm, so a lost answer keeps
    /// the edit open to save again.
    private func saveQueueEdit(_ messageID: String) async {
        sending = true
        queueBusy = true
        sendProblem = nil
        defer {
            sending = false
            queueBusy = false
        }
        do {
            var values = try await outgoing(composition.record, uploads: attachments)
            values["messageId"] = .string(messageID)
            let reply = try await client.request(.chatEditQueued, payload: target(values))
            guard let saved = reply["message"], saved != .null else {
                composition.endEdit(keepingEdit: true)
                sendProblem = String(localized: "Already sent. Your edit is back in the draft.")
                await composition.flush()
                return
            }
            if let message = try? saved.decoded(as: ChatInfoQueueItem.self), let info {
                self.info = info.with(queue: (info.queue ?? []).map { $0.id == messageID ? message : $0 })
            }
            composition.endEdit(keepingEdit: false)
            await composition.flush()
        } catch {
            sendProblem = String(localized: "Could not save the edit. \(error.localizedDescription)")
        }
    }

    private func draftRecord(of message: ChatInfoQueueItem) -> ChatDraftRecord {
        draftRecord(
            message.text, mentions: message.mentions, skills: message.skills, chats: message.chats,
            references: message.references, names: message.referenceNames, quotes: ChatQuote.read(message.quotes))
    }

    func draftRecord(of message: ChatUserItem) -> ChatDraftRecord {
        draftRecord(
            message.text, mentions: message.mentions, skills: message.skills, chats: message.chats,
            references: message.references, names: message.referenceNames, quotes: ChatQuote.read(message.quotes))
    }

    private func draftRecord(
        _ text: String, mentions: [String]?, skills: [String]?, chats: [String]?, references: [String]?,
        names: [String: String]?, quotes: [ChatQuote]
    ) -> ChatDraftRecord {
        let known = referables
        let picked = { (ids: [String]?) in
            (ids ?? []).compactMap { id in
                known.first { $0.id == id }.map {
                    ChatDraftReference(id: id, title: names?[id] ?? $0.name)
                }
            }
        }
        return ChatDraftRecord(
            text: text, mentions: mentions ?? [], skills: skills ?? [],
            chats: picked(chats), references: picked(references), quotes: quotes)
    }

    /// A queued message holds paths on the machine, so its files come back as uploads to send again.
    private func stageAttachments(of message: ChatInfoQueueItem) async throws -> [ChatUpload] {
        try await stageAttachments((message.attachments ?? []).map { ($0.id, $0.name, $0.mime) })
    }

    func stageAttachments(_ attachments: [(id: String, name: String, mime: String)]) async throws -> [ChatUpload] {
        var staged: [ChatUpload] = []
        do {
            for stored in attachments {
                let resource = try await client.readResource(
                    .chatAttachment(chatID: chatID, id: stored.id), maxBytes: MessageLimits.bytes)
                staged.append(
                    try await composition.files.stage(data: resource.data, name: stored.name, mime: stored.mime))
            }
            return staged
        } catch {
            for upload in staged { await composition.files.discard(upload) }
            throw error
        }
    }

    /// What the machine offers of its other open projects; none when it cannot tell or does not answer.
    func refreshReachedProjects() async {
        guard client.machineAnswers(.projectReferables) else { return }
        reachedProjects = (try? await client.request(.projectReferables))?.list("projects") ?? []
    }

    func search(_ kind: String, query: String) async {
        searchGeneration += 1
        let current = searchGeneration
        suggestionKind = kind
        // Models and accounts come from the catalog in hand, so they show at once, as on the desktop, and stay when the file search fails.
        suggestions = kind == "@" ? namedMentions(query) : []
        searchProblem = nil
        searching = true
        defer { if current == searchGeneration { searching = false } }
        do {
            try await Task.sleep(for: .milliseconds(180))
            var found: [ChatSuggestion] = []
            switch kind {
            case "#":
                await refreshReachedProjects()
                // Only what is still in the text: a pick a person deleted would stay out of the list for good.
                let exclude =
                    [chatID]
                    + ChatDraftSyntax.presentReferences(
                        in: composition.text, references: composition.picked, outside: composition.quotes)
                found = ChatReferables.suggestions(referables, chatsOnly: chatsOnly, query: query, exclude: exclude)
                    .map {
                        ChatSuggestion(
                            kind: "#", value: $0.id, title: $0.name, detail: "",
                            referable: $0)
                    }
            case "@":
                found = namedMentions(query)
                if canMention {
                    do {
                        let result = try await client.request(
                            .fsSearch,
                            payload: .object([
                                "cwd": .string(info?.cwd ?? ""), "query": .string(String(query.prefix(256))),
                                "limit": .number(20),
                            ])
                        ).decoded(as: FsSearchResult.self)
                        found += result.files.map {
                            ChatSuggestion(kind: "@", value: $0, title: ($0 as NSString).lastPathComponent, detail: $0)
                        }
                    } catch is CancellationError {
                        throw CancellationError()
                    } catch {
                        // A failed search leaves out only the files; the models and accounts stay.
                        if current == searchGeneration, !Task.isCancelled { searchProblem = error.localizedDescription }
                    }
                }
            case "$":
                found = ChatSuggestion.ruimteSkills(ruimteSkills(), query: query)
                do {
                    let result = try await client.request(.skillsList, payload: target())
                        .decoded(as: SkillsListResult.self)
                    let shipped = Set(found.map(\.value))
                    found += result.skills.filter {
                        !shipped.contains($0.name) && (query.isEmpty || $0.name.localizedCaseInsensitiveContains(query))
                    }
                    .map { ChatSuggestion(kind: "$", value: $0.name, title: $0.name, detail: $0.description) }
                } catch is CancellationError {
                    throw CancellationError()
                } catch {
                    // A failed list of the CLI's skills leaves out only those; Ruimte's stay.
                    if current == searchGeneration, !Task.isCancelled { searchProblem = error.localizedDescription }
                }
            default:
                var local = ["clear", "stop", "model"]
                if capabilities?.compaction != ProviderCompaction.none { local.append("compact") }
                found = Array(Set(local + (info?.slashCommands ?? [])))
                    .filter {
                        !ChatSuggestion.terminalOnly.contains($0)
                            && (query.isEmpty || $0.localizedCaseInsensitiveContains(query))
                    }
                    .sorted().map {
                        ChatSuggestion(
                            kind: "/", value: $0, title: "/" + $0,
                            detail: local.contains($0)
                                ? String(localized: "Conversation action") : String(localized: "Agent command"))
                    }
            }
            guard !Task.isCancelled, current == searchGeneration else { return }
            suggestions = found
        } catch is CancellationError {} catch {
            guard current == searchGeneration, !Task.isCancelled else { return }
            searchProblem = error.localizedDescription
        }
    }

    private func namedMentions(_ query: String) -> [ChatSuggestion] {
        ChatTagSuggestions.models(providers: providers, accounts: accounts, query: query)
            + ChatTagSuggestions.accounts(providers: providers, accounts: accounts, query: query)
    }

    /// A picked view, node or chat becomes a `#name` chip in the text; the draft keeps the name it was spelled with,
    /// since a rename would otherwise unmake the chip. A chat goes apart, as `chats`.
    func chooseSuggestion(_ suggestion: ChatSuggestion) {
        var spelled = suggestion.value
        if let item = suggestion.referable {
            spelled = ChatDraftSyntax.title(
                of: item.id, named: item.name, beside: composition.picked, in: draft, at: composition.selection,
                mentions: mentions, skills: skills, outside: composition.quotes)
            let pick = ChatDraftReference(id: item.id, title: spelled)
            // One picked before may come back under another title.
            if item.kind == "chat" {
                composition.chats = composition.chats.filter { $0.id != item.id } + [pick]
            } else {
                composition.references = composition.references.filter { $0.id != item.id } + [pick]
            }
        }
        // A model or an account is found again by its pattern, so it adds no mention.
        if suggestion.kind == "@" && suggestion.section == nil {
            mentions = Array(Set(mentions + [suggestion.value])).sorted()
        }
        if suggestion.kind == "$" {
            skills = Array(Set(skills + [suggestion.value])).sorted()
            spelled = RuimteSkillNames.spelled(suggestion.value)
        }
        let insertion = ChatDraftSyntax.insertion(
            text: draft, selection: composition.selection, kind: suggestion.kind, value: spelled,
            outside: composition.quotes)
        draft = insertion.text
        composition.selection = insertion.selection
    }
}

struct ChatSuggestion: Identifiable {
    let kind: String
    let value: String
    let title: String
    let detail: String
    var referable: ChatReferable?
    /// The heading of an `@` row below the files, `Models` or `Accounts`; nil for a file.
    var section: String? = nil
    /// The CLI whose mark a model or account row wears.
    var provider: String? = nil
    /// A skill Ruimte ships, which wears Ruimte's mark.
    var ruimte = false

    /// Ruimte's skills whose title or name holds the query, in the order the machine lists them.
    static func ruimteSkills(_ skills: [RuimteSkill], query: String) -> [ChatSuggestion] {
        skills.filter {
            query.isEmpty || $0.title.localizedCaseInsensitiveContains(query)
                || $0.name.localizedCaseInsensitiveContains(query)
        }
        .map { ChatSuggestion(kind: "$", value: $0.name, title: $0.title, detail: $0.description, ruimte: true) }
    }

    static func heading(_ kind: String) -> String {
        switch kind {
        case "@": String(localized: "Files")
        case "#": String(localized: "Views, nodes and Output")
        case "$": String(localized: "Skills")
        default: String(localized: "Commands")
        }
    }
    var id: String { kind + value }
    var isOutput: Bool { referable?.group == .output }
    /// The image a view it offers wears over `icon`.
    var artwork: ViewArtworkReference? { referable?.artwork }
    var icon: String {
        if let referable { return referable.mark }
        return kind == "@" ? "file-text" : kind == "$" ? "zap" : "square-slash"
    }
    static let terminalOnly: Set<String> = [
        "bug", "color", "config", "doctor", "exit", "heapdump", "help", "hooks", "ide", "install-github-app",
        "keybindings", "login", "logout", "migrate-installer", "privacy-settings", "quit", "release-notes",
        "reload-plugins", "reload-skills", "rename", "resume", "status", "statusline", "terminal-setup", "theme",
        "upgrade", "vim",
    ]
}

/// The models and accounts `@` offers below the files, by the shared composer's rules (`tag-suggestions.ts`): only
/// once the query opens a word of a name or an id, never on a bare `@`.
enum ChatTagSuggestions {
    static let modelLimit = 5
    static let accountLimit = 3
    private static let unusable: Set<String> = ["signed-out", "not-found", "folder-missing", "failed"]

    static func startsAWord(_ text: String, _ query: String) -> Bool {
        guard !query.isEmpty else { return false }
        let haystack = text.lowercased()
        let needle = query.lowercased()
        var from = haystack.startIndex
        while let found = haystack.range(of: needle, range: from..<haystack.endIndex) {
            if found.lowerBound == haystack.startIndex
                || !haystack[haystack.index(before: found.lowerBound)].isLetter
                    && !haystack[haystack.index(before: found.lowerBound)].isNumber
            {
                return true
            }
            from = haystack.index(after: found.lowerBound)
        }
        return false
    }

    /// Whether a CLI can run a model now: an enabled account of it may run, or it keeps no accounts at all.
    static func signedIn(_ accounts: ProviderAccountList?, kind: String) -> Bool {
        let entries = accounts?.accounts(of: kind) ?? []
        return entries.isEmpty || entries.contains { $0.enabled && !unusable.contains($0.state ?? "") }
    }

    /// Whether the CLI's version is older than `minimum`; an unreadable version blocks nothing.
    static func tooOld(_ version: String?, minimum: String?) -> Bool {
        let parts = { (text: String?) -> [Int]? in
            guard let text, let match = ChatDraftSyntax.matches(#"(\d+)\.(\d+)(?:\.(\d+))?"#, in: text).first else {
                return nil
            }
            return (1...3).map { index in
                let range = match.range(at: index)
                return range.location == NSNotFound ? 0 : Int((text as NSString).substring(with: range)) ?? 0
            }
        }
        guard let installed = parts(version), let needed = parts(minimum) else { return false }
        return installed.lexicographicallyPrecedes(needed)
    }

    static func models(providers: [ProviderInfo], accounts: ProviderAccountList?, query: String) -> [ChatSuggestion] {
        guard !query.isEmpty else { return [] }
        let found = AgentCatalog.installedChats(providers).filter { signedIn(accounts, kind: $0.kind) }.flatMap {
            provider -> [(legacy: Bool, row: ChatSuggestion)] in
            let kind = provider.kind
            return provider.models.compactMap { model in
                guard startsAWord(model.name, query) || startsAWord(model.slug, query),
                    !tooOld(provider.version, minimum: model.minCliVersion)
                else { return nil }
                return (
                    model.legacy,
                    ChatSuggestion(
                        kind: "@", value: "model:\(kind)/\(model.slug)", title: model.name, detail: model.slug,
                        section: String(localized: "Models"), provider: kind)
                )
            }
        }
        return Array((found.filter { !$0.legacy } + found.filter(\.legacy)).map(\.row).prefix(modelLimit))
    }

    /// The accounts that are ready, of a CLI with a choice of account. The machine refuses one the project turned off.
    static func accounts(providers: [ProviderInfo], accounts: ProviderAccountList?, query: String) -> [ChatSuggestion] {
        guard !query.isEmpty, let accounts else { return [] }
        let found = AgentCatalog.installedChats(providers).flatMap { provider -> [ChatSuggestion] in
            let kind = provider.kind
            guard accounts.hasChoice(kind) else { return [] }
            return accounts.accounts(of: kind).filter { $0.enabled && $0.state == "ready" }.compactMap { entry in
                let name = entry.name(provider: provider.name)
                guard startsAWord(name, query) else { return nil }
                return ChatSuggestion(
                    kind: "@", value: "account:\(kind)/\(entry.id)", title: name, detail: provider.name,
                    section: String(localized: "Accounts"), provider: kind)
            }
        }
        return Array(found.prefix(accountLimit))
    }
}

extension ChatInfo {
    /// The info with another queue, for a message this device took out before the machine says so.
    fileprivate func with(queue: [ChatInfoQueueItem]) -> ChatInfo {
        ChatInfo(
            chatId: chatId, provider: provider, account: account, cwd: cwd, workdir: workdir,
            agentSessionId: agentSessionId,
            model: model, selection: selection, runtimeMode: runtimeMode, effectiveRuntimeMode: effectiveRuntimeMode,
            permissionMode: permissionMode, status: status, running: running, activeTurnId: activeTurnId,
            slashCommands: slashCommands, skills: skills, queue: queue, queuePaused: queuePaused,
            queueHeld: queueHeld, queueStarted: queueStarted, queueStops: queueStops, queueAsked: queueAsked,
            background: background, delegating: delegating, subagents: subagents, usage: usage,
            suggestedTitle: suggestedTitle,
            hidden: hidden, forkOf: forkOf, resumeAtReset: resumeAtReset, limit: limit,
            failure: failure, resumeAt: resumeAt, requests: requests, goal: goal, thinking: thinking,
            createdAt: createdAt)
    }
}
