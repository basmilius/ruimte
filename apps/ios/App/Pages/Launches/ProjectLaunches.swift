import Foundation
import Observation
import RuimtePulsar
import RuimteTransport

enum LaunchSaveFailure: Error, Equatable {
    case conflict
    case failed(String)
}

enum LaunchesText {
    static func reason(_ error: any Error) -> String {
        switch error {
        case LaunchSaveFailure.conflict: String(localized: "The launches changed elsewhere.")
        case LaunchSaveFailure.failed(let reason): reason
        default: error.localizedDescription
        }
    }
}

/// The launches of one project with the state of each, and everything done to them from the phone. Every request
/// here speaks for a person, as the daemon reads any client's. A yes to the command, folder and variables the machine
/// showed answers the card of the held start; only a machine from before the cards gets a start with `approve`.
@MainActor @Observable final class ProjectLaunches {
    let client: any MachineRequesting
    let projectID: String
    let folder: String
    private(set) var document: LaunchBook?
    /// By launch id: what ran since the machine started.
    private(set) var statuses: [String: LaunchStatus] = [:]
    private(set) var repos: [GitRepo] = []
    private(set) var connected = false
    /// The launch cards of every project this phone has open; nil until the machine told them.
    private(set) var approvals: [LaunchApproval]?
    /// Why the launches could not be read, until a read works again.
    private var readProblem: String?
    private var actionProblem: String?
    /// Why the last action failed, else why the launches could not be read.
    var problem: String? {
        get { actionProblem ?? readProblem }
        set {
            actionProblem = newValue
            readProblem = nil
        }
    }
    var ask: LaunchAsk?
    // What changed while the link was down was pushed to nobody, so every link reads again.
    @ObservationIgnored private lazy var live = LiveResource(
        client: client,
        events: [
            .apply(.launchStatus, as: LaunchStatus.self) { [weak self] status in
                guard let self, status.projectId == projectID else { return }
                statuses[status.launchId] = status
            },
            .apply(.launchesChanged, as: LaunchesChanged.self) { [weak self] change in
                guard let self, change.projectId == projectID else { return }
                document = change.document
            },
            .apply(.launchApprovals, as: LaunchApprovals.self) { [weak self] in self?.approvals = $0.cards },
        ],
        connection: { [weak self] available in self?.connected = available },
        read: { [weak self] in await self?.load() })
    // A push from the list to a launch's output leaves one page before the next appears.
    @ObservationIgnored private lazy var viewers = LiveHolds(
        graceMilliseconds: 2_000, ended: { [weak self] in self?.stop() })

    init(client: any MachineRequesting, projectID: String, folder: String) {
        self.client = client
        self.projectID = projectID
        self.folder = folder
    }

    var views: [String: LaunchView] {
        guard let document else { return [:] }
        return LaunchLogic.views(document: document, statuses: statuses)
    }

    var sections: [LaunchSection] {
        LaunchLogic.sections(document?.launches ?? [], folder: folder, repos: repos)
    }

    var anyLive: Bool { statuses.values.contains(where: \.live) }

    /// The cards that stand under no chat; a chat's own card shows in that chat.
    var projectCards: [LaunchApproval] {
        (approvals ?? []).filter { $0.projectId == projectID && $0.chatId == nil }
    }

    private var hasCards: Bool { client.machineAnswers(.launchApprove) }

    func name(_ launchID: String) -> String { document?.launch(launchID)?.name ?? launchID }

    /// A page of the launches came on screen. The machine is followed until the last one went.
    func appear() {
        viewers.retain()
        start()
    }

    func disappear() { viewers.release() }

    func start() { live.start() }

    func stop() { live.stop() }

    func load() async {
        do {
            document = try await readDocument()
            readProblem = nil
        } catch is CancellationError {
            return
        } catch {
            readProblem = error.localizedDescription
            return
        }
        do {
            let list = try await client.request(.launchList).decoded(as: LaunchListResult.self)
            let own = list.launches.filter { $0.projectId == projectID }
            statuses = Dictionary(own.map { ($0.launchId, $0) }, uniquingKeysWith: { _, last in last })
        } catch is CancellationError {
            return
        } catch {
            // Without the statuses every launch reads as not running.
            readProblem = error.localizedDescription
        }
        if hasCards { try? await loadApprovals() }
        // Without the repositories the launches list without headings.
        if let answer = try? await client.request(.gitRepos, payload: .object(["folder": .string(folder)]))
            .decoded(as: GitReposResult.self)
        {
            repos = answer.repos
        }
    }

    private func readDocument() async throws -> LaunchBook {
        try await client.request(.launchesRead, payload: .object(["projectId": .string(projectID)]))
            .decoded(as: LaunchBook.self)
    }

    private func loadApprovals() async throws {
        approvals = try await client.request(.launchApprovals).decoded(as: LaunchApprovals.self).cards
    }

    /// Starts a launch, or starts it again; what it has to ask a person first comes back as `ask`. `approve` is only
    /// ever true from the question that showed the person what it runs.
    func run(_ launchID: String, restart: Bool = false, approve: Bool = false, replace: Bool = false) async {
        var payload: [String: JSONValue] = ["projectId": .string(projectID), "launchId": .string(launchID)]
        if approve { payload["approve"] = .bool(true) }
        if replace { payload["replace"] = .bool(true) }
        do {
            let result = try await client.request(restart ? .launchRestart : .launchStart, payload: .object(payload))
                .decoded(as: LaunchStartResult.self)
            problem = nil
            await follow(result, launchID: launchID, restart: restart, approve: approve, replace: replace)
        } catch {
            problem = String(localized: "Could not launch \(name(launchID)): \(error.localizedDescription)")
        }
    }

