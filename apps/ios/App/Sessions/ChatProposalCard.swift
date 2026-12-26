import Observation
import RuimtePulsar
import RuimteTransport
import SwiftUI

/// The changes a tunnel card names, as `TUNNEL_PROPOSAL_ACTIONS` in the contracts. The wire leaves the word open, so a
/// card of a newer machine with another word stays out, as on the desktop: it could not say what it asks.
enum TunnelChange: String {
    case add, on, off, edit, remove
}

/// How a merge card's merge comes together, as `MERGE_PROPOSAL_STRATEGIES` in the contracts. A card of a newer machine
/// with another word stays out, as on the desktop.
enum MergeStrategy: String {
    case merge, squash, rebase
}

/// A card in a chat where its agent asks the person something only a person decides.
enum ChatProposal: Equatable, Identifiable, ChatAnswerCard {
    case project(ProjectProposal)
    case tunnel(TunnelProposal, TunnelChange)
    case merge(MergeProposal, MergeStrategy)
    case launch(LaunchApproval)

    init?(tunnel proposal: TunnelProposal) {
        guard let change = TunnelChange(rawValue: proposal.action) else { return nil }
        self = .tunnel(proposal, change)
    }

    init?(merge proposal: MergeProposal) {
        guard let strategy = MergeStrategy(rawValue: proposal.strategy) else { return nil }
        self = .merge(proposal, strategy)
    }

    var id: String {
        switch self {
        case .project(let proposal): "project:\(proposal.proposalId)"
        case .tunnel(let proposal, _): "tunnel:\(proposal.proposalId)"
        case .merge(let proposal, _): "merge:\(proposal.proposalId)"
        case .launch(let approval): "launch:\(approval.requestId)"
        }
    }

    var createdAt: Double {
        switch self {
        case .project(let proposal): proposal.createdAt
        case .tunnel(let proposal, _): proposal.createdAt
        case .merge(let proposal, _): proposal.createdAt
        case .launch(let approval): approval.createdAt
        }
    }

    var heading: String {
        switch self {
        case .project:
            return String(localized: "This chat suggests a project")
        case .merge(let proposal, let strategy):
            let branch = proposal.branch
            let into = proposal.into
            switch strategy {
            case .merge: return String(localized: "Merge \(branch) into \(into)")
            case .squash: return String(localized: "Squash \(branch) into \(into)")
            case .rebase: return String(localized: "Rebase \(branch) onto \(into)")
            }
        case .tunnel(let proposal, let change):
            return Self.tunnelHeading(proposal, change: change)
        case .launch(let approval):
            return approval.heading
        }
    }

    private static func tunnelHeading(_ proposal: TunnelProposal, change: TunnelChange) -> String {
        let host = proposal.hostname
        let port = proposal.port.map(String.init) ?? ""
        switch change {
        case .add: return String(localized: "Add \(host) → port \(port)")
        case .on where proposal.kind == .mcp: return String(localized: "Turn on \(host) → Ruimte MCP")
        case .on: return String(localized: "Turn on \(host) → port \(port)")
        case .off: return String(localized: "Turn off \(host)")
        case .edit: return String(localized: "Point \(host) → port \(port)")
        case .remove: return String(localized: "Remove \(host)")
        }
    }

    var icon: String {
        switch self {
        case .project: "folder-plus"
        case .tunnel: "globe"
        case .merge: "git-merge"
        case .launch: "rocket"
        }
    }

    func label(_ answer: ChatProposalAnswer, sending: Bool) -> String {
        switch (self, answer) {
        case (.launch, .confirm) where sending: String(localized: "Approving…")
        case (.launch(let approval), .confirm): approval.confirmLabel
        case (.launch, .decline): String(localized: "Not now")
        case (_, .confirm): sending ? String(localized: "Confirming…") : String(localized: "Confirm")
        case (_, .decline): sending ? String(localized: "Declining…") : String(localized: "Decline")
        }
    }

