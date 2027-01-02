import Foundation
import Observation
import RuimtePulsar
import RuimteTransport

/// The open projects of every machine, read with `project.sidebar` the way the desktop's sidebar watch reads them, so
/// Now and Search know where each session stands. What a session is doing comes from each machine's attention store.
@MainActor @Observable
final class NowModel {
    private(set) var feeds: [String: NowFeed] = [:]
    let answers = NowAnswers()
    /// What each card shows, by machine and then by view or node. Only what comes in later is held against it, so a
    /// change of its own redraws nothing.
    @ObservationIgnored private var held: [String: [String: String]] = [:]
    @ObservationIgnored private var contextID = ""
    // Several views read the board, the entries and the activity on every event, and each read built them again.
    @ObservationIgnored private lazy var inputsMemo = ObservedMemo { [unowned self] in buildInputs() }
    @ObservationIgnored private lazy var boardMemo = ObservedMemo { [unowned self] in
        NowBoard.build(inputsMemo.value)
    }
    @ObservationIgnored private lazy var entriesMemo = ObservedMemo { [unowned self] in
        NowBoard.entries(inputsMemo.value)
    }
    @ObservationIgnored private lazy var attentionKeysMemo = ObservedMemo { [unowned self] in
        NowBoard.attentionKeys(inputsMemo.value, entries: entriesMemo.value)
    }
    @ObservationIgnored private lazy var activityMemo = ObservedMemo { [unowned self] in buildActivity() }

    func reconcile(runtime: AppRuntime) {
        runtime.reconcile(&feeds, context: &contextID)
    }

    func stop() {
        for feed in feeds.values { feed.stop() }
        feeds.removeAll()
    }

    /// Reads every machine again, and tries the ones that are away.
    func refresh() async {
        await withTaskGroup(of: Void.self) { group in
            for feed in feeds.values { group.addTask { await feed.retry() } }
        }
    }

    func reconnect(_ machineID: String) async { await feeds[machineID]?.retry() }

    /// Whether no machine answered yet and at least one failed to, so Home names them instead of waiting on.
    var unanswered: Bool {
        !loaded && feeds.values.contains { $0.session.lost || $0.problem != nil }
    }

    /// Why a connected machine gave no answer.
    func problem(on machineID: String) -> String? {
        guard let feed = feeds[machineID], feed.session.connected else { return nil }
        return feed.problem
    }

    /// Reads again only the machines that cannot say when a project changed, which is what a clock is for.
    func refreshUnwatched() async {
        await withTaskGroup(of: Void.self) { group in
            for feed in feeds.values where !feed.watching { group.addTask { await feed.refresh() } }
        }
    }

    var inputs: [NowMachineInput] { inputsMemo.value }

    private func buildInputs() -> [NowMachineInput] {
        feeds.values.map { feed in
            let attention = feed.session.attention
            let machineID = feed.session.machine.id
            let requests = Dictionary(
                uniqueKeysWithValues: attention.waits.map { chatID, wait in
                    (chatID, unanswered(wait.requests, of: chatID, on: machineID))
                })
            let cards = feed.session.proposals.waiting
            let delegated = feed.session.tasks.delegated(attention)
            return NowMachineInput(
                machineID: machineID, machineName: feed.session.machine.name, projects: feed.projects,
                attention: NowAttention(
                    statuses: attention.statuses, unseen: attention.unseen.subtracting(delegated.held),
                    requests: requests,
                    cards: Dictionary(grouping: cards.filter { $0.chatID != nil }) { $0.chatID ?? "" },
                    providers: attention.waits.mapValues(\.provider),
                    delegating: attention.delegating.union(delegated.working),
                    waitingChildren: feed.session.tasks.waitingChildren {
                        attention.statuses[$0] == .needsYou || attention.waits[$0] != nil
                    },
                    activity: attention.activity, agents: attention.agents, finishedAt: attention.finishedAt,
                    readAt: attention.readAt,
                    stops: attention.stops.merging(delegated.stops) { own, _ in own },
                    silentSince: feed.session.alerts.silentSince),
                snoozes: feed.session.snoozes.standing, denyReason: feed.denyReason,
                launches: feed.session.proposals.launchCards, held: held[machineID] ?? [:])
        }
    }

