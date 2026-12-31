import Foundation
import Observation
import QuartzCore
import RuimteIntelligentUI
import RuimtePulsar
import RuimteShared
import RuimteTransport

@MainActor @Observable
final class ChatItemState: Identifiable {
    let id: String
    private(set) var item: ChatItem
    @ObservationIgnored private var trees: (key: TreeKey, trees: UiReplyTrees)?
    @ObservationIgnored private var readSent: ChatAgentSent??
    @ObservationIgnored private var keptPacer: ChatPacer?

    // The tree never reads prose; keeping the whole reply would pin text from an earlier update.
    private struct TreeKey: Equatable {
        let ui: [ChatUiBlock]?
        let queries: ChatUiQueryState?
        let answers: [String: ChatUiAnswer]?

        init(_ reply: ChatAssistantItem) {
            ui = reply.ui
            queries = reply.uiQueries
            answers = reply.uiAnswers
        }
    }

    /// The timelines that have the row on screen, since two windows and a sheet can show one chat. Another may still
    /// have a cell with its view.
    private(set) var shownIn: Set<UUID> = []

    init(_ item: ChatItem) {
        id = item.id
        self.item = item
    }

    /// `missed` for a change a reattach brings, which happened while nobody could see it.
    func update(_ item: ChatItem, now: Double = 0, missed: Bool = false) {
        self.item = item
        readSent = nil
        if item.assistantItem?.ui?.isEmpty != false { trees = nil }
        guard let keptPacer, let reply = item.assistantItem else { return }
        keptPacer.receive(prose(of: reply), live: reply.streaming, now: now, missed: missed, isCut: replyTrees != nil)
    }

    /// Marks a reply that came in just now, so the row that shows it writes it.
    func begin(now: Double) {
        guard let reply = item.assistantItem else { return }
        keptPacer = ChatPacer(text: prose(of: reply), live: reply.streaming, began: now)
    }

    /// How much of a reply is written on screen, without the source of its blocks.
    var pacer: ChatPacer {
        if let keptPacer { return keptPacer }
        let reply = item.assistantItem
        let pacer = ChatPacer(text: reply.map(prose) ?? "", live: reply?.streaming == true)
        keptPacer = pacer
        return pacer
    }

    /// The row of the reply comes on screen in a timeline, or goes off it.
    func rowShows(_ shows: Bool, in timeline: UUID) {
        if shownIn.contains(timeline) != shows {
            if shows { shownIn.insert(timeline) } else { shownIn.remove(timeline) }
        }
        if shows { keptPacer?.enter() } else if shownIn.isEmpty { keptPacer?.leave() }
    }

    private func prose(of reply: ChatAssistantItem) -> String {
        guard let replyTrees else { return reply.text }
        return replyTrees.parts(of: reply).map { if case .text(let text) = $0 { text } else { "" } }.joined()
    }

    /// The message this call sent another node, read once per update since every rebuild of the rows asks for it.
    var sent: ChatAgentSent? {
        if let readSent { return readSent }
        let sent = item.toolItem.flatMap(RuimteCommandLook.sent(of:))
        readSent = .some(sent)
        return sent
    }

    /// A reply's blocks as the interpreter takes them, encoded again only when they change and not on every word the
    /// reply streams.
    var replyTrees: UiReplyTrees? {
        guard case .assistant(let reply) = item, reply.ui?.isEmpty == false else { return nil }
        let key = TreeKey(reply)
        if let trees, trees.key == key { return trees.trees }
        let next = UiReplyTrees(reply)
        trees = (key, next)
        return next
    }
}

/// Tells what stands in a row whether the row is on screen. It keeps what it told, since a row that was folded away has
/// left the entries by the time its cell goes.
@MainActor struct ChatShownRows {
    let timeline = UUID()
    private var records: [String: [ChatItemState]] = [:]

    /// The list also builds the cells of rows it expects next, which may never come on screen.
    mutating func build(_ entry: ChatTimelineEntry) {
        if records[entry.id] != nil { enter(entry) }
    }

    mutating func enter(_ entry: ChatTimelineEntry) {
        records[entry.id] = entry.items
        for record in entry.items { record.rowShows(true, in: timeline) }
    }

    mutating func leave(_ id: String) {
        for record in records.removeValue(forKey: id) ?? [] { record.rowShows(false, in: timeline) }
    }
}

/// Where a task's row reads what the thread does not carry: the task's own record, the chat of the agent working on
/// it, and the models of a CLI by its kind.
struct ChatAgentSources {
    var tasks: TaskStore?
    var attention: AttentionStore?
    var models: (String) -> [ProviderModel] = { _ in [] }
    /// The project of the chat, where a task's child may be a hidden design agent whose row draws its design.
    weak var workspace: MobileWorkspace?
}

struct ChatTimelineEntry: Identifiable, Equatable {
    enum Kind: Equatable {
        /// `activity` is the header of a running turn, in the place its `turnFold` takes once it is done. `call` is one
        /// call and `tools` the line of a run of them.
        case message, call, tools, activity, turnFold, turnStart, selectionSwitch, changedFiles, subagent, forks,
            visual,
            output, todos, computer, browser, limit
    }
    let id: String
    let kind: Kind
    var items: [ChatItemState] = []
    var visual: ChatVisual?
    var branch: ChatSubagentBranch?
    var output: ChatOutputCard?
    var todos: ChatTodoList?
    var limit: ChatLimitRun?
    /// What a card that gathers went on over between two of its steps, which are its `items`.
    var asides: [ChatRunAside] = []
    /// The step a card that gathers is open from, while a command a person opened after it is all that keeps it open;
    /// what came before stays folded. Nil while the card is wholly open or closed.
    var openAfter: String?
    /// What the agent typed before a card of Computer Use.
    var typedBefore: [String] = []
    /// What the turn before a `selectionSwitch` ran on; the turn in `items` carries what it switched to.
    var switchedFrom: ChatTurnItemSelection?
    /// Whether a `turnFold` hides anything a person may see; one that does not is a label that opens nothing.
    var expandable = true
    /// Whether a turn, a run of calls or a call stands open.
    var expanded = false
    /// What opens or closes a run of calls.
    var toggleID: String?
    /// What the model thought before a run of calls or a running image, which is its title.
    var thought: ChatItemState?
    /// Whether a call is listed under the run it belongs to.
    var nested = false
    /// The run that is open only because this call is, which folding the call has to leave open.
    var holds: String?
    /// What a turn did, or did so far.
    var counts: ChatTurnCounts?
    var startedAt: Double?
    /// The turn an `activity` is of, whose record may not be here.
    var turnID: String?
    /// Whether what another node or Ruimte said opened the turn, as a person's message does.
    var opens = false
    /// The turn the agent opened by itself, on a `turnFold` or `activity` that took in the `turnStart` right above it,
    /// so the turn opens on one line.
    var start: ChatItemState?

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.id == rhs.id && lhs.kind == rhs.kind
            && lhs.items.map(ObjectIdentifier.init) == rhs.items.map(ObjectIdentifier.init) && lhs.visual == rhs.visual
            && lhs.branch == rhs.branch && lhs.output == rhs.output && lhs.switchedFrom == rhs.switchedFrom
            && lhs.expandable == rhs.expandable && lhs.todos == rhs.todos && lhs.expanded == rhs.expanded
            && lhs.toggleID == rhs.toggleID && lhs.thought === rhs.thought && lhs.nested == rhs.nested
            && lhs.holds == rhs.holds && lhs.counts == rhs.counts && lhs.startedAt == rhs.startedAt
            && lhs.turnID == rhs.turnID
            && lhs.opens == rhs.opens && lhs.start === rhs.start && lhs.limit == rhs.limit
            && lhs.asides == rhs.asides && lhs.openAfter == rhs.openAfter && lhs.typedBefore == rhs.typedBefore
    }
}

