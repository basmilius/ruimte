import Foundation
import RuimtePulsar

/// A view of a project, or a node on one of its canvases, named by where it stands. A page opened from Now, Search or
/// a notification keeps the project this way, so it never shows a view without one.
struct ProjectViewTarget: Hashable, Identifiable {
    let machineID: String
    let projectID: String
    /// The row in the project's list: the view itself, or the canvas a node stands on.
    let viewID: String
    let itemID: String
    var id: String { "\(machineID):\(projectID):\(itemID)" }
}

extension ProjectViewTarget {
    private static let launchPrefix = "launch:"

    /// Stands for a launch card of the project in the place of a node, and leads to the project's Launches.
    init(launch card: LaunchApproval, machineID: String) {
        let id = Self.launchPrefix + card.requestId
        self.init(machineID: machineID, projectID: card.projectId, viewID: id, itemID: id)
    }

    static func namesLaunch(_ itemID: String) -> Bool { itemID.hasPrefix(launchPrefix) }

    var isLaunch: Bool { Self.namesLaunch(itemID) }
}

/// What a view's page draws while its project opens: its row for the title and the bar, and the project's name.
struct ProjectViewPreview {
    let item: ProjectItem
    let projectName: String
}

/// What one machine's attention store holds, keyed by node id.
struct NowAttention: Equatable {
    var statuses: [String: AgentStatus] = [:]
    var unseen: Set<String> = []
    /// What each chat waits on, oldest first.
    var requests: [String: [NowRequest]] = [:]
    /// The cards that hold each chat.
    var cards: [String: [WaitingCard]] = [:]
    /// The CLI each waiting chat runs.
    var providers: [String: String] = [:]
    /// Nodes between turns that still have work out: sub-agents or a workflow of their CLI, or another agent that goes
    /// on with a task they gave it.
    var delegating: Set<String> = []
    /// By parent id, a child agent of an open task that waits on a person or stopped on a limit.
    var waitingChildren: [String: WaitingChild] = [:]
    /// What chats have going beside their turn.
    var activity: [String: ChatActivity] = [:]
    /// The CLI and account each chat runs on.
    var agents: [String: ChatAgentIdentity] = [:]
    /// When a session last stopped running, in epoch milliseconds.
    var finishedAt: [String: Double] = [:]
    /// When a person last read a session, in epoch milliseconds.
    var readAt: [String: Double] = [:]
    /// Chats whose last turn failed or stopped on a limit, and the ones whose sub-agents all wait out one.
    var stops: [String: NodeStop] = [:]
    /// Since when a node works without a word, in epoch milliseconds.
    var silentSince: [String: Double] = [:]
}

/// One machine as Now reads it: the open projects `project.sidebar` lists, and what its sessions are doing.
struct NowMachineInput {
    let machineID: String
    let machineName: String
    /// The entries of `project.sidebar`, each a summary with its views, or with null views when the file could not
    /// be read.
    let projects: [ProjectSidebarEntry]
    var attention = NowAttention()
    var snoozes: [String: Date] = [:]
    /// The CLIs whose denial carries a message to the agent (`denyReason` in `provider.list`).
    var denyReason: Set<String> = []
    /// The launch cards that stand under no chat.
    var launches: [LaunchApproval] = []
    /// What the cards on screen show, by `WaitingAsk.id` under the id of their view or node.
    var held: [String: String] = [:]
}