    func request(_ answer: ChatProposalAnswer) -> (request: WireRequest, payload: JSONValue)? {
        switch (self, answer) {
        case (.project(let proposal), .decline):
            (.chatProposalDecline, .object(["proposalId": .string(proposal.proposalId)]))
        case (.project, .confirm):
            nil
        case (.tunnel(let proposal, _), .decline):
            (.tunnelProposalDecline, .object(["proposalId": .string(proposal.proposalId)]))
        case (.tunnel(let proposal, _), .confirm):
            (.tunnelProposalConfirm, .object(["proposalId": .string(proposal.proposalId)]))
        case (.merge(let proposal, _), .decline):
            (.gitMergeProposalDecline, .object(["proposalId": .string(proposal.proposalId)]))
        case (.merge(let proposal, _), .confirm):
            (.gitMergeProposalConfirm, .object(["proposalId": .string(proposal.proposalId)]))
        case (.launch(let approval), .decline):
            (.launchDecline, approval.answerPayload)
        case (.launch(let approval), .confirm):
            (.launchApprove, approval.answerPayload)
        }
    }

    /// What the phone may answer. Making a project is the move dialog of Ruimte on the machine, which the phone does
    /// not have.
    func actions(answers: (WireRequest) -> Bool) -> ChatProposalActions {
        guard let decline = request(.decline), answers(decline.request) else {
            return ChatProposalActions(
                declines: false, confirms: false,
                note: String(localized: "Answer this in Ruimte on the machine, or update Ruimte to answer here."))
        }
        switch self {
        case .project:
            return ChatProposalActions(
                declines: true, confirms: false, note: String(localized: "Make it a project in Ruimte on the machine."))
        case .tunnel(let proposal, _):
            // A stale card can only be declined anywhere, and says so itself.
            if proposal.stale {
                return ChatProposalActions(declines: true, confirms: false, note: nil)
            }
            return ChatProposalActions(declines: true, confirms: answers(.tunnelProposalConfirm), note: nil)
        case .merge(let proposal, _):
            return ChatProposalActions(
                declines: true, confirms: !proposal.stale && answers(.gitMergeProposalConfirm), note: nil)
        case .launch(let approval):
            return ChatProposalActions(
                declines: true, confirms: !approval.changed && answers(.launchApprove), note: nil)
        }
    }
}

enum ChatProposalAnswer {
    case confirm, decline
}

struct ChatProposalActions: Equatable {
    let declines: Bool
    let confirms: Bool
    /// Where the rest of the answer is given.
    let note: String?
}

protocol ChatAnswerCard {
    var id: String { get }
}

/// The cards of one chat and the person's answers to them. A card asked again comes under a new id, so what was kept
/// for the old one goes with it. It keeps nothing of what an answer carries, which may be a secret.
@MainActor @Observable
final class ChatCardAnswers<Card: ChatAnswerCard, Answer> {
    private var live: [Card] = []
    private var answered: Set<String> = []
    private(set) var sending: (id: String, answer: Answer)?
    private(set) var errors: [String: String] = [:]

    var cards: [Card] { live.filter { !answered.contains($0.id) } }

    func update(_ cards: [Card]) {
        live = cards
        let ids = Set(cards.map(\.id))
        answered.formIntersection(ids)
        errors = errors.filter { ids.contains($0.key) }
    }

    /// What the machine answered once it accepted; nil otherwise, with the reason in `errors`.
    func send(
        _ card: Card, _ answer: Answer, _ request: WireRequest, _ payload: JSONValue, client: any MachineRequesting,
        reason: (any Error) -> String = { $0.localizedDescription }
    ) async -> JSONValue? {
        guard sending == nil else { return nil }
        let id = card.id
        sending = (id, answer)
        errors[id] = nil
        defer { sending = nil }
        let failure: String
        do {
            let result = try await client.request(request, payload: payload)
            if result["accepted"]?.boolValue == true {
                // Hidden only while the machine still lists it, so a card that comes back shows again.
                if isLive(id) { answered.insert(id) }
                return result
            }
            failure = String(localized: "Already answered or expired")
        } catch {
            failure = reason(error)
        }
        if isLive(id) { errors[id] = failure }
        return nil
    }

    private func isLive(_ id: String) -> Bool { live.contains { $0.id == id } }
}