/// A sub-agent's row: the work the thread kept of it, and the agents it opened in turn, each a row of its own under
/// it, as `SubagentBranch` in `chat/logic/timeline.ts` of `@adecore/agents-react`.
struct ChatSubagentBranch: Equatable {
    // Deeper than the CLI forwards any call; it also ends a chain of rows that would name each other.
    static let maxNesting = 8

    let record: ChatItemState
    let children: [ChatItemState]
    let nested: [ChatSubagentBranch]

    @MainActor var item: ChatSubagentItem? { record.item.subagentItem }

    @MainActor init(_ record: ChatItemState, children: [String: [ChatItemState]], depth: Int = 0) {
        self.record = record
        let own = record.item.subagentItem.flatMap { children[$0.toolUseId] } ?? []
        self.children = own.filter { $0.item.subagentItem == nil }
        nested =
            depth >= Self.maxNesting
            ? [] : own.filter { $0.item.subagentItem != nil }.map { Self($0, children: children, depth: depth + 1) }
    }

    /// Every record of the branch, its own first.
    var records: [ChatItemState] { [record] + children + nested.flatMap(\.records) }

    @MainActor func contains(toolUseID: String) -> Bool {
        item?.toolUseId == toolUseID || nested.contains { $0.contains(toolUseID: toolUseID) }
    }

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.record === rhs.record && lhs.children.map(ObjectIdentifier.init) == rhs.children.map(ObjectIdentifier.init)
            && lhs.nested == rhs.nested
    }
}

/// A row a jump landed on. A new one for every jump, so landing on the same row again lights it again.
struct ChatRowFlash: Equatable {
    /// A little longer than the light lasts, so a row that scrolls into view again later is not lit a second time.
    static let lifetime: TimeInterval = 2

    let entryID: String
    let nonce = UUID()
    let at = Date.now

    var fresh: Bool { Date.now.timeIntervalSince(at) < Self.lifetime }
}

/// A tap on the quote in a message, which leads back to the reply it quotes.
struct ChatQuoteJump: Equatable {
    let messageID: String
    let sourceID: String
    /// New for every tap, so tapping the same quote again looks again.
    let nonce = UUID()
}

extension ChatTimelineEntry {
    /// A line of work (a call, a thought, an agent, a question it asked) sits tight against the lines around it, as the
    /// desktop's list rhythm has them; prose and cards keep a block's gap (`BLOCK_KINDS` in `chat/logic/timeline.ts`),
    /// so a run of work lines stands apart where it meets them.
    @MainActor var isWorkLine: Bool {
        switch kind {
        case .call, .tools, .turnFold, .turnStart, .subagent, .activity, .forks, .limit: return true
        case .selectionSwitch, .changedFiles, .visual, .output, .todos, .computer, .browser: return false
        case .message:
            switch items.first?.item {
            case .approval?, .question?, .note?, .secret?, .thinking?: return true
            case .tool(let tool)?:
                return ChatSubagents.handbackReport(.tool(tool)) == nil && !UiGeneratedImage.isGeneration(tool)
                    && items.first?.sent == nil
            default: return false
            }
        }
    }

    /// Said to the chat as a person's message is: also what another node or Ruimte said before the work of a turn
    /// began, as `saidToChat` on the desktop reads them.
    @MainActor var isSaidToChat: Bool {
        kind == .message && (opens || items.first?.item.userItem != nil)
    }

    /// A message to or from another node, which sits as tight as a work line so a run of them reads as one stretch.
    @MainActor private var isNodeMessage: Bool {
        guard kind == .message, let record = items.first else { return false }
        if case .note(let note) = record.item { return note.message != nil || note.said == true }
        return record.sent != nil
    }
}

extension ChatTimelineEntry {
    @MainActor var rhythm: ChatRowRhythm {
        if isSaidToChat { return .question }
        if isNodeMessage { return .sent }
        if kind == .turnFold || kind == .activity { return .header }
        return isWorkLine ? nested ? .nested : .work : .block
    }
}

enum ChatRowRhythm: Equatable {
    case work, nested, block, question, sent, header

    var isWork: Bool { self == .work || self == .nested }
}

/// The space above and below a row. Work lines sit tight against each other; where a run of them meets prose, either
/// way, the seam gets the gap two blocks of prose have, the desktop's seam at the phone's larger text. A question
/// carries the gaps around it itself: the answer's under it and, after the first, the turn's over it. The header of a
/// turn stands apart from the work under its hairline.
struct ChatRowPadding: Equatable {
    static let prose: CGFloat = 10
    static let work: CGFloat = 2
    static let answer: CGFloat = 16
    static let turn: CGFloat = 30

    let top: CGFloat
    let bottom: CGFloat

    static func rows(_ rhythm: [ChatRowRhythm]) -> [ChatRowPadding] {
        rhythm.indices.map { index in
            switch rhythm[index] {
            case .question: return ChatRowPadding(top: index == 0 ? prose : turn, bottom: answer)
            case .block: return ChatRowPadding(top: prose, bottom: prose)
            case .header:
                let above = index > 0 && rhythm[index - 1] == .question
                return ChatRowPadding(top: above ? Self.work : prose, bottom: prose)
            // A run of messages between nodes sits as tight as work lines, so a fan-out reads as one stretch.
            case .sent:
                let above = index > 0 && rhythm[index - 1] == .sent
                let below = index + 1 < rhythm.count && rhythm[index + 1] == .sent
                return ChatRowPadding(top: above ? Self.work : prose, bottom: below ? Self.work : prose)
            // The lines under a run hang on one hairline, so nothing parts them.
            case .work, .nested:
                let own = rhythm[index]
                let above = index > 0 && !rhythm[index - 1].isWork
                let below = index + 1 < rhythm.count ? rhythm[index + 1] : nil
                return ChatRowPadding(
                    top: above ? prose : own == .nested ? 0 : Self.work,
                    bottom: below.map { !$0.isWork } == true ? prose : below == .nested ? 0 : Self.work)
            }
        }
    }
}

