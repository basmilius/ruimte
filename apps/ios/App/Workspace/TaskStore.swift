import Observation
import RuimtePulsar
import RuimteTransport
import SwiftUI

/// Tracks task updates for projects open on this device and reloads each project on open.
@MainActor @Observable
final class TaskStore {
    private(set) var tasks: [String: AgentTask] = [:] {
        didSet { byChild = Self.newest(tasks.values) }
    }
    /// The tasks heard of on this connection. One from before it may have gone to another agent meanwhile, so it says
    /// nothing of a row until the machine names it again.
    private(set) var heard: [String: AgentTask] = [:]
    /// The newest task each node was opened with, since a node given a task twice shows the one it works on now.
    private(set) var byChild: [String: AgentTask] = [:]
    @ObservationIgnored private var projects: [String: Int] = [:]
    @ObservationIgnored private let client: any MachineRequesting
    @ObservationIgnored private lazy var live = LiveResource(
        client: client,
        events: [.apply(.taskChanged, as: TaskChangedEvent.self) { [weak self] in self?.put($0.task) }],
        connection: { [weak self] connected in if connected { self?.heard.removeAll() } },
        read: { [weak self] in await self?.askAll() })

    init(client: any MachineRequesting) { self.client = client }

    func start() { live.start() }

    func stop() {
        live.stop()
        projects.removeAll()
        tasks.removeAll()
        heard.removeAll()
    }

    func watch(_ projectID: String) {
        projects[projectID, default: 0] += 1
        if projects[projectID] == 1 && live.isStarted { Task { await ask(projectID) } }
    }

    func unwatch(_ projectID: String) {
        guard let count = projects[projectID] else { return }
        if count > 1 {
            projects[projectID] = count - 1
        } else {
            projects.removeValue(forKey: projectID)
        }
    }

    /// What one project answered; a task of that project it no longer lists is gone.
    func setProjectTasks(_ projectID: String, _ list: [AgentTask]) {
        func replaced(_ known: [String: AgentTask]) -> [String: AgentTask] {
            var next = known.filter { $0.value.projectId != projectID }
            for task in list { next[task.id] = task }
            return next
        }
        let (all, now) = (replaced(tasks), replaced(heard))
        if all != tasks { tasks = all }
        if now != heard { heard = now }
    }

    func put(_ task: AgentTask) {
        if tasks[task.id] != task { tasks[task.id] = task }
        if heard[task.id] != task { heard[task.id] = task }
    }

    /// The task of a row, nil while this connection has yet to hear of it.
    func task(_ id: String) -> AgentTask? { heard[id] }

    func childTask(_ childID: String) -> AgentTask? { byChild[childID] }

    private static func newest(_ tasks: some Sequence<AgentTask>) -> [String: AgentTask] {
        Dictionary(tasks.map { ($0.childId, $0) }) { $0.createdAt <= $1.createdAt ? $1 : $0 }
    }

    /// What the open tasks say of the agents that gave them. The rules are those of `taskHeld` and `nodeWork` in the
    /// desktop client.
    func delegated(_ attention: AttentionStore) -> DelegatedWork {
        DelegatedWork(
            tasks: tasks.values,
            busy: {
                attention.statuses[$0] == .running || attention.delegating.contains($0)
                    || attention.activity[$0]?.background.isEmpty == false
            },
            waits: { attention.needsYou($0) || attention.waits[$0] != nil },
            known: { attention.statuses[$0] != nil })
    }

    /// By parent id, the child of an open task that holds it still: one that waits on a person before one paused on a
    /// limit, the oldest task first, as the desktop's `childWaitOf` picks it. Read from the child's own state; the
    /// parent's status stays as its machine reports it.
    func waitingChildren(waits: (String) -> Bool) -> [String: WaitingChild] {
        let open = tasks.values.filter { $0.status == .open }.sorted { $0.createdAt < $1.createdAt }
        var result: [String: WaitingChild] = [:]
        for task in open where result[task.parentId]?.reason != .person {
            if waits(task.childId) {
                result[task.parentId] = WaitingChild(id: task.childId, title: task.title, reason: .person)
            } else if task.paused != nil && result[task.parentId] == nil {
                result[task.parentId] = WaitingChild(id: task.childId, title: task.title, reason: .limit)
            }
        }
        return result
    }

    private func askAll() async {
        let asks = projects.keys.map { projectID in Task { await ask(projectID) } }
        for ask in asks { await ask.value }
    }

    private func ask(_ projectID: String) async {
        guard
            let result = try? await client.request(
                .taskList, payload: .object(["projectId": .string(projectID), "brief": .bool(true)])
            )
            .decoded(as: TaskListResult.self),
            projects[projectID] != nil
        else { return }
        setProjectTasks(projectID, result.tasks)
    }

