import Foundation
import Observation
import RuimtePulsar
import RuimteShared
import RuimteTransport

struct ProjectRowMarks: Equatable {
    /// The heaviest status of what the row holds: a canvas speaks for its nodes.
    var status: AgentStatus?
    /// Its own turn ended while work it started still runs.
    var delegating = false
    /// Nothing runs for it, and a sub-agent waits on a person.
    var childAsks = false
    var unseen = false
    /// A chat with something typed on this phone and never sent.
    var draft = false
    /// The machine warns about the processes of this row.
    var warning = false
    /// It lives in the file a team commits.
    var shared = false
    var snoozedUntil: Date?
    /// Between turns, only commands or monitors it left running, which wake it once they end.
    var background: ProjectBackground?
    /// What the last turn of its chat stopped on.
    var stop: NodeStop?
    /// Works, but nothing was heard of it for a while.
    var silent = false

    var needsYou: Bool { status == .needsYou && snoozedUntil == nil }
    var working: Bool { !needsYou && (status == .running || delegating) }
}

/// What a row between turns still runs, named by its oldest command, monitor or scheduled wakeup.
struct ProjectBackground: Equatable {
    var shell: Bool
    var description: String
    /// Only wakeups wait, which the row marks with a clock.
    var wakeupsOnly = false
    /// When the oldest, if it is a wakeup, fires; in epoch milliseconds.
    var wakesAt: Double?
}

struct ProjectMarkSources {
    var statuses: [String: AgentStatus] = [:]
    var unseen: Set<String> = []
    var delegating: Set<String> = []
    var childAsks: Set<String> = []
    /// What each chat runs in the background (`ChatInfo.background`).
    var background: [String: [ChatActivity.Background]] = [:]
    var drafts: Set<String> = []
    var warnings: Set<String> = []
    /// Since when a node works without a word, in epoch milliseconds.
    var silentSince: [String: Double] = [:]
    var stops: [String: NodeStop] = [:]
    var shared: Set<String> = []
    var snoozes: [String: Date] = [:]
    var waits: [String: ChatWait] = [:]
    /// Epoch milliseconds.
    var finishedAt: [String: Double] = [:]
    var runningShells: Set<String> = []
    /// The CLI each chat runs, as the machine reports it.
    var providers: [String: String] = [:]
}

/// What a long press on a row offers, in the order the menu holds it.
enum ProjectRowAction: Hashable {
    case rename, icon, settings, fork, snooze, stopTurn, delete
}

enum ProjectListLogic {
    private static let weight: [AgentStatus: Int] = [.needsYou: 3, .error: 2, .exited: 2, .running: 1, .idle: 0]

    /// The nodes a canvas lists under it. Groups, notes and drawings are frames and paper; the list is about what runs.
    static func nodes(of view: ProjectItem) -> [ProjectItem] {
        guard view.kind == "canvas" else { return [] }
        return view.nodes.filter { ProjectKinds.runs($0.kind) }
    }

    /// The state a row of the phone's project page stands in, whose time it shows, or nil for a row at rest. A
    /// terminal whose shell ended reads as an error too, which is no failure to time.
    static func tone(_ marks: ProjectRowMarks, kind: String) -> MobileTone? {
        if marks.needsYou { return .waiting }
        if marks.stop?.hasFailed == true { return .failed }
        if marks.silent && (marks.working || marks.background != nil) { return .silent }
        if marks.stop != nil { return .paused }
        if marks.working { return .working }
        if marks.childAsks { return .waiting }
        if kind == "chat" && marks.status == .error { return .error }
        return marks.unseen ? .done : nil
    }

    /// Since when a row stands as it does: waits on a person, works, or ended its turn.
    static func moment(of id: String, marks: ProjectRowMarks, sources: ProjectMarkSources, now: Date) -> Date? {
        if marks.needsYou, let since = sources.waits[id]?.requests.map(\.createdAt).filter({ $0 > 0 }).min() {
            return Date(timeIntervalSince1970: since / 1000)
        }
        if case .failed(let at) = marks.stop { return Date(timeIntervalSince1970: at / 1000) }
        if marks.silent, let since = sources.silentSince[id] { return Date(timeIntervalSince1970: since / 1000) }
        if marks.stop != nil { return nil }
        if marks.working { return now }
        if marks.childAsks { return nil }
        return sources.finishedAt[id].map { Date(timeIntervalSince1970: $0 / 1000) }
    }

    static func heaviest(_ statuses: [AgentStatus?]) -> AgentStatus? {
        statuses.compactMap { $0 }.max { weight[$0, default: 0] < weight[$1, default: 0] }
    }