@MainActor @Observable
final class ChatPresentation {
    private(set) var entries: [ChatTimelineEntry] = []
    private(set) var revision = 0
    private(set) var info: ChatInfo?
    /// Where the thread's paths resolve. A sub-agent's thread has no info of its own and borrows its chat's folder.
    private(set) var cwd = ""
    private(set) var connected = false
    /// Whether the machine answers what the blocks of this chat ask on the link that is up.
    var blocksReady = true
    @ObservationIgnored private var live = false
    private(set) var startedAt: Double?
    private(set) var isAnimating = false
    /// Since when the turn waits on an answer of the person; nil while it works.
    private(set) var waitingSince: Double?
    @ObservationIgnored private var order: [String] = []
    @ObservationIgnored private var records: [String: ChatItemState] = [:]
    private(set) var expandedTurns: Set<String> = []
    /// The runs of calls opened, by entry id, kept here so an open run stays open when its cell is reused.
    private(set) var expandedGroups: Set<String> = []
    /// The calls opened, by item id, so one stays open as it joins a run and once it settles.
    private(set) var openCalls: Set<String> = []
    private(set) var expandedSubagents: Set<String> = []
    /// Leaves the tool lines out, as the desktop's "Show what an agent reads and runs" turned off does; a settled turn
    /// still says how long it worked.
    private(set) var hidesToolCalls = false
    private(set) var requestedItemID: String?
    /// A subagent row asked to open its conversation; the screen that shows this timeline pushes it.
    var conversationRequest: SubagentCrumb?
    /// Whether this is a chat's own thread, and not a sub-agent's in its place.
    @ObservationIgnored var ownThread = false
    /// Set on the conversation behind Home.
    var home: ChatHome?
    /// A fork of the conversation behind Home would stand where nobody can open it.
    var forkable: Bool { ownThread && home == nil }
    /// The machine whose `provider.list` says whether this chat's CLI forks.
    @ObservationIgnored weak var machine: (any MachineRequesting)?
    /// A row asked to fork after this turn; the screen shows the fork sheet.
    var forkRequest: ChatForkRequest?
    /// A reply asked to be answered point by point; the screen shows its points.
    var pointsRequest: ChatQuoteRequest?
    /// A row asked to open another chat of the project (a summary's fork); the screen pushes it.
    var openRequest: String?
    /// A note asked for the card of an agent this chat opened outside every view; the screen brings it to the front.
    var promptRequest: String?
    /// The forks this device knows of per turn, for the line under the turn.
    private(set) var forks: [String: [String]] = [:]
    var places: ChatPlaces?
    /// What a person pointed at with `#` in this thread, oldest first. Among several of one name a reply means the last.
    private(set) var referenced: [ChatThreadReference] = []
    /// The thread's turns in order, kept with the rows rather than read from the items, so the chat screen that asks
    /// on every render does not observe every streamed word.
    private(set) var turnIDs: [String] = []
    /// The last turn that ended, which is where a fork from the conversation menu goes on after; kept for the same
    /// reason.
    private(set) var lastSettledTurnID: String?
    /// What the message index lists, kept apart from the rows so the screen does not read every streamed word.
    private(set) var marks: [ChatMessageMark] = []
    /// Counts the messages that came in at the end, not those of a page or a new read.
    @ObservationIgnored private(set) var messagesAdded = 0
    @ObservationIgnored var clock: () -> Double = CACurrentMediaTime
    @ObservationIgnored var agentSources: ChatAgentSources?
    /// Whether this is a sub-agent's conversation rather than the chat's own thread.
    @ObservationIgnored var isReadBack = false
    /// The CLI of a conversation read back, which has no info here.
    var readBackProvider: String?
    var provider: String? { info?.provider ?? readBackProvider }
    /// When the chat of a conversation read back was forked, which has no info here.
    var readBackForkedAt: Double?
    /// When the chat of these rows was forked, and with that which of them it copied.
    var forkedAt: Double? { isReadBack ? readBackForkedAt : info?.forkOf?.at }
    /// The catalog of the chat's own CLI, which names the models and efforts a selection switch moved between.
    @ObservationIgnored var chatModels: () -> [ProviderModel] = { [] }
    private(set) var bookmarks: [String: ChatBookmark] = [:]
    /// A row asked to place, name or take away a bookmark; the screen carries it out.
    var bookmarkRequest: ChatBookmarkRequest?
    var uiChoiceRequest: UiChoiceJump?
    var uiChoiceHighlight: UiChoiceJump?
    private(set) var visuals: [ChatVisual] = []
    /// A card asked to open its visual large or to remove it; the screen carries it out.
    var visualRequest: ChatVisualRequest?
    private(set) var saved: [ChatSavedVersion] = []
    /// A card asked to open an item of Output; the screen pushes it.
    var outputRequest: ChatOutputOpen?
    /// The Output of the chat's project, for the `#` of the composer and the chips of a message.
    var projectOutput: ProjectOutput?
    let commits = ChatCommitLinks()
    /// Which agents operate the apps of the chat's machine, for the card of a run of Computer Use.
    @ObservationIgnored weak var computer: ComputerStore?
    /// The last run of Computer Use in the thread, the only one that can still be at work, by the id of its row.
    private(set) var latestComputerRun: String?
    /// The headless browsers of the chat's machine, for the card of a run in them.
    @ObservationIgnored weak var browsers: BrowserRunStore?
    /// The last run in browsers, whose sessions stay with it while the agent is at something else.
    private(set) var latestBrowserRun: String?
    /// The last card that gathers, of either kind.
    private(set) var latestRun: String?
    /// A design agent's card asked to open its design; the screen pushes it.
    var designRequest: ChatDesignOpen?
    @ObservationIgnored let visualPages = ChatVisualPages()
    /// Whether the machine holds a page of the thread before the first item here, which a visual from before that
    /// item waits for.
    @ObservationIgnored var earlierPageWaits = false
    /// The timeline entries on screen, answered by the timeline while it is there.
    @ObservationIgnored var visibleEntryIDs: () -> [String] = { [] }
    private(set) var scrollRequest = 0
    /// Counts what takes the thread to its end wherever the reader is: the arrow, and a message they send here now.
    private(set) var latestRequest = 0
    /// Whether the thread stays at the entry it was asked for while the turn goes on below.
    private(set) var revealStays = false
    /// The row a jump landed on, which lights up once.
    private(set) var flash: ChatRowFlash?
    /// The row inside a card a jump went to, which scrolls into view once the open card drew it.
    private(set) var revealedInside: ChatRowFlash?
    /// A quote asked to lead back to the reply it quotes; the screen carries it out, since that reply may be on a page
    /// this thread has not read yet.
    private(set) var quoteRequest: ChatQuoteJump?
    /// The quoted replies a jump found gone, which every message that quotes one says.
    private(set) var goneQuotes: Set<String> = []
    /// The calls that wait on a person's answer to an approval of them, by tool use id.
    private(set) var awaitingApproval: Set<String> = []
    /// The items that show the chat as waiting on a person, by item id; each needs a card in the composer.
    private(set) var holdingTurn: Set<String> = []
    /// The requests from before the loaded messages that still wait, which have no row here.
    @ObservationIgnored private var requestsBefore: [ChatItem] = []
    @ObservationIgnored private var activeID: String?
    /// Set while `batch` runs; a rebuild asked for meanwhile happens once at its end.
    @ObservationIgnored private var batching = false
    @ObservationIgnored private var rebuildOwed = false

