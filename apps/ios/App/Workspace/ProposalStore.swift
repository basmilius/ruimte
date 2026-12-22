import Observation
import RuimtePulsar
import RuimteTransport

/// The cards in which an agent asks a person what only a person decides: a chat in Chats that would become a
/// project, a change to a hostname of the machine's tunnel, a merge that runs the repository's hooks, a launch that waits
/// for approval, and a secret.
/// The machine tells every connection the whole list of each whenever it changes, so one read per connection is
/// enough once it succeeds.
@MainActor @Observable
final class ProposalStore {
    private(set) var projects: [ProjectProposal] = []
    private(set) var tunnels: [TunnelProposal] = []
    private(set) var merges: [MergeProposal] = []
    /// Of the projects this phone has open, those that belong to a project and to no chat included.
    private(set) var launches: [LaunchApproval] = []
    /// The cards carry no value: a typed secret lives only in its card's view until it is sent.
    private(set) var secrets: [SecretRequest] = []
    /// The lists whose last read failed. With the link up nothing reads them again until a chat shows its cards.
    private(set) var unread: Set<WireRequest> = []
    @ObservationIgnored private let client: any MachineRequesting
    @ObservationIgnored private lazy var live = LiveResource(
        client: client,
        events: [
            .apply(.chatProposals, as: ProjectProposals.self) { [weak self] in self?.setProjects($0.proposals) },
            .apply(.tunnelProposals, as: TunnelProposals.self) { [weak self] in self?.setTunnels($0) },
            .apply(.gitMergeProposals, as: MergeProposals.self) { [weak self] in self?.setMerges($0) },
            .apply(.launchApprovals, as: LaunchApprovals.self) { [weak self] in self?.setLaunches($0) },
            .apply(.secretRequests, as: SecretRequests.self) { [weak self] in self?.setSecrets($0) },
        ],
        read: { [weak self] in await self?.read() })

    init(client: any MachineRequesting) { self.client = client }

    func start() { live.start() }

    func stop() {
        live.stop()
        projects = []
        tunnels = []
        merges = []
        launches = []
        secrets = []
        unread = []
    }

    /// Reads again what the last read missed, for a chat that shows its cards now. Each missed list is asked on its own,
    /// since a refresh would join a read still waiting on the other list and ask nothing new.
    func readAgainIfFailed() async {
        if unread.contains(.chatProposals), let result = await read(.chatProposals, as: ProjectProposals.self) {
            setProjects(result.proposals)
        }
        if unread.contains(.tunnelProposals), let result = await read(.tunnelProposals, as: TunnelProposals.self) {
            setTunnels(result)
        }
        if unread.contains(.gitMergeProposals), let result = await read(.gitMergeProposals, as: MergeProposals.self) {
            setMerges(result)
        }
        if unread.contains(.launchApprovals), let result = await read(.launchApprovals, as: LaunchApprovals.self) {
            setLaunches(result)
        }
        if unread.contains(.secretRequests), let result = await read(.secretRequests, as: SecretRequests.self) {
            setSecrets(result)
        }
    }

    /// The secret cards of one chat, the oldest first. A card belongs to the chat whose node asked.
    func secretCards(for chatID: String) -> [SecretRequest] {
        secrets.filter { $0.nodeId == chatID }.sorted { $0.createdAt < $1.createdAt }
    }

    /// The cards of one chat, the oldest first.
    func cards(for chatID: String) -> [ChatProposal] {
        let project = projects.filter { $0.chatId == chatID }.map(ChatProposal.project)
        let tunnel = tunnels.filter { $0.chatId == chatID }.compactMap(ChatProposal.init(tunnel:))
        let merge = merges.filter { $0.chatId == chatID }.compactMap(ChatProposal.init(merge:))
        let launch = launches.filter { $0.chatId == chatID }.map(ChatProposal.launch)
        return (project + tunnel + merge + launch).sorted { $0.createdAt < $1.createdAt }
    }

    func setProjects(_ list: [ProjectProposal]) {
        unread.remove(.chatProposals)
        if list != projects { projects = list }
    }

    /// A card this app cannot read stays out alone, so it never blanks the others.
    func setTunnels(_ list: TunnelProposals) {
        unread.remove(.tunnelProposals)
        let next = (list.proposals.arrayValue ?? []).compactMap { try? $0.decoded(as: TunnelProposal.self) }
        if next != tunnels { tunnels = next }
    }

    /// A card this app cannot read stays out alone, as a tunnel card does.
    func setMerges(_ list: MergeProposals) {
        unread.remove(.gitMergeProposals)
        let next = (list.proposals.arrayValue ?? []).compactMap { try? $0.decoded(as: MergeProposal.self) }
        if next != merges { merges = next }
    }

    func setLaunches(_ list: LaunchApprovals) {
        unread.remove(.launchApprovals)
        if list.cards != launches { launches = list.cards }
    }

    /// The launch cards of a project that stand under no chat, which its Launches page shows.
    func launchCards(ofProject projectID: String) -> [LaunchApproval] {
        launches.filter { $0.projectId == projectID && $0.chatId == nil }
    }

    /// A card this app cannot read stays out alone, as a tunnel card does.
    func setSecrets(_ list: SecretRequests) {
        unread.remove(.secretRequests)
        let next = (list.requests.arrayValue ?? []).compactMap { try? $0.decoded(as: SecretRequest.self) }
        if next != secrets { secrets = next }
    }

    private func read() async {
        let machine = client as? MachineFeatures
        if machine?.answers(.chatProposals) == true,
            let result = await read(.chatProposals, as: ProjectProposals.self)
        {
            setProjects(result.proposals)
        }
        if machine?.answers(.tunnelProposals) == true,
            let result = await read(.tunnelProposals, as: TunnelProposals.self)
        {
            setTunnels(result)
        }
        if machine?.answers(.gitMergeProposals) == true,
            let result = await read(.gitMergeProposals, as: MergeProposals.self)
        {
            setMerges(result)
        }
        if machine?.answers(.launchApprovals) == true,
            let result = await read(.launchApprovals, as: LaunchApprovals.self)
        {
            setLaunches(result)
        }
        if machine?.answers(.secretRequests) == true,
            let result = await read(.secretRequests, as: SecretRequests.self)
        {
            setSecrets(result)
        }
    }

    private func read<List: Decodable>(_ request: WireRequest, as type: List.Type) async -> List? {
        let result = try? await client.request(request).decoded(as: type)
        guard live.isStarted else { return nil }
        if result == nil { unread.insert(request) }
        return result
    }
}