    /// Every request a card could show, keyed as `NowAnswers` keys them.
    var liveRequests: Set<String> {
        Set(
            feeds.values.flatMap { feed in
                feed.session.attention.waits.flatMap { chatID, wait in
                    wait.requests.map {
                        NowAnswers.key(machineID: feed.session.machine.id, chatID: chatID, requestID: $0.requestId)
                    }
                }
            })
    }

    /// What the card of an entry shows.
    func ask(of entry: ProjectViewEntry) -> WaitingAsk? {
        entry.shownAsk(held: held[entry.target.machineID]?[entry.target.itemID])
    }

    /// The request a card answers; nil while a card of Ruimte's own stands in its place.
    func request(of entry: ProjectViewEntry) -> NowRequest? {
        if entry.isChat, case .request(let request) = ask(of: entry) { return request }
        return nil
    }

    /// Keeps what a card shows in place until it is settled, whatever comes in while a person reads or types.
    func hold(_ entry: ProjectViewEntry) {
        held[entry.target.machineID, default: [:]][entry.target.itemID] = ask(of: entry)?.id
    }

    func approve(_ entry: ProjectViewEntry, _ request: NowRequest, decision: ApprovalDecision, message: String? = nil)
        async
    {
        guard let session = feeds[entry.target.machineID]?.session else { return }
        await answers.send(
            .chatApprove,
            payload: request.approvePayload(chatID: entry.requestChatID, decision: decision, message: message),
            key: NowAnswers.key(entry, request), client: session.rpc)
    }

    func answer(_ entry: ProjectViewEntry, _ request: NowRequest, with answers: [String: String]) async {
        guard let session = feeds[entry.target.machineID]?.session else { return }
        await self.answers.send(
            .chatAnswer, payload: request.answerPayload(chatID: entry.requestChatID, answers: answers),
            key: NowAnswers.key(entry, request), client: session.rpc)
    }

    /// A routine run that waits on a person as an entry a card answers, from what its machine's attention store holds
    /// of the run's chat. The chat is on no canvas, so the entry names the routine's project and the chat alone.
    func entry(for wait: ScheduledWait) -> ProjectViewEntry? {
        guard let chatID = wait.run.chatId else { return nil }
        let machineID = wait.item.machineID
        let chat = feeds[machineID]?.session.attention.waits[chatID]
        var entry = ProjectViewEntry(run: wait.run, of: wait.item)
        entry.requests = unanswered(chat?.requests ?? [], of: chatID, on: machineID)
        entry.cards = feeds[machineID]?.session.proposals.waiting.filter { $0.chatID == chatID } ?? []
        entry.repliesWithMessage = chat.map { feeds[machineID]?.denyReason.contains($0.provider) == true } ?? false
        return entry
    }

    /// The board with the runs of routines a person still has something to do with: what waits, goes on or stands
    /// still, and what failed while nobody looked at it.
    func board(with routines: ScheduledBoard, failures: RoutineFailures = .shared) -> NowBoard {
        let runs = routines.items.compactMap { item -> ProjectViewEntry? in
            guard let run = failures.openRun(machineID: item.machineID, entry: item.entry) else { return nil }
            if run.state == .needsYou { return entry(for: ScheduledWait(item: item, run: run)) }
            var entry = ProjectViewEntry(run: run, of: item)
            entry.silentSince = run.chatId.flatMap { feeds[item.machineID]?.session.alerts.silentSince[$0] }
            return entry
        }
        return board.adding(runs)
    }