typealias ChatProposalAnswers = ChatCardAnswers<ChatProposal, ChatProposalAnswer>

extension ChatProposalAnswers {
    @discardableResult
    func answer(
        _ card: ChatProposal, _ answer: ChatProposalAnswer, client: any MachineRequesting
    ) async -> JSONValue? {
        guard let (request, payload) = card.request(answer) else { return nil }
        return await send(card, answer, request, payload, client: client) { error in
            // An older machine takes a confirm from Ruimte on the machine alone.
            answer == .confirm && error.machineCode == .forbidden
                ? String(localized: "Update Ruimte on the machine to confirm here, or confirm it there.")
                : error.localizedDescription
        }
    }
}

/// The cards an agent raised in this chat, above its composer.
struct ChatProposalDock: View {
    let store: ProposalStore
    let chatID: String
    let client: any MachineRequesting
    let connected: Bool
    @State private var answers = ChatProposalAnswers()
    /// Follows the start after a yes on a launch's card, which may fail or ask about a port that is taken.
    @State private var launched: ProjectLaunches?

    var body: some View {
        VStack(spacing: 0) {
            ForEach(answers.cards) { card in
                ChatProposalCard(
                    card: card,
                    actions: card.actions { client.machineAnswers($0) },
                    sending: answers.sending?.id == card.id ? answers.sending?.answer : nil,
                    locked: answers.sending != nil,
                    error: answers.errors[card.id], connected: connected
                ) { answer in
                    Task { await send(card, answer) }
                }
            }
        }
        .background {
            if let launched { ChatLaunchFollowUp(store: launched) }
        }
        .onChange(of: store.cards(for: chatID), initial: true) { _, cards in answers.update(cards) }
        .task(id: store.unread) { await store.readAgainIfFailed() }
    }

    private func send(_ card: ChatProposal, _ answer: ChatProposalAnswer) async {
        let reply = await answers.answer(card, answer, client: client)
        guard case .launch(let approval) = card, answer == .confirm,
            let result = try? reply?.decoded(as: LaunchApproveResult.self)
        else { return }
        let launches = ProjectLaunches(client: client, projectID: approval.projectId, folder: "")
        launched = launches
        await launches.approved(approval, result: result)
    }
}

/// A group's commands may be longer than the room above the composer, so they scroll and the buttons stay in reach.
private struct ChatLaunchDetails: View {
    private static let maxHeight: CGFloat = 260
    let card: LaunchApproval
    @State private var height = Self.maxHeight

    var body: some View {
        ScrollView {
            LaunchCardDetails(card: card)
                .frame(maxWidth: .infinity, alignment: .leading)
                .onGeometryChange(for: CGFloat.self) {
                    $0.size.height
                } action: {
                    height = $0
                }
        }
        .frame(height: min(height, Self.maxHeight))
        .scrollBounceBehavior(.basedOnSize)
        .scrollIndicatorsFlash(onAppear: true)
    }
}

private struct ChatLaunchFollowUp: View {
    @Bindable var store: ProjectLaunches

    var body: some View {
        Color.clear
            .modifier(LaunchAskModifier(store: store))
            .alert(store.problem ?? "", isPresented: $store.problem.isPresent()) {
                Button("OK") {}
            }
    }
}