    /// Reads a task with its result, which the list of a project leaves out for one that is done.
    func readResult(_ id: String) async {
        guard let task = heard[id], task.status == .done, task.result == nil, client.machineAnswers(.taskRead),
            let answer = try? await client.request(.taskRead, payload: .object(["taskId": .string(id)])),
            let read = try? answer["task"]?.decoded(as: AgentTask.self)
        else { return }
        put(read)
    }
}

/// Which agents have a sub-agent that goes on with its task, and which only have ones that hold still. Nothing runs for
/// the second kind, so they show no work, but they have not finished either.
struct DelegatedWork: Equatable {
    /// Agents with a sub-agent that goes on.
    private(set) var working: Set<String> = []
    /// Agents whose sub-agents all hold still and that run nothing themselves.
    private(set) var held: Set<String> = []
    /// Of those, the ones a sub-agent asks a person something for.
    private(set) var asking: Set<String> = []
    /// Of those, the limit the others wait out.
    private(set) var stops: [String: NodeStop] = [:]

    init(
        tasks: some Sequence<AgentTask>, busy: (String) -> Bool, waits: (String) -> Bool, known: (String) -> Bool
    ) {
        let open = Dictionary(grouping: tasks.filter { $0.status == .open }.sorted { $0.createdAt < $1.createdAt }) {
            $0.parentId
        }

        // A sub-agent nobody heard from counts as going on. Only a direct one that asks is named beside its parent, so
        // one further down leaves the parent at work.
        func isHeld(_ task: AgentTask, below passed: Set<String>) -> Bool {
            if passed.contains(task.id) { return true }
            if busy(task.childId) { return false }
            let asks = waits(task.childId)
            if asks && !passed.isEmpty { return false }
            let own = open[task.childId] ?? []
            guard asks || task.paused != nil || (known(task.childId) && !own.isEmpty) else { return false }
            return own.allSatisfy { isHeld($0, below: passed.union([task.id])) }
        }

        func limit(of tasks: [AgentTask], below passed: Set<String>) -> AgentTaskPaused? {
            for task in tasks where !passed.contains(task.id) {
                if let paused = task.paused { return paused }
                if let below = limit(of: open[task.childId] ?? [], below: passed.union([task.id])) { return below }
            }
            return nil
        }

        for (parent, children) in open {
            guard children.allSatisfy({ isHeld($0, below: []) }) else {
                working.insert(parent)
                continue
            }
            guard !busy(parent), !waits(parent) else { continue }
            held.insert(parent)
            if children.contains(where: { waits($0.childId) }) {
                asking.insert(parent)
            } else if let paused = limit(of: children, below: []) {
                stops[parent] = .paused(overload: paused.kind == .overload, resetsAt: paused.until, resumeAt: nil)
            }
        }
    }
}

/// A child agent of an open task that holds its parent still, and why.
struct WaitingChild: Equatable, Hashable {
    enum Reason: Equatable, Hashable {
        /// A question or an approval of its own waits on a person.
        case person
        /// Its last turn stopped on a limit, which no answer of a person settles; the desktop shows it as paused and
        /// counts no wait for it.
        case limit
    }

    let id: String
    /// The task's title, which names the child where its parent stands.
    let title: String
    let reason: Reason
}

/// How a state of agent work looks wherever it is drawn: the sub-agent list, a task's mark and a subagent row.
enum AgentWorkLook {
    case running, done, failed, stopped

    /// A task that never settled is work in progress; the rest each have a look of their own.
    init(taskStatus: TaskStatus) {
        switch taskStatus {
        case .open: self = .running
        case .done: self = .done
        case .failed: self = .failed
        case .cancelled, .unknown: self = .stopped
        }
    }

    var color: Color { Color(uiColor: uiColor) }

    var uiColor: UIColor {
        switch self {
        case .running: MobileStyle.statusRunningColor
        case .done: MobileStyle.statusIdleColor
        case .failed: MobileStyle.statusErrorColor
        case .stopped: MobileStyle.faintColor
        }
    }
}

/// The mark a node wears when another agent opened it with a task. Nothing to press; the thread of the chat that gave
/// the task is where its result is read.
struct TaskMark: View {
    let task: AgentTask

    static func word(_ status: TaskStatus) -> String {
        switch status {
        case .open: String(localized: "working on it", comment: "Status of a task an agent gave")
        case .done: String(localized: "done", comment: "Status of a task an agent gave")
        case .failed: String(localized: "failed", comment: "Status of a task an agent gave")
        case .cancelled: String(localized: "canceled", comment: "Status of a task an agent gave")
        // A status of a newer machine, in its own word.
        case .unknown(let word): word
        }
    }

    var body: some View {
        let status = task.status
        let icon =
            switch status {
            case .open: "circle-dashed"
            case .done: "circle-check"
            case .failed: "circle-x"
            case .cancelled: "circle-slash"
            case .unknown: "circle"
            }
        Image(lucide: icon, size: 14)
            .foregroundStyle(AgentWorkLook(taskStatus: status).color)
            .accessibilityElement()
            .accessibilityLabel("Task: \(task.title), \(Self.word(status))")
    }
}