/// A view or node of an open project, with what Now and Search show of it.
struct ProjectViewEntry: Identifiable, Hashable {
    let target: ProjectViewTarget
    let machineName: String
    let projectName: String
    let title: String
    let kind: String
    let iconName: String
    var status: AgentStatus?
    var unseen = false
    var requests: [NowRequest] = []
    var cards: [WaitingCard] = []
    /// Its own turn ended, but work it started still runs; the desktop draws such a node working, in gray.
    var delegating = false
    /// A child agent it gave a task that waits on a person or on a limit; its own status stays as it is.
    var waitingChild: WaitingChild?
    /// The chat whose requests and cards it holds when that is not this one: a child that waits on a person while this
    /// one asks nothing itself, as the desktop's Needs you card shows what a hidden sub-agent asks.
    var asking: String?
    /// The design this is a later chat of. Such a chat is no view or node of its own and goes by the design's name.
    var designID: String?
    var snoozedUntil: Date?
    /// Whether a denial of this chat's approval can tell the agent why.
    var repliesWithMessage = false
    var activity = ChatActivity()
    /// When it last stopped running, in epoch milliseconds.
    var finishedAt: Double?
    /// When a person last read it, in epoch milliseconds.
    var readAt: Double?
    /// What its last turn stopped on.
    var stop: NodeStop?
    /// Since when it works without a word, in epoch milliseconds.
    var silentSince: Double?
    /// The run of a routine this stands for, whose chat no project lists.
    var run: RoutineRunPlace?
    /// A chat of Home a later question took the place of. It is answered on its card and opens nowhere, since Home keeps
    /// no conversations.
    var ofHome = false
    /// The tasks such a chat holds until a person says what to do with them.
    var heldTasks: HeldTasks?
    /// The CLI and account a chat runs on.
    var agent: ChatAgentIdentity?
    /// The image a view wears over `iconName`; nil for a node and a view without one.
    var artwork: ViewArtworkReference?
    var id: String { target.id }

    /// Whether it waits on a person through a child agent. A child that stands on Now itself already does, so the
    /// parent is not counted a second time; `waiting` holds `machineID:itemID` of what waits by its own status. A child
    /// paused on a limit waits on no answer, so its parent is no wait either.
    func waitsOnChild(besides waiting: Set<String>) -> Bool {
        guard status != .needsYou, let child = waitingChild, child.reason == .person else { return false }
        return !waiting.contains("\(target.machineID):\(child.id)")
    }

    /// Whether it waits on a person by its own status or through a child, snoozed or not.
    func waits(besides waiting: Set<String>) -> Bool { status == .needsYou || waitsOnChild(besides: waiting) }

    /// Whether an AI chat answers here: a chat, or the first one of a design, which goes by the kind of its view.
    var isChat: Bool { kind == "chat" || kind == "design" }

    var works: Bool { status == .running || delegating }

    /// Only commands, monitors or wakeups it left going between turns, which no agent works on.
    var onlyBackground: Bool {
        !works && (status == nil || status == .idle) && !activity.background.isEmpty
    }

    /// What works can be put aside before it asks, and a snooze that stands can always be ended. The machine snoozes a
    /// node of a project, which neither a launch card nor the run of a routine is.
    var canSnooze: Bool {
        guard !target.isLaunch, run == nil else { return false }
        return snoozedUntil != nil || works || waits(besides: [])
    }

    /// The one group it stands in, or nil at rest, by the desktop's `queueGroupOf` and `attentionGroupsOf`.
    func group(besides waiting: Set<String>) -> NowGroup? {
        if waits(besides: waiting) { return snoozedUntil == nil ? .needsYou : .snoozed }
        let worked = works || onlyBackground
        // A terminal, and a chat of an older machine, says no more than its status, so its error counts until somebody
        // looked.
        if stop?.hasFailed == true || (stop == nil && !worked && unseen && status == .error) { return .failed }
        if worked && silentSince != nil { return .silent }
        if stop != nil { return .paused }
        if worked { return .working }
        return unseen ? .finished : nil
    }

    /// The sub-agent that waits on a person while this one asks nothing itself.
    var waitingSubagent: WaitingChild? {
        guard status != .needsYou || asking != nil, waitingChild?.reason == .person else { return nil }
        return waitingChild
    }

    /// The chat a request on its card is answered in.
    var requestChatID: String { asking ?? target.itemID }

    /// Since when its oldest request or card waits, in epoch milliseconds; nil without one that says.
    var waitingSince: Double? { asks.map(\.createdAt).filter { $0 > 0 }.min() }

    /// Where it stands: its project, or that it is a run of one of its routines.
    var place: String {
        run == nil ? projectName : "\(String(localized: "Routine")) · \(projectName)"
    }

    /// The second line of a working row: where it stands, then what runs beside its turn where the machine says.
    /// The machine names no step of a turn itself, so a turn with nothing beside it reads as its place alone.
    var workingLine: String {
        var parts = [place]
        if activity.background.count == 1, let name = activity.background.first?.name, !name.isEmpty {
            parts.append(name)
        } else if !activity.background.isEmpty {
            parts.append(String(localized: "\(activity.background.count) in the background"))
        } else if delegating && status != .running && waitingChild?.reason == .limit {
            parts.append(String(localized: "Sub-agent paused", comment: "A child agent stopped on a usage limit"))
        } else if delegating && status != .running {
            parts.append(String(localized: "Waiting on delegated work"))
        }
        if activity.queued > 0 {
            parts.append(
                String(localized: "\(activity.queued) queued", comment: "Messages queued for a chat's next turn"))
        }
        return parts.joined(separator: " · ")
    }