    /// A chat of Home that made way for a later question and waits on a person, or holds tasks until one says what to do
    /// with them, as an entry a card answers. Nil while it waits on nobody.
    func entry(forReplaced chat: HomeChat, on machineID: String) -> ProjectViewEntry? {
        guard let feed = feeds[machineID] else { return nil }
        let attention = feed.session.attention
        let held = attention.heldTasks[chat.chatID]
        let holder = held.map { _ in HomeAsker(chatID: chat.chatID, subagent: nil) }
        guard
            let asker = feed.session.asker(under: chat.chatID) ?? holder
                ?? feed.session.asker(under: chat.chatID, snoozed: true)
        else { return nil }
        let wait = attention.waits[asker.chatID]
        // Every chat of Home is in the one project a machine has for chats.
        let project = feed.projects.first(where: \.summary.isChats)?.summary
        var entry = ProjectViewEntry(
            target: ProjectViewTarget(
                machineID: machineID, projectID: project?.projectId ?? chat.projectID, viewID: chat.chatID,
                itemID: asker.chatID),
            machineName: feed.session.machine.name,
            projectName: project.map(NowBoard.projectName) ?? "",
            title: attention.titles[chat.chatID].map(VisibleText.of) ?? String(localized: "Earlier question"),
            kind: "chat", iconName: "message-square", status: .needsYou)
        entry.requests = unanswered(wait?.requests ?? [], of: asker.chatID, on: machineID)
        entry.cards = feed.session.proposals.waiting.filter { $0.chatID == asker.chatID }
        entry.repliesWithMessage = wait.map { feed.denyReason.contains($0.provider) } ?? false
        entry.agent = attention.agents[chat.chatID]
        entry.ofHome = true
        entry.snoozedUntil = feed.session.snoozes.until(asker.chatID)
        if asker == holder { entry.heldTasks = held }
        if let title = asker.subagent {
            entry.asking = asker.chatID
            entry.waitingChild = WaitingChild(id: asker.chatID, title: title, reason: .person)
        }
        return entry
    }

    /// What the first column of Home lists. The last chat asks at the prompt box, so only the ones before it stand here.
    func home(
        with routines: ScheduledBoard, of standing: HomeStanding?, at date: Date = .now,
        failures: RoutineFailures = .shared
    ) -> HomeBoard {
        HomeBoard(
            board(with: routines, failures: failures).adding(replaced(in: standing)), entries: entries,
            away: Set(feeds.filter { $0.value.session.lost || $0.value.problem != nil }.keys), at: date,
            task: task(for:))
    }

    /// What waits under the amber button of every other page, the earlier chats of Home among it.
    func board(of standing: HomeStanding?) -> NowBoard { board.adding(replaced(in: standing)) }

    private func replaced(in standing: HomeStanding?) -> [ProjectViewEntry] {
        guard let standing else { return [] }
        let here = standing.machineID.map { [($0, standing.replaced)] } ?? []
        let elsewhere = standing.elsewhere.sorted { $0.key < $1.key }.map { ($0.key, $0.value) }
        return (here + elsewhere).flatMap { machineID, chats in
            chats.compactMap { entry(forReplaced: $0, on: machineID) }
        }
    }

    /// What the widgets show: everything Home lists.
    func board(with routines: ScheduledBoard, of standing: HomeStanding?) -> NowBoard {
        board(with: routines).adding(replaced(in: standing))
    }

    /// The machines whose routines were not read yet or no longer, so a run of theirs may wait unseen. One without
    /// routines has none.
    func unreadRoutines(_ scheduled: ScheduledModel) -> Set<String> {
        Set(feeds.keys.filter { scheduled.feed($0).map { $0.answers == nil || $0.problem != nil } ?? true })
    }

    /// A request answered from this device leaves its card before the machine says it settled.
    private func unanswered(_ requests: [ChatInfoRequestsItem], of chatID: String, on machineID: String)
        -> [NowRequest]
    {
        requests.compactMap(NowRequest.init).filter {
            !answers.answered.contains(
                NowAnswers.key(machineID: machineID, chatID: chatID, requestID: $0.requestID))
        }
    }

    func snoozes(for machineID: String) -> MachineSnoozes? { feeds[machineID]?.session.snoozes }

    func session(_ machineID: String) -> SharedMachineSession? { feeds[machineID]?.session }

    func connected(_ machineID: String) -> Bool { feeds[machineID]?.session.connected == true }