    /// Applies many changes with one rebuild. A reattach replays every event since the last one, and a rebuild per
    /// event held the main thread for seconds on a long chat.
    func batch(_ changes: () -> Void) {
        batching = true
        changes()
        batching = false
        guard rebuildOwed else { return }
        rebuildOwed = false
        rebuild()
    }

    /// A reattach may bring the newest page of the thread in place of the events that were missed, so what a person
    /// opened stays open as far as the page still has it.
    func replace(_ values: [ChatItem], info: ChatInfo?) {
        records = [:]
        order = []
        for record in values.map(ChatItemState.init) {
            if records[record.id] == nil { order.append(record.id) }
            records[record.id] = record
        }
        // By the items of a turn, since a page may start inside one and leave out the turn's own item.
        expandedTurns.formIntersection(values.compactMap(\.turnId))
        let toggles = order.flatMap {
            [ChatTimelineRows.groupID($0), "todos-\($0)", ChatLimitRun.rowID($0)] + Self.runIDs($0)
        }
        let kept = Set(toggles + toggles.map(ChatTimelineRows.openByItself))
        // A card also has keys that name a call in it.
        expandedGroups = expandedGroups.filter { id in
            kept.contains(id) || order.contains { Self.runIDs($0).contains { id.hasPrefix("\($0):") } }
        }
        openCalls.formIntersection(order)
        expandedSubagents.formIntersection(order)
        setInfo(info)
    }

    /// An earlier page goes in front as it would have stood from the start: a turn it brings the start of folds, and a
    /// run of calls it continues joins it, as on the desktop.
    func prepend(_ values: [ChatItem]) {
        var older: [String] = []
        for record in values.map(ChatItemState.init) where records[record.id] == nil {
            records[record.id] = record
            older.append(record.id)
        }
        order = older + order
        refreshActivity()
        rebuild()
    }

    func setRequestsBefore(_ requests: [ChatItem]) {
        guard requests != requestsBefore else { return }
        requestsBefore = requests
        refreshActivity()
    }

    func setInfo(_ info: ChatInfo?) {
        self.info = info
        if let info { cwd = info.cwd }
        refreshActivity()
        rebuild()
    }

    func setCwd(_ cwd: String) { self.cwd = cwd }

    /// For a conversation read back without a chat's state, whether its agent still works.
    func setLive(_ live: Bool) {
        guard live != self.live else { return }
        self.live = live
        rebuild()
    }

    func setConnected(_ connected: Bool) {
        self.connected = connected
        refreshActivity()
        rebuild()
    }

    func upsert(_ item: ChatItem, textOnly: Bool = false) {
        if let existing = records[item.id] {
            existing.update(item, now: clock(), missed: batching)
            if textOnly { return }
        } else {
            let record = ChatItemState(item)
            // What a reattach brings began while this chat was away.
            if !batching { record.begin(now: clock()) }
            records[item.id] = record
            order.append(item.id)
            if item.userItem != nil { messagesAdded += 1 }
        }
        refreshActivity()
        rebuild()
    }

    private func refreshActivity() {
        let nextID = info?.activeTurnId
        if activeID != nextID {
            activeID = nextID
            startedAt = nextID == nil ? nil : Date.now.timeIntervalSince1970 * 1000
        }
        if let nextID,
            let turn = order.lazy.compactMap({ self.records[$0].flatMap(Self.turn) }).first(where: {
                $0.turnId == nextID || $0.id == nextID
            })
        {
            startedAt = turn.createdAt
        }
        let waiting = (records.values.map(\.item) + requestsBefore).filter(\.holdsTurn)
        let holding = Set(waiting.map(\.id))
        if holding != holdingTurn { holdingTurn = holding }
        let since = waiting.map(\.createdAt).min()
        if since != waitingSince { waitingSince = since }
        let awaiting = Set(
            waiting.compactMap { if case .approval(let approval) = $0 { approval.toolUseId } else { nil } })
        if awaiting != awaitingApproval { awaitingApproval = awaiting }
        isAnimating = connected && holding.isEmpty && nextID != nil
    }

    /// What the CLI estimates the thinking under way took so far, for the turn that is doing it.
    func thinkingTokens(turn: String?) -> Double? {
        guard isAnimating, let info, let turn, info.activeTurnId == turn else { return nil }
        return info.thinking.map { Double($0.tokens) }
    }

    func item(_ id: String) -> ChatItem? { records[id]?.item }

    var values: [ChatItem] { order.compactMap { records[$0]?.item } }

    func setForks(_ forks: [String: [String]]) {
        guard forks != self.forks else { return }
        self.forks = forks
        rebuild()
    }

    func forkRefusal(turnID: String) -> String? {
        let cliCanFork = info.flatMap { info in machine.map { AgentDirectory.shared.canFork(info.provider, on: $0) } }
        return ChatForking.refusal(info: info, turn: records[turnID]?.item, cliCanFork: cliCanFork ?? true)
    }

    /// Takes the thread to its end, and keeps it there.
    func goToLatest() { latestRequest += 1 }

    /// The machine took a message this person sent here. One that waits in the queue has no row yet, and takes the
    /// reader nowhere once it goes out.
    func sent(_ answer: JSONValue) {
        if answer["queued"]?.boolValue != true { goToLatest() }
    }

    /// Scrolls the timeline to an entry, as the message index asks; a jump that searched for it lights it up.
    func reveal(entryID: String, flashing: Bool = false, staying: Bool = false) {
        requestedItemID = entryID
        revealStays = staying
        scrollRequest += 1
        if flashing { flash = ChatRowFlash(entryID: entryID) }
    }