    /// Since when the background work its working row names runs, in epoch milliseconds. Only that work carries its
    /// start; a turn does not, so a row without it shows no duration.
    var workingSince: Double? { activity.background.map(\.startedAt).filter { $0 > 0 }.min() }
}

/// The groups of Now, the most urgent first, with every agent in one of them.
enum NowGroup {
    case needsYou, failed, silent, paused, working, finished, snoozed

    var title: String {
        switch self {
        case .needsYou: String(localized: "Needs you")
        case .failed: String(localized: "Failed")
        case .silent: String(localized: "Silent", comment: "The agents that work without a word for a while")
        case .paused: String(localized: "Paused")
        case .working: String(localized: "Working")
        case .finished: String(localized: "Finished")
        case .snoozed: String(localized: "Snoozed")
        }
    }
}

/// The groups of Now, in the desktop's order: what waits on a person, failed, went silent, stands still on a limit,
/// works and ended, and what waits but was put aside.
struct NowBoard: Equatable {
    var needsYou: [ProjectViewEntry] = []
    /// Its last turn ended on an error, seen or not.
    var failed: [ProjectViewEntry] = []
    /// Works, but nothing was heard of it for a while.
    var silent: [ProjectViewEntry] = []
    /// Stands still on a limit, seen or not.
    var paused: [ProjectViewEntry] = []
    var working: [ProjectViewEntry] = []
    /// What ended unseen, which a project in the list of projects shows under it.
    var finished: [ProjectViewEntry] = []
    /// The sessions that stopped last, read or not, the latest first.
    var recentlyFinished: [ProjectViewEntry] = []
    /// Waiting nodes snoozed until a moment, the first to wake first.
    var snoozed: [ProjectViewEntry] = []

    var isEmpty: Bool {
        [needsYou, failed, silent, paused, working, finished, recentlyFinished, snoozed].allSatisfy(\.isEmpty)
    }

    /// Every agent at work, the silent ones first.
    var atWork: [ProjectViewEntry] { silent + working }

    static func build(_ machines: [NowMachineInput]) -> NowBoard {
        var board = NowBoard()
        let all = entries(machines)
        let waiting = Self.waiting(all)
        for entry in all { board.add(entry, besides: waiting) }
        board.needsYou += launches(machines)
        board.recentlyFinished.sort { ($0.finishedAt ?? 0) > ($1.finishedAt ?? 0) }
        board.snoozed.sort { ($0.snoozedUntil ?? .distantPast) < ($1.snoozedUntil ?? .distantPast) }
        return board
    }

    /// The board with the runs of routines among its groups, without those whose chat already stands on it.
    func adding(_ runs: [ProjectViewEntry]) -> NowBoard {
        var board = self
        let groups = [needsYou, failed, silent, paused, working, finished, snoozed]
        let shown = Set(groups.joined().map(\.id))
        for run in runs where !shown.contains(run.id) { board.add(run, besides: []) }
        return board
    }

    private mutating func add(_ entry: ProjectViewEntry, besides waiting: Set<String>) {
        let group = entry.group(besides: waiting)
        switch group {
        case .needsYou: needsYou.append(entry)
        case .failed: failed.append(entry)
        case .silent: silent.append(entry)
        case .paused: paused.append(entry)
        case .working: working.append(entry)
        case .snoozed: snoozed.append(entry)
        case .finished, nil:
            if group == .finished { finished.append(entry) }
            if entry.finishedAt != nil { recentlyFinished.append(entry) }
        }
    }

    /// The launches that wait for approval under no chat, each an entry of its own.
    private static func launches(_ machines: [NowMachineInput]) -> [ProjectViewEntry] {
        machines.flatMap { machine in
            machine.launches.map { card in
                let project = machine.projects.first { $0.summary.projectId == card.projectId }
                return ProjectViewEntry(
                    target: ProjectViewTarget(launch: card, machineID: machine.machineID),
                    machineName: machine.machineName, projectName: project.map { Self.projectName($0.summary) } ?? "",
                    title: VisibleText.of(card.name), kind: "launch", iconName: "rocket", status: .needsYou,
                    cards: [.proposal(.launch(card))])
            }
        }
        .sorted { ($0.waitingSince ?? 0) < ($1.waitingSince ?? 0) }
    }

