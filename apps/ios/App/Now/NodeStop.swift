import Foundation
import RuimtePulsar

/// What the last turn of a chat stopped on, which its status leaves out: such a chat reads idle like one that finished.
/// It holds until the next turn opens, whoever looked at it meanwhile. The desktop's rule is `chatStop` in
/// `state/node-stop.ts`, and `Tests/Fixtures/ports.json` holds the two together.
enum NodeStop: Hashable {
    /// `at` in epoch milliseconds.
    case failed(at: Double)
    /// Stands still on a limit, and with `resumeAt` goes on by itself then, in epoch milliseconds.
    case paused(overload: Bool, resetsAt: Double?, resumeAt: Double?)

    init?(_ info: ChatInfo) {
        guard info.status != AgentStatus.needsYou.rawValue, info.status != AgentStatus.running.rawValue,
            info.activeTurnId == nil
        else { return nil }
        // An overload nobody tries again is an error like any other, while a plan's limit always lifts.
        if let limit = info.limit, limit.kind != .overload || info.resumeAt != nil {
            self = .paused(overload: limit.kind == .overload, resetsAt: limit.resetsAt, resumeAt: info.resumeAt)
        } else if let failure = info.failure {
            self = .failed(at: failure.at)
        } else {
            // A machine from before `failure` leaves it out, and its chats keep reading as they did.
            return nil
        }
    }

    var hasFailed: Bool {
        if case .failed = self { true } else { false }
    }

    /// When it goes on by itself; nil when a limit merely lifts, or never.
    var resumeAt: Double? {
        if case .paused(_, _, let resumeAt) = self { resumeAt } else { nil }
    }

    /// What a mark of it reads out.
    func label(now: Date) -> String {
        switch self {
        case .failed: return MobileTone.failed.label
        case .paused(let overload, let resetsAt, let resumeAt):
            let view = ChatLimits.view(
                kind: overload ? .overload : .usage, resetsAt: resetsAt, resumeAt: resumeAt, now: now
            ) { ChatLimits.moment($0, now: now) }
            return [view.title, view.detail].compactMap { $0 }.joined(separator: ". ")
        }
    }
}