    /// Scrolls to a message, or to the line that gathered it, unfolding the turn that hides it. False while the message
    /// is not loaded.
    func revealItem(_ id: String, flashing: Bool = false) -> Bool {
        guard let record = records[id] else { return false }
        if landing(id) == nil, let turnID = record.item.turnId {
            expandedTurns.insert(turnID)
            rebuild()
        }
        guard let card = entries.first(where: { $0.asides.contains { $0.shows(id) } }) else {
            reveal(entryID: landing(id) ?? id, flashing: flashing)
            return true
        }
        if !card.expanded || card.openAfter != nil { toggleRun(card, open: true) }
        reveal(entryID: card.id, staying: true)
        revealedInside = ChatRowFlash(entryID: id)
        if flashing { flash = ChatRowFlash(entryID: id) }
        return true
    }

    /// The entry a jump to an item lands on; nil while none shows it.
    private func landing(_ id: String) -> String? {
        if entries.contains(where: { $0.id == id }) { return id }
        return ChatLimitRefusals.rowIDs(entries)[id]
            ?? entries.first { $0.asides.contains { $0.shows(id) } }?.id
    }

    /// Asks to lead a quote in a message back to the reply it quotes, which the screen then looks for.
    func requestQuote(messageID: String, sourceID: String) {
        goneQuotes.remove(sourceID)
        quoteRequest = ChatQuoteJump(messageID: messageID, sourceID: sourceID)
    }

    func finishQuote(_ jump: ChatQuoteJump, gone: Bool) {
        if gone { goneQuotes.insert(jump.sourceID) }
        if quoteRequest == jump { quoteRequest = nil }
    }

    func setVisuals(_ visuals: [ChatVisual]) {
        guard visuals != self.visuals else { return }
        self.visuals = visuals
        rebuild()
    }

    func setSaved(_ saved: [ChatSavedVersion]) {
        guard saved != self.saved else { return }
        self.saved = saved
        rebuild()
    }

    func setBookmarks(_ bookmarks: [ChatBookmark]) {
        let next = Dictionary(bookmarks.map { ($0.itemID, $0) }, uniquingKeysWith: { first, _ in first })
        if next != self.bookmarks { self.bookmarks = next }
    }

    /// The bookmarks in the order of the thread; one on a message this device has not loaded goes last.
    var orderedBookmarks: [ChatBookmark] {
        ChatBookmarks.inThreadOrder(Array(bookmarks.values), order: order)
    }

    func toggleTurn(_ id: String) {
        if !expandedTurns.insert(id).inserted { expandedTurns.remove(id) }
        rebuild()
    }

    func toggleGroup(_ id: String) {
        if !expandedGroups.insert(id).inserted { expandedGroups.remove(id) }
        rebuild()
    }

    /// The rows a card would have that begins at this call.
    private static func runIDs(_ firstCall: String) -> [String] {
        ChatRunKind.allCases.map { $0.rowID(firstCall) }
    }

    /// Whether the turn a card stands in is the one the agent is at.
    func isAtWork(turnOf card: ChatTimelineEntry) -> Bool {
        guard let active = info?.activeTurnId else { return false }
        return card.items.last?.item.turnId == active
    }

    /// Opens a card that gathers wholly, or closes it over the commands in it that are open.
    func toggleRun(_ card: ChatTimelineEntry, open: Bool) {
        if open {
            expandedGroups.insert(card.id)
            expandedGroups.subtract(
                card.asides.flatMap(\.tools).map { ChatComputerRun.closedKey(card.id, call: $0.id) })
        } else {
            expandedGroups.remove(card.id)
            if let last = card.asides.flatMap(\.tools).last {
                expandedGroups.insert(ChatComputerRun.closedKey(card.id, call: last.id))
            }
        }
        rebuild()
    }

    func toggleLimit(_ run: ChatLimitRun) {
        if expandedGroups.isDisjoint(with: run.toggleIDs) {
            expandedGroups.formUnion(run.toggleIDs)
        } else {
            expandedGroups.subtract(run.toggleIDs)
        }
        rebuild()
    }

    /// Opens or folds a call. `holds` is the run to leave open when this folds the one call that kept it so.
    func toggleCall(_ id: String, holds: String? = nil) {
        if let holds { expandedGroups.insert(holds) }
        // The card that is open only because this call is stays open from there when the call folds.
        if openCalls.contains(id), let card = entries.first(where: { $0.asides.contains { $0.shows(id) } }),
            card.openAfter != nil
        {
            expandedGroups.insert(ChatComputerRun.heldKey(card.id, call: id))
        }
        if !openCalls.insert(id).inserted { openCalls.remove(id) }
        rebuild()
    }

    func setHidesToolCalls(_ hides: Bool) {
        guard hides != hidesToolCalls else { return }
        hidesToolCalls = hides
        rebuild()
    }

    func toggleSubagent(_ id: String) {
        if !expandedSubagents.insert(id).inserted { expandedSubagents.remove(id) }
    }

    /// The row of the sub-agent a call opened; a view that reads its value follows it as it changes.
    func subagent(toolUseID: String) -> ChatItemState? {
        records.values.first {
            if case .subagent(let agent) = $0.item { agent.toolUseId == toolUseID } else { false }
        }
    }

    func openSubagent(toolUseID: String) {
        guard let agent = subagent(toolUseID: toolUseID) else { return }
        expandedSubagents.insert(agent.id)
        if let turnID = agent.item.turnId { expandedTurns.insert(turnID) }
        rebuild()
        // An agent another agent opened is drawn in the row of the one that opened it.
        requestedItemID = entries.first { $0.branch?.contains(toolUseID: toolUseID) == true }?.id ?? agent.id
        scrollRequest += 1
    }

    /// Opens the conversation of a sub-agent as its own row does; one without a conversation has only that row to show.
    func openConversation(toolUseID: String) {
        guard let agent = subagent(toolUseID: toolUseID)?.item.subagentItem, ChatSubagents.canOpen(agent) else {
            openSubagent(toolUseID: toolUseID)
            return
        }
        conversationRequest = SubagentCrumb(agent)
    }