    /// What waits by its own status, as the `machineID:itemID` that `waitsOnChild` compares with.
    static func waiting(_ entries: [ProjectViewEntry]) -> Set<String> {
        Set(entries.filter { $0.status == .needsYou }.map { "\($0.target.machineID):\($0.target.itemID)" })
    }

    /// What the app icon's badge counts, as push ledger keys. A finished turn counts only on a node a project lists: a
    /// hidden agent reports its status too, and nobody can open it to take the mark off. A wait counts wherever it is,
    /// since it ends with its answer and a routine's chat stands in no project.
    static func attentionKeys(_ machines: [NowMachineInput], entries: [ProjectViewEntry]) -> Set<String> {
        let finished = entries.filter(\.unseen).map { ($0.target.machineID, $0.target.itemID) }
        let waiting = machines.flatMap { machine in
            machine.attention.statuses
                .filter { $0.value == .needsYou && machine.snoozes[$0.key] == nil }
                .map { (machine.machineID, $0.key) }
        }
        return Set((finished + waiting).compactMap { try? PushReplayLedger.nodeKey(machineID: $0.0, nodeID: $0.1) })
    }

    /// Every view and session node of every open project, the project opened last first and each in its list order.
    static func entries(_ machines: [NowMachineInput]) -> [ProjectViewEntry] {
        let projects = machines.flatMap { machine in machine.projects.map { (machine, $0) } }
            .sorted { lhs, rhs in
                let left = lhs.1.summary.lastOpenedAt
                let right = rhs.1.summary.lastOpenedAt
                if left != right { return left > right }
                if lhs.0.machineName != rhs.0.machineName { return lhs.0.machineName < rhs.0.machineName }
                return lhs.1.summary.projectId < rhs.1.summary.projectId
            }
        var seen = Set<String>()
        var result: [ProjectViewEntry] = []
        for (machine, project) in projects {
            guard let views = project.views else { continue }
            let summary = project.summary
            let projectID = summary.projectId
            let projectName = Self.projectName(summary)
            for view in views where !view.isDivider {
                let viewID = view.id
                let rows = ([view.row] + view.nodes.map(\.row)).flatMap { [$0] + $0.laterChats }
                for row in rows {
                    let itemID = row.id
                    guard !itemID.isEmpty, seen.insert("\(machine.machineID):\(itemID)").inserted else { continue }
                    let kind = row.kind
                    let title = row.title
                    let child = machine.attention.waitingChildren[itemID]
                    let own = machine.attention.requests[itemID] ?? []
                    let ownCards = machine.attention.cards[itemID] ?? []
                    let asking = Self.asking(child, asksItself: !own.isEmpty || !ownCards.isEmpty, itemID, machine)
                    result.append(
                        ProjectViewEntry(
                            target: ProjectViewTarget(
                                machineID: machine.machineID, projectID: projectID, viewID: viewID, itemID: itemID),
                            machineName: machine.machineName, projectName: projectName,
                            title: title.isEmpty ? ProjectKinds.label(kind) : title, kind: kind,
                            iconName: WorkspaceViewIcon.name(kind: row.design ? "design" : kind, chosen: row.icon),
                            status: machine.attention.statuses[itemID],
                            unseen: machine.attention.unseen.contains(itemID),
                            requests: asking.flatMap { machine.attention.requests[$0] } ?? own,
                            cards: asking.flatMap { machine.attention.cards[$0] } ?? ownCards,
                            delegating: Self.delegates(machine.attention, itemID),
                            waitingChild: child,
                            asking: asking,
                            designID: row.designID,
                            snoozedUntil: machine.snoozes[itemID],
                            repliesWithMessage: machine.attention.providers[asking ?? itemID].map {
                                machine.denyReason.contains($0)
                            } ?? false,
                            activity: machine.attention.activity[itemID] ?? ChatActivity(),
                            finishedAt: machine.attention.finishedAt[itemID],
                            readAt: machine.attention.readAt[itemID],
                            stop: machine.attention.stops[itemID],
                            silentSince: machine.attention.silentSince[itemID],
                            agent: machine.attention.agents[itemID],
                            artwork: ViewArtworkPlace(machineID: machine.machineID, projectID: projectID)
                                .reference(viewID: row.designID ?? itemID, image: row.image)))
                }
            }
        }
        return result
    }

