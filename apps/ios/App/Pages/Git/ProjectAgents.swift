import Foundation
import RuimtePulsar

/// A chat of the project, or a terminal an agent ran in, with where it works and how it stands. An agent another one
/// opened may stand in no view of the project; its title and its opener then come from its task.
struct ProjectAgent: Identifiable, Hashable {
    enum Kind { case chat, terminal }

    /// What it waits on a person for.
    enum Wait: Int {
        case approval, question, other

        init(kind: String?) {
            switch kind {
            case "approval": self = .approval
            case "question": self = .question
            // A request of a newer machine's kind still waits, on something this version cannot name.
            default: self = .other
            }
        }

        var label: String {
            switch self {
            case .approval: String(localized: "Asks for approval")
            case .question: String(localized: "Asks a question")
            case .other: String(localized: "Waits for you")
            }
        }
    }

    let id: String
    var title: String
    var kind = Kind.chat
    var provider: String?
    /// The folder it works in; nil for the project folder.
    var cwd: String?
    /// The node that opened it, for an agent that stands in no view.
    var openedBy: String?
    /// Whether the task a hidden agent was opened with is still open.
    var isAtWork = false
    /// Whether a person can still write to it: a terminal has no draft, and a hidden agent stopped with its opener is
    /// done.
    var takesWork = true
    var working = false
    var wait: Wait?
    /// A child it opened that waits on a person, which holds it still too.
    var waitingChild: String?
    /// Whether its CLI runs, in a turn or between two.
    var live = false
    var turns = 0
    /// When the task it was opened with settled, in epoch milliseconds.
    var settledAt: Double?

    var isHidden: Bool { openedBy != nil }

    func isIn(_ worktree: GitWorktree) -> Bool {
        if id == worktree.nodeId { return true }
        guard !worktree.isMissing, let cwd else { return false }
        return MachinePath(inferring: worktree.path).isBelow(cwd, root: worktree.path)
    }
}

enum ProjectAgents {
    /// Every agent of a project: the chats and terminals of its views first, in their order, then the hidden ones.
    @MainActor static func all(
        views: [StoredView], designs: [DesignPlace] = [], tasks: TaskStore, projectID: String,
        attention: AttentionStore, cards: Set<String> = []
    ) -> [ProjectAgent] {
        let placed = placed(views: views, designs: designs)
        let shown = Set(views.flatMap { [$0.id] + $0.nodes.map(\.id) } + placed.map(\.id))
        let hidden = tasks.byChild.values
            .filter { $0.projectId == projectID && $0.machine == nil && !shown.contains($0.childId) }
            .sorted { $0.createdAt < $1.createdAt }
            .compactMap { hiddenAgent($0, attention: attention) }
        let agents = placed + hidden
        let throughChild = tasks.waitingChildren { attention.needsYou($0) || attention.waits[$0] != nil }
        let delegating = attention.delegating.union(tasks.delegated(attention).working)

        return agents.compactMap { agent in
            var agent = agent
            agent.settledAt = tasks.childTask(agent.id)?.settledAt
            if agent.kind == .terminal {
                guard let session = attention.agent(inTerminal: agent.id) else { return nil }
                agent.provider = agent.provider ?? session.kind
                agent.live = attention.runningShells.contains(agent.id)
                agent.working = attention.statuses[agent.id] == .running
                if attention.needsYou(agent.id) {
                    agent.wait = firstWait(session.requests?.map(\.kind.rawValue))
                }
                return agent
            }
            let run = attention.runs[agent.id]
            agent.provider = agent.provider ?? run?.provider
            agent.turns = run?.turns ?? 0
            agent.live = run?.running ?? false
            if attention.needsYou(agent.id) {
                let requests = attention.waits[agent.id]?.requests.map(\.kind) ?? []
                agent.wait = requests.isEmpty && cards.contains(agent.id) ? .question : firstWait(requests)
            } else if let child = throughChild[agent.id], child.reason == .person {
                agent.waitingChild = child.id
            }
            let idle = attention.statuses[agent.id] == .idle
            let leftRunning = attention.activity[agent.id]?.background.isEmpty == false
            agent.working =
                attention.statuses[agent.id] == .running || idle && (delegating.contains(agent.id) || leftRunning)
            return agent
        }
    }

    /// Where a person writes to an agent: the agent itself, or the first one above it that takes work.
    static func writtenTo(_ id: String, among agents: [ProjectAgent]) -> ProjectAgent? {
        var next = agents.first { $0.id == id }
        var seen = Set<String>()
        while let agent = next, agent.kind == .terminal || !agent.takesWork {
            // A chain that comes back to itself ends.
            guard let opener = agent.openedBy, seen.insert(agent.id).inserted else { return nil }
            next = agents.first { $0.id == opener }
        }
        return next
    }

    private static func firstWait(_ kinds: [String]?) -> ProjectAgent.Wait {
        (kinds ?? []).map(ProjectAgent.Wait.init(kind:)).min { $0.rawValue < $1.rawValue } ?? .other
    }

    private static func placed(views: [StoredView], designs: [DesignPlace]) -> [ProjectAgent] {
        views.flatMap { view -> [ProjectAgent] in
            switch view {
            case .chat(let chat):
                return [
                    ProjectAgent(id: chat.id, title: chat.name, provider: chat.node.provider, cwd: chat.node.cwd)
                ]
            case .terminal(let terminal):
                return [
                    ProjectAgent(
                        id: terminal.id, title: terminal.name, kind: .terminal, provider: terminal.node.provider,
                        cwd: terminal.node.cwd)
                ]
            case .design:
                return chats(of: designs.first { $0.id == view.id })
            default:
                return view.nodes.flatMap { node -> [ProjectAgent] in
                    switch node.kind {
                    case .chat, .terminal:
                        return [
                            ProjectAgent(
                                id: node.id, title: node.title, kind: node.kind == .chat ? .chat : .terminal,
                                provider: node.provider, cwd: node.cwd)
                        ]
                    case .design: return chats(of: designs.first { $0.id == node.id })
                    default: return []
                    }
                }
            }
        }
    }

    private static func chats(of design: DesignPlace?) -> [ProjectAgent] {
        (design?.chats ?? []).map {
            ProjectAgent(
                id: $0.id, title: $0.name, provider: $0.node["provider"]?.stringValue,
                cwd: $0.node["cwd"]?.stringValue)
        }
    }

    /// Nil for one whose chat or terminal the machine no longer has.
    @MainActor private static func hiddenAgent(_ task: AgentTask, attention: AttentionStore) -> ProjectAgent? {
        if let run = attention.runs[task.childId] {
            return ProjectAgent(
                id: task.childId, title: task.title, provider: run.provider, cwd: run.cwd, openedBy: task.parentId,
                isAtWork: task.status == .open, takesWork: task.status != .cancelled)
        }
        guard attention.agent(inTerminal: task.childId) != nil else { return nil }
        return ProjectAgent(
            id: task.childId, title: task.title, kind: .terminal, openedBy: task.parentId, takesWork: false)
    }
}

extension MobileWorkspace {
    /// Every agent of the project with how it stands now.
    var agents: [ProjectAgent] {
        ProjectAgents.all(
            views: storedViews, designs: DesignPlace.all(in: views), tasks: session.tasks, projectID: projectID,
            attention: session.attention, cards: Set(session.proposals.waiting.compactMap(\.chatID)))
    }
}