    private func rebuild() {
        if batching {
            rebuildOwed = true
            return
        }
        let all = order.compactMap { records[$0] }
        let pointed = ChatReferables.referenced(all.map(\.item))
        if pointed != referenced { referenced = pointed }
        let turns = all.compactMap(Self.turn)
        let ids = turns.map(\.id)
        if ids != turnIDs { turnIDs = ids }
        let settled = turns.last { $0.state != .running }?.id
        if settled != lastSettledTurnID { lastSettledTurnID = settled }
        var rows = ChatTimelineRows(
            activeTurnID: activeID, live: live, expandedTurns: expandedTurns, expandedGroups: expandedGroups,
            openCalls: openCalls,
            hidesToolCalls: hidesToolCalls, forkedTurns: Set(forks.filter { !$0.value.isEmpty }.keys)
        ).rows(all)
        let heldFrom = earlierPageWaits ? order.first.flatMap { records[$0]?.item.createdAt } : nil
        let itemTimes = all.map(\.item.createdAt)
        // Output survives a clear; only versions from the conversation still in this thread belong here.
        let from = itemTimes.min() ?? .infinity
        let visibleSaved = saved.filter { $0.version.created >= from }
        let groups = ChatOutputCards.groups(visibleSaved, itemTimes: itemTimes)
        let cards = groups.map(ChatOutputCard.init(saved:))
        rows = ChatVisuals.placed(rows, visuals: visuals, cards: cards, heldFrom: heldFrom)
        ChatComputerRun.rememberTyped(&rows, of: all)
        let latestComputer = rows.last { $0.kind == .computer }?.id
        if latestComputer != latestComputerRun { latestComputerRun = latestComputer }
        let latestBrowser = rows.last { $0.kind == .browser }?.id
        if latestBrowser != latestBrowserRun { latestBrowserRun = latestBrowser }
        let latest = rows.last { $0.kind == .computer || $0.kind == .browser }?.id
        if latest != latestRun { latestRun = latest }
        let marks = ChatForking.marks(entries: rows)
        if marks != self.marks { self.marks = marks }
        guard rows != entries else { return }
        entries = rows
        revision += 1
    }

    private static func turn(_ record: ChatItemState) -> ChatTurnItem? {
        if case .turn(let turn) = record.item { turn } else { nil }
    }

    /// The notes of the turn tell a turn a person stopped from one the machine ended after a restart.
    static func turnLabel(_ turn: ChatTurnItem, items: [ChatItem] = []) -> String {
        let duration = Format.elapsedShort(milliseconds: (turn.endedAt ?? turn.createdAt) - turn.createdAt)
        switch turn.state {
        case .error: return String(localized: "Failed after \(duration)")
        case .aborted:
            return abortedByMachine(turn, items: items)
                ? String(localized: "Stopped after \(duration)")
                : String(localized: "Stopped by you after \(duration)", comment: "The header of a turn of an agent")
        case .running, .done:
            return String(localized: "Worked, \(duration)", comment: "The header of a turn of an agent")
        }
    }

    // The daemon's warning note in a turn it could not resume, `notResumedNote` in the contracts.
    private static let notResumedPrefix = "This turn could not be resumed after the machine restarted: "

    static func abortedByMachine(_ turn: ChatTurnItem, items: [ChatItem]) -> Bool {
        let turnID = turn.turnId ?? turn.id
        return turn.state == .aborted
            && items.contains {
                guard let note = $0.noteItem else { return false }
                return note.turnId == turnID && note.level == .warning && note.text.hasPrefix(notResumedPrefix)
            }
    }

    /// Whether every node whose message opened the turn has that message among the rows right above it.
    static func opensUnderItsMessages(_ turn: ChatTurnItem, rows: [ChatTimelineEntry]) -> Bool {
        let from = turn.messageFrom ?? []
        guard !from.isEmpty else { return false }
        var senders = Set<String>()
        for row in rows.reversed() {
            guard row.kind == .message, case .note(let note)? = row.items.first?.item, let message = note.message
            else { break }
            senders.insert(message.from)
        }
        return from.allSatisfy(senders.contains)
    }

    /// The header of a turn the chat did not start from a person's message.
    static func agentTurnLabel(_ turn: ChatTurnItem) -> String {
        let label = turn.label ?? ""
        let tasks = turn.taskIds?.count ?? 0
        if tasks > 0 {
            return tasks == 1 && !label.isEmpty
                ? wentOn(done: label)
                : String(localized: "Continued, \(tasks) tasks are done", comment: "The header of a turn of an agent")
        }
        let messages = turn.messageFrom?.count ?? 0
        if messages > 0 {
            return String(
                localized: "Continued after \(messages) messages", comment: "The header of a turn of an agent")
        }
        if turn.wakeup == true {
            return String(localized: "Continued at a scheduled wake-up", comment: "The header of a turn of an agent")
        }
        if label.isEmpty {
            return String(localized: "Continued by itself", comment: "The header of a turn of an agent")
        }
        if turn.taskFailed == true {
            return String(
                localized: "Continued, \"\(label)\" failed", comment: "%@ is the sub-agent an agent waited for")
        }
        if turn.taskToolUseId != nil { return wentOn(done: label) }
        // The words the CLI wakes its agent with for a command it ran in the background.
        if let command = label.firstMatch(of: #/^Background command "([\s\S]+)" completed\b/#) {
            return wentOn(done: String(command.1))
        }
        return String(localized: "Continued, \(label)", comment: "%@ is what woke the agent, in its CLI's own words")
    }

    private static func wentOn(done label: String) -> String {
        String(localized: "Continued, \"\(label)\" is done", comment: "%@ is the task or command an agent waited for")
    }
}

enum ChatToolPresentation {
    static func summary(_ tool: ChatToolItem) -> String { summary(name: tool.name, input: tool.input) }

    /// A call a person stopped ends in `error` too, but draws neutral and counts as no failure (`toolFailed`).
    static func failed(_ tool: ChatToolItem) -> Bool { tool.state == .error && tool.stopped != true }

    private static let mcpResultKeys: Set<String> = ["content", "structuredContent", "_meta", "isError"]

    /// What a call answered, out of the envelope around it (`toolResultText`): the one Grok puts around an MCP answer
    /// (`{"type":"MCP",...,"output":{"OkayOutput":"..."}}`), or a whole MCP result an agent hands over as JSON. Any
    /// other output stays as it is.
    static func resultText(_ output: String?) -> String? {
        guard let output, output.drop(while: \.isWhitespace).hasPrefix("{"),
            let parsed = try? JSONDecoder().decode(JSONValue.self, from: Data(output.utf8)),
            let fields = parsed.objectValue
        else { return output }
        if fields["type"]?.stringValue == "MCP", let inner = fields["output"]?.objectValue {
            return inner.count == 1 ? inner.values.first?.stringValue ?? output : output
        }
        return mcpResultText(fields) ?? output
    }

