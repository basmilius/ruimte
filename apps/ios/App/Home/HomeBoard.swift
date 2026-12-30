import Foundation
import RuimtePulsar

/// Something that waits on a person, as Home shows it: at the agent nobody else opened.
struct HomeWait: Identifiable, Equatable {
    /// What is answered, which may be a sub-agent.
    let entry: ProjectViewEntry
    /// The agent the card names.
    let root: ProjectViewEntry
    /// The task of the sub-agent that asks; nil where the agent asks itself.
    let asks: String?
    var id: String { entry.id }
}

/// The board as the first column of Home lists it, by the rules of `own-rows.ts` on the desktop. Each thing that waits
/// keeps a card of its own, so the count is the one of the board. Everywhere else a sub-agent has no row.
struct HomeBoard: Equatable {
    /// Read ones make room for later ones and go after a while; an unread one always stands there.
    private static let finishedLimit = 10
    private static let readStays: TimeInterval = 60 * 60

    let needsYou: [HomeWait]
    private let board: NowBoard
    private let roots: Set<String>
    private let finished: [ProjectViewEntry]

    /// `entries` are the agents the projects list, `task` the one an agent was opened with, and `away` the machines
    /// whose last answer says nothing about now.
    init(
        _ board: NowBoard, entries: [ProjectViewEntry], away: Set<String> = [], at date: Date,
        task: (ProjectViewTarget) -> AgentTask?
    ) {
        let known = Dictionary(entries.map { ($0.id, $0) }) { first, _ in first }
        func top(over entry: ProjectViewEntry) -> ProjectViewEntry {
            var passed: Set<String> = []
            var root = entry
            while passed.insert(root.id).inserted, let parent = task(root.target)?.parentId,
                let next = known[
                    ProjectViewTarget(
                        machineID: root.target.machineID, projectID: root.target.projectID, viewID: parent,
                        itemID: parent
                    ).id]
            {
                root = next
            }
            return root
        }
        self.board = board
        needsYou = board.needsYou.filter { !away.contains($0.target.machineID) }.map { entry in
            let root = top(over: entry)
            let asks = entry.waitingSubagent?.title ?? (root.id == entry.id ? nil : task(entry.target)?.title)
            return HomeWait(entry: entry, root: root, asks: asks)
        }
        let roots = Set(
            HomeSection.allCases.flatMap { $0.entries(in: board) }
                .filter { !away.contains($0.target.machineID) && top(over: $0).id == $0.id }.map(\.id))
        self.roots = roots
        // Counted after what has no row of its own went out.
        let ended = HomeSection.finished.entries(in: board).filter { roots.contains($0.id) }
        let since = (date.timeIntervalSince1970 - Self.readStays) * 1000
        finished = ended.enumerated().filter { index, entry in
            // A turn a person watched end is read before it ended.
            entry.unseen || (index < Self.finishedLimit && max(entry.finishedAt ?? 0, entry.readAt ?? 0) > since)
        }.map(\.element)
    }

    var isEmpty: Bool { needsYou.isEmpty && HomeSection.allCases.allSatisfy { entries(in: $0).isEmpty } }

    func entries(in section: HomeSection) -> [ProjectViewEntry] {
        section == .finished ? finished : section.entries(in: board).filter { roots.contains($0.id) }
    }
}
