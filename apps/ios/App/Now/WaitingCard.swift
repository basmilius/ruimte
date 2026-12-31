import Foundation
import RuimtePulsar

/// A card of Ruimte's own that waits on a person: what an agent asks that only a person decides, or a launch that waits
/// for approval.
enum WaitingCard: Hashable, Identifiable {
    case proposal(ChatProposal)
    case secret(SecretRequest)

    var id: String {
        switch self {
        case .proposal(let proposal): proposal.id
        case .secret(let request): "secret:\(request.requestId)"
        }
    }

    var createdAt: Double {
        switch self {
        case .proposal(let proposal): proposal.createdAt
        case .secret(let request): request.createdAt
        }
    }

    /// The chat that asks; nil for a launch of the project.
    var chatID: String? {
        switch self {
        case .proposal(let proposal): proposal.chatID
        case .secret(let request): request.nodeId
        }
    }

    func hash(into hasher: inout Hasher) { hasher.combine(id) }
}

/// One thing an entry waits on: what its CLI asks, or a card.
enum WaitingAsk: Hashable {
    case request(NowRequest)
    case card(WaitingCard)

    var id: String {
        switch self {
        case .request(let request): "request:\(request.requestID)"
        case .card(let card): "card:\(card.id)"
        }
    }

    var createdAt: Double {
        switch self {
        case .request(let request): request.createdAt
        case .card(let card): card.createdAt
        }
    }

    /// The kind alone, in the words the machine's push uses (`apps/server/src/push/wait-text.ts`), since a widget shows
    /// it to anyone near the phone.
    var line: String {
        switch self {
        case .request(let request):
            switch request.kind {
            case .questions: String(localized: "Asks a question")
            case .approval(let approval) where approval.command != nil: String(localized: "Wants to run a command")
            case .approval(let approval) where approval.path != nil: String(localized: "Wants to edit a file")
            case .approval(let approval):
                String(localized: "Wants to use \(approval.toolName)", comment: "%@ is a tool of an agent")
            }
        case .card(.secret): String(localized: "Asks for a secret")
        case .card(.proposal(let proposal)):
            switch proposal {
            case .merge(let merge, _):
                merge.hooks.isEmpty
                    ? String(localized: "Wants to merge a branch")
                    : String(localized: "Wants to merge, runs \(merge.hooks.count) hooks")
            case .launch: String(localized: "Wants to start a launch")
            case .tunnel(_, .add), .tunnel(_, .on): String(localized: "Wants to open a public address")
            case .tunnel: String(localized: "Wants to change a tunnel")
            case .project: String(localized: "Suggests a project")
            case .computer: String(localized: "Wants to use an app")
            case .browser: String(localized: "Wants to open public addresses")
            }
        }
    }
}

extension ProjectViewEntry {
    /// Everything it waits on, the oldest first.
    var asks: [WaitingAsk] {
        (requests.map(WaitingAsk.request) + cards.map(WaitingAsk.card)).sorted { $0.createdAt < $1.createdAt }
    }

    /// What it waits on in one line, with how many more wait behind the oldest; nil while nothing says.
    var askLine: String? {
        let asks = asks
        guard let first = asks.first else { return heldTasks?.line }
        guard asks.count > 1 else { return first.line }
        return String(
            localized: "\(first.line), and \(asks.count - 1) more",
            comment: "What an agent asks, and how many more things it waits on")
    }

    /// The one its card shows: the one that was on screen while it still waits, however old what came in later is.
    func shownAsk(held: String?) -> WaitingAsk? {
        let asks = asks
        return asks.first { $0.id == held } ?? asks.first
    }
}
