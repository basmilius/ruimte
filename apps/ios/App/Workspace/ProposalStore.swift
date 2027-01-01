import Observation
import RuimtePulsar
import RuimteTransport

/// The cards in which an agent asks a person what only a person decides. The machine tells every connection the whole
/// list of each kind whenever it changes, so one read per connection is enough once it succeeds.
@MainActor @Observable
final class ProposalStore {
    private(set) var projects: [ProjectProposal] = []
    private(set) var tunnels: [TunnelProposal] = []
    private(set) var merges: [MergeProposal] = []
    /// Of every project of the machine, those that belong to a project and to no chat included.
    private(set) var launches: [LaunchApproval] = []
    /// The apps agents want to operate, of chats and terminals alike.
    private(set) var apps: [ComputerApproval] = []
    /// The chats whose browser wants to reach public addresses.
    private(set) var browsers: [BrowserRunApproval] = []
    /// The cards carry no value: a typed secret lives only in its card's view until it is sent.
    private(set) var secrets: [SecretRequest] = []
    /// The lists whose last read failed. With the link up nothing reads them again until a chat shows its cards or
    /// Home reads its projects.
    private(set) var unread: Set<WireRequest> = []
    /// What a person answered or sends from this phone, so a card answered in the chat leaves Home too.
    let proposalAnswers = ChatProposalAnswers()
    let secretAnswers = ChatSecretAnswers()
    @ObservationIgnored private let client: any MachineRequesting
    @ObservationIgnored private lazy var live = LiveResource(
        client: client,
        events: [
            .apply(.chatProposals, as: ProjectProposals.self) { [weak self] in self?.setProjects($0.proposals) },
            .apply(.tunnelProposals, as: TunnelProposals.self) { [weak self] in self?.setTunnels($0) },
            .apply(.gitMergeProposals, as: MergeProposals.self) { [weak self] in self?.setMerges($0) },
            .apply(.launchApprovals, as: LaunchApprovals.self) { [weak self] in self?.setLaunches($0) },
            .apply(.secretRequests, as: SecretRequests.self) { [weak self] in self?.setSecrets($0) },
            .apply(.computerApprovals, as: ComputerApprovals.self) { [weak self] in self?.setApps($0) },
            .apply(.browserRunStatus, as: BrowserRunStatus.self) { [weak self] in self?.setBrowsers($0) },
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
        apps = []
        browsers = []
        secrets = []
        unread = []
        updateProposals()
        secretAnswers.update([])
    }

    /// Reads again what the last read missed, for a chat or Home that shows its cards now. Each missed list is asked on its own,
    /// since a refresh would join a read still waiting on the other list and ask nothing new.
    func readAgainIfFailed() async {
        await readLists { unread.contains($0) }
    }

    /// The secret cards of one chat, the oldest first. A card belongs to the chat whose node asked.
    func secretCards(for chatID: String) -> [SecretRequest] {
        secretAnswers.cards.filter { $0.nodeId == chatID }.sorted { $0.createdAt < $1.createdAt }
    }

    /// The cards of one chat, the oldest first.
    func cards(for chatID: String) -> [ChatProposal] {
        proposalAnswers.cards.filter { $0.chatID == chatID }.sorted { $0.createdAt < $1.createdAt }
    }

    /// Every card that stands and was not answered here, for Home.
    var waiting: [WaitingCard] {
        proposalAnswers.cards.map(WaitingCard.proposal) + secretAnswers.cards.map(WaitingCard.secret)
    }

    /// The launch cards that stand under no chat.
    var launchCards: [LaunchApproval] {
        proposalAnswers.cards.compactMap { card in
            if case .launch(let approval) = card, approval.chatId == nil { approval } else { nil }
        }
    }

    private func updateProposals() {
        proposalAnswers.update(
            projects.map(ChatProposal.project) + tunnels.compactMap(ChatProposal.init(tunnel:))
                + merges.compactMap(ChatProposal.init(merge:)) + launches.map(ChatProposal.launch)
                + apps.map(ChatProposal.computer) + browsers.map(ChatProposal.browser))
    }

    func setProjects(_ list: [ProjectProposal]) {
        unread.remove(.chatProposals)
        guard list != projects else { return }
        projects = list
        updateProposals()
    }

    /// A card this app cannot read stays out alone, so it never blanks the others.
    func setTunnels(_ list: TunnelProposals) {
        unread.remove(.tunnelProposals)
        let next = (list.proposals.arrayValue ?? []).compactMap { try? $0.decoded(as: TunnelProposal.self) }
        guard next != tunnels else { return }
        tunnels = next
        updateProposals()
    }

    /// A card this app cannot read stays out alone, as a tunnel card does.
    func setMerges(_ list: MergeProposals) {
        unread.remove(.gitMergeProposals)
        let next = (list.proposals.arrayValue ?? []).compactMap { try? $0.decoded(as: MergeProposal.self) }
        guard next != merges else { return }
        merges = next
        updateProposals()
    }

    func setLaunches(_ list: LaunchApprovals) {
        unread.remove(.launchApprovals)
        guard list.cards != launches else { return }
        launches = list.cards
        updateProposals()
    }

    /// A card this app cannot read stays out alone, as a tunnel card does.
    func setApps(_ list: ComputerApprovals) {
        unread.remove(.computerApprovals)
        let next = (list.approvals.arrayValue ?? []).compactMap { try? $0.decoded(as: ComputerApproval.self) }
        guard next != apps else { return }
        apps = next
        updateProposals()
    }

    /// The cards come with the sessions, which change with every step, so most of these say nothing new.
    func setBrowsers(_ status: BrowserRunStatus) {
        unread.remove(.browserRunStatus)
        let next = (status.approvals.arrayValue ?? []).compactMap { try? $0.decoded(as: BrowserRunApproval.self) }
        guard next != browsers else { return }
        browsers = next
        updateProposals()
    }

    /// The launch cards of a project that stand under no chat, which its Launches page shows.
    func launchCards(ofProject projectID: String) -> [LaunchApproval] {
        launchCards.filter { $0.projectId == projectID }
    }

    /// A card this app cannot read stays out alone, as a tunnel card does.
    func setSecrets(_ list: SecretRequests) {
        unread.remove(.secretRequests)
        let next = (list.requests.arrayValue ?? []).compactMap { try? $0.decoded(as: SecretRequest.self) }
        guard next != secrets else { return }
        secrets = next
        secretAnswers.update(next)
    }

    private func read() async {
        await readLists { client.machineAnswers($0) }
    }

    private static let requests: [WireRequest] = [
        .chatProposals, .tunnelProposals, .gitMergeProposals, .launchApprovals, .computerApprovals, .browserRunStatus,
        .secretRequests,
    ]

    /// Asks for every wanted list at once and shows each as it comes, so a card waits on no other list.
    private func readLists(where wanted: (WireRequest) -> Bool) async {
        let wanted = Set(Self.requests.filter(wanted))
        async let projects: Void = read(.chatProposals, of: wanted, as: ProjectProposals.self) {
            setProjects($0.proposals)
        }
        async let tunnels: Void = read(.tunnelProposals, of: wanted, as: TunnelProposals.self) { setTunnels($0) }
        async let merges: Void = read(.gitMergeProposals, of: wanted, as: MergeProposals.self) { setMerges($0) }
        async let launches: Void = read(.launchApprovals, of: wanted, as: LaunchApprovals.self) { setLaunches($0) }
        async let apps: Void = read(.computerApprovals, of: wanted, as: ComputerApprovals.self) { setApps($0) }
        async let browsers: Void = read(.browserRunStatus, of: wanted, as: BrowserRunStatus.self) { setBrowsers($0) }
        async let secrets: Void = read(.secretRequests, of: wanted, as: SecretRequests.self) { setSecrets($0) }
        _ = await (projects, tunnels, merges, launches, apps, browsers, secrets)
    }

    private func read<List: Decodable>(
        _ request: WireRequest, of wanted: Set<WireRequest>, as type: List.Type, show: @MainActor (List) -> Void
    ) async {
        guard wanted.contains(request) else { return }
        let result = try? await client.request(request).decoded(as: type)
        guard live.isStarted else { return }
        guard let result else {
            unread.insert(request)
            return
        }
        show(result)
    }
}