    /// The text of an MCP `CallToolResult`, which carries its data as text and often again as `structuredContent`: the
    /// text blocks, or the structured data when there is no text. `_meta` is for clients and never shown.
    private static func mcpResultText(_ result: [String: JSONValue]) -> String? {
        guard let content = result["content"]?.arrayValue, result.keys.allSatisfy(mcpResultKeys.contains) else {
            return nil
        }
        let blocks = content.compactMap(\.objectValue)
        guard blocks.count == content.count, blocks.allSatisfy({ $0["type"]?.stringValue != nil }) else { return nil }
        let text = blocks.compactMap { $0["type"]?.stringValue == "text" ? $0["text"]?.stringValue : nil }
            .joined(separator: "\n")
        if !text.isEmpty { return text }
        return result["structuredContent"].map { stringified($0, indent: "") }
    }

    /// A value as `JSON.stringify(value, null, 2)` writes it. A decoded object keeps no order, so its keys are sorted.
    private static func stringified(_ value: JSONValue, indent: String) -> String {
        let inner = indent + "  "
        switch value {
        case .object(let fields):
            guard !fields.isEmpty else { return "{}" }
            let lines = fields.sorted { $0.key < $1.key }.map { key, field in
                "\(inner)\(stringified(.string(key), indent: inner)): \(stringified(field, indent: inner))"
            }
            return "{\n" + lines.joined(separator: ",\n") + "\n\(indent)}"
        case .array(let values):
            guard !values.isEmpty else { return "[]" }
            let lines = values.map { inner + stringified($0, indent: inner) }
            return "[\n" + lines.joined(separator: ",\n") + "\n\(indent)]"
        case .number(let number):
            if number.rounded() == number, abs(number) < 1e21 { return String(format: "%.0f", number) }
            return number.isFinite ? String(number) : "null"
        case .string, .bool, .null:
            return (try? value.encoded()).flatMap { String(data: $0, encoding: .utf8) } ?? "null"
        }
    }

    /// What a call is about, also for one that is only asked for, as an approval names it.
    static func summary(name: String, input: JSONValue) -> String {
        guard let fields = input.objectValue else { return "" }
        guard let keys = summaryKeys[name] else {
            // A tool nobody named shows whatever string it was called with, as chat/logic/tools.ts does. That reads
            // the input in the order the CLI wrote it; a decoded object has no order, so the keys decide instead.
            return fields.keys.sorted().compactMap { fields[$0]?.stringValue }.first ?? ""
        }
        return keys.compactMap { fields[$0]?.stringValue }.first ?? ""
    }

    // The input keys that hold the line saying what a call is about, best first: `TOOL_CATALOG` in ADE CORE.
    private static let summaryKeys: [String: [String]] = [
        "Read": ["file_path"], "NotebookRead": ["file_path", "notebook_path"], "Edit": ["file_path"],
        "Write": ["file_path"], "MultiEdit": ["file_path"], "NotebookEdit": ["file_path", "notebook_path"],
        "ApplyPatch": ["summary"], "Bash": ["description", "command"], "PowerShell": ["description", "command"],
        "Grep": ["pattern"], "Glob": ["pattern"], "WebFetch": ["url", "query"], "WebSearch": ["url", "query"],
        "Task": ["description"], "Agent": ["description"], "Skill": ["skill"], "TodoWrite": [], "Workflow": [],
    ]

    /// Whether the summary of a call is the path of a file, which a row cuts in the middle so the name stays.
    static func summaryIsPath(_ tool: ChatToolItem) -> Bool { summaryIsPath(name: tool.name, input: tool.input) }

    static func summaryIsPath(name: String, input: JSONValue) -> Bool {
        guard let keys = summaryKeys[name], input.objectValue != nil,
            let key = keys.first(where: { input[$0]?.stringValue != nil })
        else { return false }
        return key == "file_path" || key == "notebook_path"
    }

    /// The detail on a call's line: the command itself for a shell, unless it goes on in the background, and else what
    /// the call is about. A call that names nothing in its input says what its progress reports.
    static func lineDetail(_ tool: ChatToolItem) -> String {
        let line = line(name: tool.name, input: tool.input)
        return line.isEmpty ? tool.progress?.description ?? "" : line
    }

    static func line(name: String, input: JSONValue) -> String {
        let background = input["run_in_background"] == .bool(true)
        let command = background ? nil : ChatToolBody.shellCommand(name: name, input: input)
        return command ?? summary(name: name, input: input)
    }

    static func command(_ tool: ChatToolItem) -> String? {
        ChatToolBody.shellCommand(name: tool.name, input: tool.input)
    }

    /// Whether the icon of a call says what kind it is, so its line needs no name.
    static func known(_ name: String) -> Bool { summaryKeys[name] != nil }