    static func marks(view: ProjectItem, sources: ProjectMarkSources) -> ProjectRowMarks {
        let id = view.id
        let nodes = nodes(of: view)
        guard !nodes.isEmpty else {
            var marks = marks(node: view, sources: sources)
            marks.shared = sources.shared.contains(id)
            return marks
        }
        let ids = nodes.map(\.id)
        // A canvas keeps the draft dot and the snooze on the row of the node itself.
        let waking = ids.filter { sources.snoozes[$0] == nil }
        let stops = waking.compactMap { sources.stops[$0] }
        return ProjectRowMarks(
            status: heaviest(waking.map { sources.statuses[$0] }),
            delegating: ids.contains { sources.delegating.contains($0) },
            childAsks: waking.contains { sources.childAsks.contains($0) },
            unseen: ids.contains { sources.unseen.contains($0) },
            warning: sources.warnings.contains(id) || ids.contains { sources.warnings.contains($0) },
            shared: sources.shared.contains(id),
            background: waking.lazy.compactMap { background(of: $0, sources: sources) }.first,
            stop: stops.first(where: \.hasFailed) ?? stops.first,
            silent: waking.contains { sources.silentSince[$0] != nil })
    }

    static func marks(node: ProjectItem, sources: ProjectMarkSources) -> ProjectRowMarks {
        let id = node.id
        return ProjectRowMarks(
            status: sources.statuses[id], delegating: sources.delegating.contains(id),
            childAsks: sources.childAsks.contains(id),
            unseen: sources.unseen.contains(id),
            draft: node.kind == "chat" && sources.drafts.contains(id),
            warning: sources.warnings.contains(id), snoozedUntil: sources.snoozes[id],
            background: background(of: id, sources: sources), stop: sources.stops[id],
            silent: sources.silentSince[id] != nil)
    }

    static func backgroundLine(_ background: ProjectBackground, now: Date = .now) -> String {
        if let wakesAt = background.wakesAt {
            let moment = Format.moment(Date(timeIntervalSince1970: wakesAt / 1000), now: now)
            return "\(String(localized: "Scheduled wakeup")) · \(String(localized: "wakes at \(moment)"))"
        }
        return background.description.isEmpty
            ? String(localized: "A command it started still runs.")
            : String(
                localized: "\(background.description) still runs.",
                comment: "%@ is a command or monitor, such as Run the tests")
    }

    /// Only a chat between turns: a turn, sub-agents and a wait on a person each say more than a command left running.
    static func background(of id: String, sources: ProjectMarkSources) -> ProjectBackground? {
        guard sources.statuses[id] == .idle, !sources.delegating.contains(id),
            let tasks = sources.background[id], let oldest = tasks.min(by: { $0.startedAt < $1.startedAt })
        else { return nil }
        return ProjectBackground(
            shell: tasks.contains(where: \.shell), description: oldest.description,
            wakeupsOnly: tasks.allSatisfy { $0.wakesAt != nil }, wakesAt: oldest.wakesAt)
    }

    /// The actions a view offers; a node of a canvas only offers what acts on its session.
    static func actions(for item: ProjectItem, isView: Bool, status: AgentStatus?, canFork: Bool) -> [ProjectRowAction]
    {
        let kind = item.kind
        var actions: [ProjectRowAction] = []
        if isView && kind != "unknown" { actions += [.rename, .icon, .settings] }
        if kind == "chat" && canFork { actions.append(.fork) }
        if canSnooze(item) { actions.append(.snooze) }
        if kind == "chat" && status == .running { actions.append(.stopTurn) }
        if isView { actions.append(.delete) }
        return actions
    }

    /// Only what asks for a person itself. A canvas asks through its nodes, each with a snooze of its own.
    static func canSnooze(_ item: ProjectItem) -> Bool { item.kind == "chat" || item.kind == "terminal" }

    /// A view the list leaves out, as `isUnlistedView` in `packages/contracts` has it: a chat an extension draws or
    /// nobody wrote in yet, and a hidden chat or canvas (an inline edit, or the canvas another machine draws its nodes
    /// on). `emptyChatStays` keeps the empty chat that is open.
    static func isUnlisted(_ view: ProjectItem, emptyChatStays: Bool = false) -> Bool {
        let kind = view.kind
        guard kind == "chat" || kind == "canvas" else { return false }
        if view.hidden { return true }
        guard kind == "chat" else { return false }
        return view.drawnBy != nil || (view.empty && !emptyChatStays)
    }

    /// The CLI a chat runs: on a view it sits in its node, on a canvas node on the node itself.
    static func provider(of item: ProjectItem) -> String { item.provider ?? "" }

    static func chatIDs(_ views: [ProjectItem]) -> [String] {
        views.flatMap { [$0] + nodes(of: $0) }.filter { $0.kind == "chat" }.map(\.id)
    }
}

/// The part of a project's list that lives on this phone: which canvases are unfolded while the page shows, and which
/// chats hold a draft.
@MainActor @Observable
final class ProjectListState {
    private(set) var expanded: Set<String> = []
    private(set) var drafts: Set<String> = []

    func isExpanded(_ id: String) -> Bool { expanded.contains(id) }

    func toggle(_ id: String) {
        if expanded.contains(id) { expanded.remove(id) } else { expanded.insert(id) }
    }

    func readDrafts(machineID: String, chatIDs: [String]) {
        drafts = Set(
            chatIDs.filter { id in
                let saved = try? ChatDraftFiles(machineID: machineID, chatID: id).read()
                return DraftSync.of(machineID)?.holdsDraft(id, saved: saved) ?? (saved?.holdsMessage == true)
            })
    }
}
