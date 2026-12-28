import CryptoKit
import Foundation
import RuimtePulsar
import RuimteWatchLink

/// Turns what the Inbox shows into what the watch shows.
enum WatchState {
    static let finishedLimit = 10

    /// `read` names the machines the board speaks for. The rows of any other machine stay as the watch last had them.
    static func snapshot(
        board: NowBoard, machines: [WatchMachine], read: Set<String>, last: WatchSnapshot?, at date: Date
    ) -> WatchSnapshot {
        let kept = Set(machines.map(\.id)).subtracting(read)
        let requests =
            board.needsYou.filter { read.contains($0.target.machineID) }.flatMap(requests)
            + (last?.requests ?? []).filter { kept.contains($0.machineID) }
        let working =
            board.atWork.filter { read.contains($0.target.machineID) }.map { agent($0, since: $0.workingSince) }
            + (last?.working ?? []).filter { kept.contains($0.machineID) }
        let finished =
            (board.failed + board.paused + board.recentlyFinished).filter { read.contains($0.target.machineID) }
            .map(ended)
            + (last?.finished ?? []).filter { kept.contains($0.machineID) }
        return WatchSnapshot(
            updatedAt: date, machines: machines,
            requests: requests.sorted { ($0.waitingSince ?? .distantPast) > ($1.waitingSince ?? .distantPast) },
            working: working,
            finished: Array(
                finished.sorted { ($0.since ?? .distantPast) > ($1.since ?? .distantPast) }.prefix(finishedLimit)))
    }

    /// A page per thing an entry waits on. A terminal and a card are a page without an answer, a card with the line that
    /// says what it asks.
    static func requests(_ entry: ProjectViewEntry) -> [WatchRequest] {
        func page(_ kind: WatchRequest.Kind, _ request: NowRequest? = nil) -> WatchRequest {
            WatchRequest(
                kind: kind, machineID: entry.target.machineID, nodeID: entry.target.itemID,
                chatID: request == nil ? nil : entry.requestChatID, requestID: request?.requestID,
                revision: request.map(revision(of:)), title: entry.title, project: entry.projectName,
                provider: entry.agent?.provider,
                waitingSince: request.flatMap { $0.createdAt > 0 ? date($0.createdAt) : nil })
        }
        guard entry.kind != "terminal" else { return [page(.terminal)] }
        let asks = entry.asks
        guard !asks.isEmpty else { return [page(.phone)] }
        return asks.map { ask in
            let request: NowRequest
            switch ask {
            case .card(let card):
                return WatchRequest(
                    kind: .phone, machineID: entry.target.machineID, nodeID: entry.target.itemID, cardID: card.id,
                    title: entry.title, project: entry.projectName, provider: entry.agent?.provider,
                    waitingSince: card.createdAt > 0 ? date(card.createdAt) : nil, line: ask.line)
            case .request(let asked): request = asked
            }
            switch request.kind {
            case .approval(let approval):
                var shown = page(.approval, request)
                shown.approval = watchApproval(approval)
                return shown
            case .questions(let questions):
                guard let question = request.inlineQuestion else {
                    var shown = page(.phone, request)
                    shown.questions = questions.count
                    return shown
                }
                var shown = page(.question, request)
                shown.question = WatchQuestion(
                    id: question.id, text: question.text, choices: question.choices.map(\.label),
                    several: question.multiSelect)
                return shown
            }
        }
    }

    static func watchApproval(_ approval: NowRequest.Approval) -> WatchApproval {
        WatchApproval(
            summary: approval.description, tool: approval.toolName, subject: filled(approval.subject),
            command: filled(approval.command), path: approval.path, files: approval.files, diff: approval.diff,
            reason: approval.reason, complete: isComplete(approval))
    }

    /// Whether the summary holds everything the approval covers. The machine cuts a long command or diff, gives the
    /// diff of the first file alone, and of any other tool only one line of its input.
    static func isComplete(_ approval: NowRequest.Approval) -> Bool {
        guard !approval.truncated else { return false }
        if filled(approval.command) != nil { return true }
        guard approval.diff != nil, let path = approval.path else { return false }
        return approval.files <= 1 && !path.hasPrefix("…")
    }

    /// A fingerprint of what a person read, which a decision on it has to match.
    static func revision(of request: NowRequest) -> String {
        var parts: [String?] = [request.requestID, request.itemID]
        switch request.kind {
        case .approval(let approval):
            parts += [
                "approval", approval.toolName, approval.subject, approval.description, approval.reason, approval.path,
                String(approval.files), approval.diff, approval.command, String(approval.truncated),
            ]
        case .questions(let questions):
            parts.append("questions")
            for question in questions {
                parts += [question.id, question.text, String(question.multiSelect)]
                parts += question.choices.map(\.label)
                parts.append(nil)
            }
        }
        let bytes = (try? JSONEncoder().encode(parts)) ?? Data()
        return SHA256.hash(data: bytes).prefix(16).map { String(format: "%02x", $0) }.joined()
    }

    private static func ended(_ entry: ProjectViewEntry) -> WatchAgent {
        switch entry.stop {
        case .failed(let at): return agent(entry, since: at, failed: true)
        case .paused(_, _, let resumeAt):
            var paused = agent(entry, since: entry.finishedAt)
            paused.paused = true
            paused.resumesAt = resumeAt.map(date)
            return paused
        case nil: return agent(entry, since: entry.finishedAt, failed: entry.status == .error)
        }
    }

    private static func agent(_ entry: ProjectViewEntry, since: Double?, failed: Bool = false) -> WatchAgent {
        WatchAgent(
            machineID: entry.target.machineID, nodeID: entry.target.itemID, title: entry.title,
            project: entry.projectName, provider: entry.agent?.provider,
            chatID: entry.kind == "chat" ? entry.target.itemID : nil, since: since.map(date),
            unseen: entry.unseen ? true : nil, failed: failed ? true : nil)
    }

    private static func filled(_ text: String?) -> String? { text?.isEmpty == false ? text : nil }

    private static func date(_ milliseconds: Double) -> Date { Date(timeIntervalSince1970: milliseconds / 1_000) }
}

extension WatchSnapshot {
    /// The state after an answer landed, before any machine was read again.
    func without(_ reference: WatchRequestReference) -> WatchSnapshot {
        var copy = self
        copy.requests.removeAll {
            $0.machineID == reference.machineID && $0.chatID == reference.chatID && $0.requestID == reference.requestID
        }
        return copy
    }
}