    /// What a start came to that a person has to settle.
    private func follow(
        _ result: LaunchStartResult, launchID: String, restart: Bool, approve: Bool, replace: Bool
    ) async {
        switch result.outcome {
        case .held where !hasCards:
            ask = .held(launchID: launchID, restart: restart, held: result.held ?? [], replace: replace)
        case .held:
            // The machine tells the card before it answers the start, unless this phone does not follow the cards.
            if result.requestId != nil, approvals?.contains(where: { $0.requestId == result.requestId }) != true {
                do { try await loadApprovals() } catch {
                    ask = nil
                    problem = String(
                        localized: "Could not launch \(name(launchID)): \(error.localizedDescription)")
                    return
                }
            }
            if let card = approvals?.first(where: { $0.requestId == result.requestId }) {
                ask = .card(card)
            } else {
                ask = nil
                problem =
                    result.requestId == nil
                    ? String(
                        localized:
                            "Could not ask to launch \(name(launchID)). Too many approvals are waiting on this machine. Answer one first."
                    ) : String(localized: "Already answered or expired")
            }
        case .busy:
            if let busy = result.busy {
                ask = .busy(
                    launchID: launchID, restart: restart, holder: busy.launchId, port: Int(busy.port), approve: approve)
            } else {
                ask = nil
            }
        case .started:
            ask = nil
        }
    }

    /// The card as the machine has it now; nil once it is gone or was answered elsewhere.
    func current(_ card: LaunchApproval) -> LaunchApproval? {
        guard let approvals else { return card }
        return approvals.first { $0.requestId == card.requestId }
    }

    func approve(_ card: LaunchApproval) async {
        do {
            let result = try await client.request(.launchApprove, payload: card.answerPayload)
                .decoded(as: LaunchApproveResult.self)
            guard result.accepted else {
                problem = String(localized: "Already answered or expired")
                return
            }
            await approved(card, result: result)
        } catch {
            problem = String(localized: "Could not launch \(card.name): \(error.localizedDescription)")
        }
    }

    /// What the start after a yes came to: why it failed, or what it still asks, such as a port that is taken.
    func approved(_ card: LaunchApproval, result: LaunchApproveResult) async {
        problem = result.failed.map { String(localized: "Could not launch \(card.name): \($0)") }
        guard let start = result.start else { return }
        // A chat follows its card without the page of launches, and the port question names the launch that holds it.
        if document == nil, start.outcome == .busy { document = try? await readDocument() }
        await follow(start, launchID: card.launchId, restart: card.restart, approve: false, replace: false)
    }

    func decline(_ card: LaunchApproval) async {
        do {
            let result = try await client.request(.launchDecline, payload: card.answerPayload)
            problem = result["accepted"]?.boolValue == true ? nil : String(localized: "Already answered or expired")
        } catch {
            problem = error.localizedDescription
        }
    }

    func press(_ launch: LaunchEntry) async {
        await run(launch.id, restart: LaunchLogic.runs(launch, statuses: statuses))
    }

    /// `force` is SIGKILL at once, which only a person's Force stop asks for.
    func stop(_ launchID: String, force: Bool = false) async {
        var payload: [String: JSONValue] = ["projectId": .string(projectID), "launchId": .string(launchID)]
        if force { payload["force"] = .bool(true) }
        do {
            _ = try await client.request(.launchStop, payload: .object(payload))
            problem = nil
        } catch {
            problem = String(localized: "Could not stop \(name(launchID)): \(error.localizedDescription)")
        }
    }

    func stopAll() async {
        for status in statuses.values where status.live { await stop(status.launchId) }
    }

    /// Saves the whole list against the rev it was read at. A save by a person approves what it adds or changes.
    /// `imported` names the launches an import added, which a person has not approved yet.
    func save(_ launches: [JSONValue], baseRev: Int, imported: [String] = []) async throws {
        var payload: [String: JSONValue] = [
            "projectId": .string(projectID), "baseRev": .number(Double(baseRev)), "launches": .array(launches),
        ]
        if !imported.isEmpty { payload["imported"] = .array(imported.map { .string($0) }) }
        // No reload to merge onto: the list is the person's edit of a whole, so a conflict goes back to them.
        var rev = RevSave()
        switch await rev.send({ try await client.request(.launchesSave, payload: .object(payload)) }) {
        case .saved: return
        case .conflict: throw LaunchSaveFailure.conflict
        case .failed(let error): throw LaunchSaveFailure.failed(error.localizedDescription)
        }
    }

    func delete(_ launchID: String) async {
        guard let document else { return }
        let drafts = LaunchEditing.without(document.launches.map(LaunchEditing.draft(of:)), id: launchID)
        do {
            try await save(LaunchEditing.saved(drafts), baseRev: document.rev)
            problem = nil
        } catch LaunchSaveFailure.conflict {
            problem = String(localized: "The launches changed elsewhere. Look again before deleting.")
            await load()
        } catch {
            problem = String(localized: "Could not delete \(name(launchID)): \(LaunchesText.reason(error))")
        }
    }

    func detect() async -> [LaunchSuggestion]? {
        guard
            let result = try? await client.request(
                .launchesDetect,
                payload: .object(["projectId": .string(projectID), "sources": .array([.string("vscode-launch")])])
            ).decoded(as: LaunchesDetectResult.self)
        else { return nil }
        return result.suggestions
    }
}