    /// The account a chat runs on as its machine names it, once the machine said which one.
    func account(of entry: ProjectViewEntry) -> MobileAccountTag? {
        guard let agent = entry.agent, let session = feeds[entry.target.machineID]?.session else { return nil }
        let id = agent.account ?? agent.provider
        let line = MachineLimits.card(session.usageWidget).lines.first {
            $0.kind == agent.provider && $0.accountID == id
        }
        return line.map { MobileAccountTag(kind: $0.kind, name: $0.name, color: $0.color) }
    }

    var board: NowBoard { boardMemo.value }

    /// How many cards wait in the first column of Home.
    func waiting(with scheduled: ScheduledBoard, of standing: HomeStanding?) -> Int {
        home(with: scheduled, of: standing).needsYou.count
    }

    /// What the badge of Home counts: the cards, and the last chat while it asks at the prompt box.
    func attention(with scheduled: ScheduledBoard, of standing: HomeStanding?) -> Int {
        waiting(with: scheduled, of: standing) + (asksAtBox(standing) ? 1 : 0)
    }

    private func asksAtBox(_ standing: HomeStanding?) -> Bool {
        guard let standing, let last = standing.last, let machineID = standing.machineID,
            let session = feeds[machineID]?.session
        else { return false }
        return !session.lost && session.asker(under: last.chatID) != nil
    }

    /// What each open project holds and how much of it waits on a person, from the same answers Now reads.
    var activity: [UnifiedProjectRow.ID: ProjectActivity] { activityMemo.value }

    private func buildActivity() -> [UnifiedProjectRow.ID: ProjectActivity] {
        var result: [UnifiedProjectRow.ID: ProjectActivity] = [:]
        for input in inputs {
            let snoozed = Set(input.snoozes.keys)
            for project in input.projects {
                guard let views = project.views else { continue }
                result[UnifiedProjectRow.ID(machineID: input.machineID, projectID: project.summary.projectId)] =
                    ProjectOverview.activity(views: views, attention: input.attention, snoozed: snoozed)
            }
        }
        return result
    }

    /// The task another agent opened a node with, if any.
    func task(for target: ProjectViewTarget) -> AgentTask? {
        feeds[target.machineID]?.session.tasks.childTask(target.itemID)
    }

    var entries: [ProjectViewEntry] { entriesMemo.value }
    var attentionKeys: Set<String> { attentionKeysMemo.value }
    /// Whether any machine answered yet, which tells an empty Now from one still connecting.
    var loaded: Bool { feeds.values.contains(where: \.loaded) }
    var lost: Set<String> { Set(feeds.filter { $0.value.session.lost }.keys) }
    /// The machines that did not answer yet. The app group keeps what it held of them.
    var unheard: Set<String> { Set(feeds.filter { !$0.value.loaded }.keys) }

    /// Where a node stands, reading the machine again when the last answer does not hold it yet: a notification can
    /// arrive before Now ever asked, or name a chat made a moment ago.
    func locate(machineID: String, itemID: String) async -> ProjectViewTarget? {
        guard let feed = feeds[machineID] else { return nil }
        if let target = NowBoard.locate(itemID, machineID: machineID, in: feed.projects) { return target }
        try? await feed.session.waitForConnection()
        await feed.refresh()
        return NowBoard.locate(itemID, machineID: machineID, in: feed.projects)
    }

    func preview(of target: ProjectViewTarget) -> ProjectViewPreview? {
        NowBoard.preview(target, in: feeds[target.machineID]?.projects ?? [])
    }
}

/// A value derived from observable state, built once and again only after something the build read changed. A reader
/// observes `revision`, so it hears that change also when the value comes from the cache.
@MainActor @Observable
final class ObservedMemo<Value> {
    @ObservationIgnored private let build: @MainActor () -> Value
    @ObservationIgnored private var cached: Value?
    private var revision = 0

    init(_ build: @escaping @MainActor () -> Value) { self.build = build }

    var value: Value {
        _ = revision
        if let cached { return cached }
        let built = withObservationTracking {
            build()
        } onChange: { [weak self] in
            // Called from the `willSet` of what changed, on the thread that changes it.
            if Thread.isMainThread {
                MainActor.assumeIsolated { self?.invalidate() }
            } else {
                Task { @MainActor in self?.invalidate() }
            }
        }
        cached = built
        return built
    }