private struct ChatProposalCard: View {
    let card: ChatProposal
    let actions: ChatProposalActions
    let sending: ChatProposalAnswer?
    let locked: Bool
    let error: String?
    let connected: Bool
    let answer: (ChatProposalAnswer) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Image(lucide: card.icon, size: 15).foregroundStyle(MobileStyle.statusNeedsYou)
                    .accessibilityHidden(true)
                Text(card.heading).font(.subheadline.weight(.semibold)).foregroundStyle(MobileStyle.text)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
            }
            details
            if let note = actions.note {
                Text(note).font(.caption).foregroundStyle(MobileStyle.muted)
            }
            MobileRequestProblem(error: error, connected: connected, font: .footnote)
            if actions.declines || actions.confirms {
                HStack {
                    Spacer(minLength: 0)
                    if actions.declines {
                        Button(card.label(.decline, sending: sending == .decline)) { answer(.decline) }
                            .buttonStyle(.mobileCapsuleSmall)
                            .disabled(locked || !connected)
                    }
                    if actions.confirms {
                        Button(card.label(.confirm, sending: sending == .confirm)) { answer(.confirm) }
                            .buttonStyle(.mobileCapsuleSmallProminent)
                            .disabled(locked || !connected)
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .chatDockCard(vertical: 12)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("chat.proposal")
    }

    @ViewBuilder private var details: some View {
        switch card {
        case .project(let proposal):
            VStack(alignment: .leading, spacing: 4) {
                Text(proposal.name).font(.subheadline).foregroundStyle(MobileStyle.text)
                if let folder = proposal.folder {
                    Text(folder).font(.system(.caption, design: .monospaced)).foregroundStyle(MobileStyle.muted)
                        .textSelection(.enabled)
                }
                if !proposal.reason.isEmpty {
                    Text(proposal.reason).font(.footnote).foregroundStyle(MobileStyle.muted)
                }
            }
        case .launch(let approval):
            ChatLaunchDetails(card: approval)
        case .tunnel(let proposal, let change):
            VStack(alignment: .leading, spacing: 4) {
                if let origin = Self.originLine(proposal, change: change) {
                    Text(origin).font(.system(.caption, design: .monospaced)).foregroundStyle(MobileStyle.muted)
                        .textSelection(.enabled)
                }
                if let reason = proposal.reason, !reason.isEmpty {
                    Text(reason).font(.footnote).foregroundStyle(MobileStyle.muted)
                }
                // The machine's settings warn before a dev server goes public, and so does a card that would make one.
                if proposal.kind == .dev && (change == .add || change == .on) && !proposal.stale {
                    Label {
                        Text("Anyone with the address reaches this dev server.")
                    } icon: {
                        Image(lucide: "triangle-alert", size: 12)
                    }
                    .font(.caption).foregroundStyle(MobileStyle.statusNeedsYou)
                }
                if proposal.stale {
                    Text("\(proposal.hostname) changed since the agent asked. Decline this and ask again.")
                        .font(.caption).foregroundStyle(MobileStyle.statusNeedsYou)
                }
            }
        case .merge(let proposal, _):
            VStack(alignment: .leading, spacing: 6) {
                Text(proposal.target).font(.system(.caption, design: .monospaced)).foregroundStyle(MobileStyle.muted)
                    .textSelection(.enabled)
                Text("This merge runs \(proposal.hooks.count) hooks from the repository:")
                    .font(.footnote).foregroundStyle(MobileStyle.text)
                ForEach(Array(proposal.hooks.enumerated()), id: \.offset) { _, hook in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(hook.name).font(.system(.caption, design: .monospaced)).foregroundStyle(MobileStyle.text)
                        if let command = hook.command {
                            Text("Set in git config, runs on \(hook.events.joined(separator: ", "))")
                                .font(.caption).foregroundStyle(MobileStyle.muted)
                            Text(command).font(.system(.caption, design: .monospaced))
                                .foregroundStyle(MobileStyle.muted).textSelection(.enabled)
                        } else if let path = hook.path {
                            Text(path).font(.system(.caption, design: .monospaced))
                                .foregroundStyle(MobileStyle.muted).textSelection(.enabled)
                        }
                    }
                }
                if proposal.stale {
                    Text("A hook changed since the agent asked. Decline this and ask again.")
                        .font(.caption).foregroundStyle(MobileStyle.statusNeedsYou)
                } else {
                    Label {
                        Text("Hooks run as you, with access to everything you can reach on this machine.")
                    } icon: {
                        Image(lucide: "triangle-alert", size: 12)
                    }
                    .font(.caption).foregroundStyle(MobileStyle.statusNeedsYou)
                }
            }
        }
    }

    private static func originLine(_ proposal: TunnelProposal, change: TunnelChange) -> String? {
        guard proposal.kind == .dev, change != .off, change != .remove else { return nil }
        var parts: [String] = []
        if proposal.origin?.https == true { parts.append("https") }
        if let header = proposal.origin?.hostHeader { parts.append(String(localized: "Host header \(header)")) }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }
}