    /// The hidden child whose request stands on the card of its parent: while the parent asks nothing itself, and until
    /// it is settled once a card shows it.
    private static func asking(
        _ child: WaitingChild?, asksItself: Bool, _ itemID: String, _ machine: NowMachineInput
    ) -> String? {
        guard let child, child.reason == .person else { return nil }
        guard asksItself else { return child.id }
        guard let held = machine.held[itemID] else { return nil }
        let asks =
            (machine.attention.requests[child.id] ?? []).map(WaitingAsk.request)
            + (machine.attention.cards[child.id] ?? []).map(WaitingAsk.card)
        return asks.contains { $0.id == held } ? child.id : nil
    }

    /// Waiting on a person outranks the work a node left running, as on the desktop, and so does an error.
    private static func delegates(_ attention: NowAttention, _ id: String) -> Bool {
        let status = attention.statuses[id]
        return (status == nil || status == .idle) && attention.delegating.contains(id)
    }

    /// The project and list row that hold a node, from a machine's `project.sidebar` entries.
    static func locate(_ itemID: String, machineID: String, in projects: [ProjectSidebarEntry]) -> ProjectViewTarget? {
        guard !itemID.isEmpty else { return nil }
        for project in projects {
            guard let views = project.views else { continue }
            for view in views where view.holder(of: itemID) != nil {
                return ProjectViewTarget(
                    machineID: machineID, projectID: project.summary.projectId, viewID: view.id, itemID: itemID)
            }
        }
        return nil
    }

    /// The row a target opens and its project's name, as the machine's `project.sidebar` entries last told them.
    static func preview(_ target: ProjectViewTarget, in projects: [ProjectSidebarEntry]) -> ProjectViewPreview? {
        guard
            let project = projects.first(where: { $0.summary.projectId == target.projectID }),
            let view = project.views?.first(where: { $0.id == target.viewID })
        else { return nil }
        guard let holder = view.holder(of: target.itemID) else { return nil }
        let item = view.nodes.first { $0.id == holder }.map(ProjectItem.init) ?? ProjectItem(view)
        return ProjectViewPreview(item: item, projectName: projectName(project.summary))
    }

    static func projectName(_ summary: ProjectSummary) -> String {
        summary.isChats
            ? String(localized: "Chats", comment: "Name of the project that holds the chats outside any project")
            : summary.name
    }
}

/// What Now and Search show of a row in a project's list: a view, or a node on one of its canvases.
struct ProjectSidebarRow {
    let id: String
    let kind: String
    let title: String
    /// The symbol a person picked for a view; a node has none.
    let icon: String?
    /// The image a person gave a view; a node has none.
    var image: ViewImage?
    /// The later chats of a design, whose first chat goes by the design's own id.
    var chats: [String] = []
    /// The design a later chat belongs to.
    var designID: String?
    /// A design or a chat of one, whose row wears the icon of the design.
    var design = false

    var laterChats: [ProjectSidebarRow] {
        chats.map {
            ProjectSidebarRow(
                id: $0, kind: "chat", title: title, icon: icon, image: image, designID: id, design: true)
        }
    }
}

extension ProjectSidebarView {
    /// The view or node that `id` opens in: itself, or the design a later chat belongs to.
    func holder(of id: String) -> String? {
        if self.id == id || itself?.chats?.contains(id) == true { return self.id }
        return nodes.first { $0.id == id || $0.chats?.contains(id) == true }?.id
    }

    var isDivider: Bool { ProjectKinds.isDivider(kind.rawValue) }

    var row: ProjectSidebarRow {
        ProjectSidebarRow(
            id: id, kind: design == true ? "design" : kind.rawValue, title: name, icon: icon?.value,
            image: image.map(ViewImage.init), chats: itself?.chats ?? [], design: design == true)
    }
}

extension ProjectSidebarNode {
    var row: ProjectSidebarRow {
        // Only a design lists its later chats, also when it has none.
        ProjectSidebarRow(
            id: id, kind: kind.rawValue, title: title, icon: nil, chats: chats ?? [], design: chats != nil)
    }
}