    private func invalidate() {
        cached = nil
        revision &+= 1
    }
}

/// A feed of one machine that a model keeps per machine on the account.
@MainActor protocol MachineFeed: AnyObject {
    init(session: SharedMachineSession)
    var session: SharedMachineSession { get }
    func start()
    func stop()
}

extension AppRuntime {
    /// One running feed per machine on the account. A new device key or a new link to a machine starts them over.
    func reconcile<Feed: MachineFeed>(_ feeds: inout [String: Feed], context: inout String) {
        let current = "\(key?.publicKey ?? ""):\(connectionRevision)"
        let restart = current != context
        context = current
        for (id, feed) in feeds where restart || session(machineID: id) !== feed.session {
            feed.stop()
            feeds.removeValue(forKey: id)
        }
        guard key != nil else { return }
        for machine in machines where feeds[machine.id] == nil {
            let feed = Feed(session: session(for: machine))
            feeds[machine.id] = feed
            feed.start()
        }
    }
}

/// How long a burst of events is gathered into one read of a feed, as the desktop's sidebar watch does.
let feedSettleMilliseconds: Double = 150

@MainActor @Observable
final class NowFeed: MachineFeed {
    let session: SharedMachineSession
    private(set) var projects: [ProjectSidebarEntry] = []
    private(set) var loaded = false
    private(set) var problem: String?
    /// The CLIs on this machine whose denial carries a message, from `provider.list`.
    private(set) var denyReason: Set<String> = []
    @ObservationIgnored private var providersGeneration: Int?
    // A project no client holds has no watcher on the machine, so a new chat there shows on `project.listChanged`
    // from a machine that takes `project.watch`, and on a read every few seconds from one that does not.
    @ObservationIgnored private lazy var live = LiveResource(
        client: session.rpc,
        events: [
            .reread(.projectChanged), .reread(.projectSummary), .reread(.projectListChanged),
            .reread(.sessionListChanged),
        ], watch: .area(.projectWatch, gated: true), settleMilliseconds: feedSettleMilliseconds,
        read: { [weak self] in await self?.load() })
    @ObservationIgnored private var watched = Set<String>()

    init(session: SharedMachineSession) { self.session = session }

    func start() {
        guard !live.isStarted else { return }
        session.retain()
        live.start()
    }

    func stop() {
        guard live.isStarted else { return }
        live.stop()
        for id in watched { session.tasks.unwatch(id) }
        watched.removeAll()
        session.release()
    }

    func refresh() async { await live.refresh() }

    /// A new link reads by itself once it is open, so a machine that is away is only tried again.
    func retry() async {
        if session.lost { session.tryAgain() } else { await refresh() }
    }

    /// Whether the machine took `project.watch` on this link, so it says by itself when a project changed.
    var watching: Bool { live.isWatching }

    private func load() async {
        guard session.connected else { return }
        let generation = session.generation
        do {
            let result = try await session.rpc.request(.projectSidebar, payload: .object([:]))
                .decoded(as: ProjectSidebarResult.self)
            guard !Task.isCancelled, generation == session.generation, live.isStarted else { return }
            projects = result.projects
            loaded = true
            problem = nil
            watchTasks()
            await session.proposals.readAgainIfFailed()
            await loadProviders(generation: generation)
        } catch {
            guard !Task.isCancelled, generation == session.generation else { return }
            problem = error.localizedDescription
        }
    }

    private func loadProviders(generation: Int) async {
        guard providersGeneration != generation, let providers = try? await AgentCatalog.load(session.rpc),
            generation == session.generation
        else { return }
        providersGeneration = generation
        denyReason = Set(
            providers.filter { $0.capabilities.denyReason }.map(\.kind))
    }

    /// Asks for the tasks of every open project, so a row of a node another agent opened wears its task mark.
    private func watchTasks() {
        let open = Set(projects.map(\.summary.projectId).filter { !$0.isEmpty })
        for id in open.subtracting(watched) { session.tasks.watch(id) }
        for id in watched.subtracting(open) { session.tasks.unwatch(id) }
        watched = open
    }
}