    /// The server and the tool in the name of an MCP call (`mcp__server__tool`); nil for any other.
    static func mcpTool(_ name: String) -> (server: String, tool: String)? {
        guard let match = name.wholeMatch(of: #/mcp__(.+?)__(.+)/#) else { return nil }
        return (String(match.1), String(match.2))
    }

    /// The mark of a call, as `toolIcon` in `@adecore/agents-react` draws it; a tool nobody named gets the wrench.
    static func icon(_ name: String) -> String {
        switch name {
        case "Read", "NotebookRead": "eye"
        case "Edit", "MultiEdit", "Write", "NotebookEdit", "ApplyPatch": "square-pen"
        case "Bash", "PowerShell": "terminal"
        case "Grep": "search"
        case "Glob": "folder-search"
        case "WebFetch", "WebSearch": "globe"
        case "Task", "Agent": "bot"
        case "Skill": "zap"
        case "TodoWrite": "list-todo"
        case "Workflow": "workflow"
        case "ImageGeneration": "image"
        default: name.hasPrefix("mcp__") ? "hammer" : "wrench"
        }
    }

    static func mark(_ tool: ChatToolItem) -> ChatToolMark {
        RuimteCommandLook.run(of: tool) == nil ? .lucide(icon(tool.name)) : .ruimte
    }

    /// The mark of a run of calls: Ruimte's when the run is one look's, else what the first call's tool is about.
    static func groupMark(_ tools: [ChatToolItem]) -> ChatToolMark {
        lookLabel(tools) == nil ? .lucide(icon(tools.first?.name ?? "")) : .ruimte
    }

    /// The last twelve lines of a running call's output, in the colors set before them. Only the last 32,000
    /// characters are read, so a long run stays cheap to draw on every update.
    static func tail(_ tool: ChatToolItem) -> [ChatAnsiToken] {
        let output = String((tool.progress?.output ?? "").suffix(32_000))
        return ChatAnsi.parse(output, tailLines: 12).tokens
    }

    private static let fileChanges: Set<String> = ["Edit", "Write", "MultiEdit", "ApplyPatch"]

    /// Whether a call by this name writes to a file, which is what a mixed run of calls is named after.
    static func changesFiles(_ name: String) -> Bool { fileChanges.contains(name) }

    /// A file change that failed or was refused changed nothing: it counts as a call, never as an edit.
    private static func failedFileChange(_ tool: ChatToolItem) -> Bool {
        fileChanges.contains(tool.name) && tool.state == .error
    }

    private static let sentenceNames: Set<String> = [
        "Read", "NotebookEdit", "Bash", "PowerShell", "Grep", "Glob", "WebFetch", "WebSearch", "Task", "Agent", "Skill",
        "TodoWrite",
    ]

    /// Claude Code's two shells, which `TOOL_CATALOG` in ADE CORE marks `shell`.
    static func isShell(_ name: String) -> Bool { name == "Bash" || name == "PowerShell" }

    /// The name whose word a call shares, so two shells count as one kind, and so do the ways to search.
    private static func sentenceName(_ name: String) -> String {
        switch name {
        case "PowerShell": "Bash"
        case "Glob", "WebSearch": "Grep"
        case "Task": "Agent"
        default: name
        }
    }

    // The words of `agent-chat:group` in ADE CORE's English locale.
    private static func sentence(_ name: String, count: Int) -> String {
        switch name {
        case "background":
            String(localized: "\(count) in the background", comment: "Commands of a run of calls, lowercase")
        case "edited": String(localized: "\(count) files edited", comment: "What a run of calls did, lowercase")
        case "images": String(localized: "\(count) images")
        case "Read": String(localized: "\(count) files")
        case "NotebookEdit":
            String(localized: "\(count) notebooks edited", comment: "What a run of calls did, lowercase")
        case "Bash": String(localized: "\(count) commands", comment: "What a run of calls did, lowercase")
        case "Grep": String(localized: "\(count) searches", comment: "What a run of calls did, lowercase")
        case "WebFetch": String(localized: "\(count) pages")
        case "Agent": String(localized: "\(count) sub-agents")
        case "Skill": String(localized: "\(count) skills")
        case "TodoWrite": String(localized: "\(count) plan updates", comment: "What a run of calls did, lowercase")
        default: String(localized: "\(count) tools", comment: "Calls of a run without a word of their own, lowercase")
        }
    }

    /// How many calls of a run failed, said apart from the run's line in the error tone; nil when none did.
    static func groupFailures(_ tools: [ChatToolItem]) -> String? {
        let failed = tools.filter(Self.failed).count
        return failed == 0 ? nil : String(localized: "\(failed) failed")
    }

    /// Whether a call only started a command that goes on in the background, so its own end says nothing of the
    /// command's.
    static func inBackground(_ tool: ChatToolItem) -> Bool { tool.input["run_in_background"] == .bool(true) }

    private static let imageSuffixes: Set<String> = ["png", "jpg", "jpeg", "gif", "webp", "svg"]

    /// The path of the picture a call read; nil for any other call.
    static func readImagePath(_ tool: ChatToolItem) -> String? {
        guard tool.name == "Read" || tool.name == "NotebookRead", let path = tool.input["file_path"]?.stringValue,
            let dot = path.lastIndex(of: "."), imageSuffixes.contains(path[path.index(after: dot)...].lowercased())
        else { return nil }
        return path
    }

    /// The files a call changed; a patch names them in its changes alone, and a call that names none counts as one.
    private static func editedPaths(_ tool: ChatToolItem) -> [String] {
        if let path = tool.input["file_path"]?.stringValue { return [path] }
        guard let changes = tool.changes, !changes.isEmpty else { return [tool.id] }
        return changes.map(\.path)
    }

    /// The line of a run of calls, as `summarizeGroup` in `chat/logic/timeline.ts` writes it: counted per kind in the
    /// order the kinds first came, "4 files, 2 searches", with calls without a word of their own counted together at the
    /// end; or as using Ruimte when every call did. Files edited count as files rather than as calls.
    static func groupLabel(_ tools: [ChatToolItem]) -> ChatToolSentence {
        if let looked = lookLabel(tools) { return looked }
        var order: [String] = []
        var counts: [String: Int] = [:]
        var edited = Set<String>()
        var other = 0
        for tool in tools {
            let key: String
            if inBackground(tool) {
                key = "background"
            } else if let run = RuimteCommandLook.run(of: tool), run.mcp == nil, let group = run.groupKey {
                key = "look:\(group)"
            } else if failedFileChange(tool) {
                other += 1
                continue
            } else if fileChanges.contains(tool.name) {
                edited.formUnion(editedPaths(tool))
                key = "edited"
            } else if readImagePath(tool) != nil {
                key = "images"
            } else if sentenceNames.contains(tool.name) {
                key = sentenceName(tool.name)
            } else {
                other += 1
                continue
            }
            if counts[key] == nil { order.append(key) }
            counts[key, default: 0] += 1
        }
        var branded = false
        var parts = order.map { key in
            let count = key == "edited" ? edited.count : counts[key] ?? 0
            guard key.hasPrefix("look:") else { return sentence(key, count: count) }
            branded = true
            return usedRuimte(String(key.dropFirst(5)), count: count).text
        }
        if other > 0 { parts.append(sentence("", count: other)) }
        return ChatToolSentence(text: parts.joined(separator: ", "), branded: branded)
    }

    /// Ruimte's command and its MCP server are two looks on the desktop, which never call a run of both one look's.
    private static func lookKey(_ run: RuimteCommandRun) -> String { run.mcp == nil ? "command" : "tool" }

    /// A run whose calls are all runs of one look: named after the part they share, else after Ruimte alone.
    private static func lookLabel(_ tools: [ChatToolItem]) -> ChatToolSentence? {
        let runs = tools.map(RuimteCommandLook.run(of:))
        guard let first = runs.first, let first,
            runs.allSatisfy({ $0.map { lookKey($0) == lookKey(first) } == true })
        else { return nil }
        if let key = first.groupKey, runs.allSatisfy({ $0?.groupKey == key }) {
            return usedRuimte(key, count: tools.count)
        }
        return ChatToolSentence(text: String(localized: "Used Ruimte \(tools.count) times"), branded: true)
    }

    private static func usedRuimte(_ name: String, count: Int) -> ChatToolSentence {
        ChatToolSentence(
            text: String(
                localized: "Used Ruimte \(name) \(count) times", comment: "%@ is the name of a part of Ruimte"),
            branded: true)
    }
}

enum ChatToolMark: Equatable {
    case lucide(String)
    case ruimte
}

/// A sentence about calls; one that names Ruimte draws its name in bold, as the desktop does.
struct ChatToolSentence: Equatable {
    let text: String
    var branded = false

    var attributed: AttributedString {
        branded ? RuimteCommandLook.emphasizingBrand(text) : AttributedString(text)
    }
}
