import RuimteShared
import SwiftUI

/// The words of a run of refused requests, `limit.run.*` in `@adecore/agents-react/locales/en/agent-chat`, kept in step
/// with it by hand.
enum ChatLimitWords {
    static func title(_ run: ChatLimitRun) -> String {
        guard run.recovered else { return name(run.limit) }
        return String(
            localized: "\(run.failures.count) requests failed, the next one went through",
            comment: "Requests of an agent to its model that a limit refused")
    }

    /// What follows the title: how many failed, or which limit it was once the turn went on.
    static func detail(_ run: ChatLimitRun) -> String? {
        if run.recovered { return name(run.limit) }
        if let agents = run.agentsRefused {
            return String(localized: "\(agents) sub-agents failed", comment: "Refused by a limit, lowercase")
        }
        let count = run.failures.count
        guard count > 1 else { return nil }
        if run.failures.allSatisfy({ $0.turn != nil }) {
            return String(localized: "\(count) tries failed", comment: "Turns of a chat a limit stopped, lowercase")
        }
        return String(
            localized: "\(count) requests failed",
            comment: "Requests of an agent to its model that a limit refused, lowercase")
    }

    static func name(_ failure: ChatLimitFailure) -> String {
        if failure.turn != nil { return String(localized: "This chat") }
        if let agent = failure.agent { return agent.name }
        return failure.toolUseID == nil
            ? String(localized: "A request", comment: "A request of an agent to its model that failed")
            : String(localized: "Sub-agent")
    }

    /// How it went for the one `name` names, in words that follow that name.
    static func detail(_ failure: ChatLimitFailure) -> String {
        if let turn = failure.turn {
            let duration = Format.elapsedShort(milliseconds: (turn.endedAt ?? failure.at) - turn.createdAt)
            guard let label = failure.agent?.name ?? (turn.taskIds == nil ? nil : turn.label) else {
                return String(localized: "failed after \(duration)")
            }
            return String(
                localized: "continued for \"\(label)\", failed after \(duration)",
                comment: "Follows This chat. The first %@ is a sub-agent or a task, the second how long, as 1m 21s")
        }
        let requestOnly = failure.toolUseID != nil && !failure.agentFailed
        // An agent that was started again since no longer says when this start of it was.
        guard let agent = failure.agent, agent.startedAt <= failure.at else {
            return requestOnly
                ? String(localized: "a request failed", comment: "Follows the name of a sub-agent, lowercase")
                : String(localized: "failed", comment: "On the line of a call, lowercase")
        }
        let duration = Format.elapsedShort(milliseconds: failure.at - agent.startedAt)
        return requestOnly
            ? String(
                localized: "a request failed after \(duration)",
                comment: "Follows the name of a sub-agent. %@ is how long, as 1m 21s")
            : String(localized: "failed after \(duration)")
    }

    private static func name(_ limit: String?) -> String {
        switch limit {
        case ChatLimitRun.usage: String(localized: "Hit the usage limit")
        case ChatLimitRun.overload: String(localized: "Model too busy")
        default: String(localized: "Hit a limit")
        }
    }
}

/// The requests a limit refused, on one line where it happened (`LimitRunRow` in `@adecore/agents-react`). The composer
/// says what comes next; opened, the line lists which sub-agents and turns failed, when, and in what words.
struct ChatLimitRunRow: View {
    let run: ChatLimitRun
    let expanded: Bool
    let presentation: ChatPresentation

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let bookmark { ChatBookmarkMarker(bookmark: bookmark).padding(.bottom, 8) }
            ChatLine(open: expanded, press: .folds { presentation.toggleLimit(run) }) {
                Image(
                    lucide: run.limit == ChatLimitRun.overload ? "rotate-cw" : "hourglass", size: ChatLineMetrics.icon)
            } words: {
                ChatLimitLineWords(name: Text(ChatLimitWords.title(run)), detail: ChatLimitWords.detail(run))
            } side: {
                if let first = run.failures.first { Text(verbatim: ChatLineWords.clock(first.at)).monospacedDigit() }
            }
            .modifier(ChatMessageMenu(text: run.texts.joined(separator: "\n")))
            if expanded {
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(run.failures) { failure in
                        ChatLimitFailureLine(failure: failure, presentation: presentation)
                    }
                    Text(run.texts.joined(separator: "\n"))
                        .font(.system(.caption, design: .monospaced)).foregroundStyle(MobileStyle.text)
                        .textSelection(.enabled)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.horizontal, 12).padding(.vertical, 8)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(MobileStyle.subtleFill, in: RoundedRectangle(cornerRadius: 10))
                        .padding(.vertical, 4)
                }
                .chatLineChildren()
                .padding(.bottom, 4)
            }
        }
    }

    /// The bookmark on an answer the line took in, which has no row of its own to carry it.
    private var bookmark: ChatBookmark? {
        guard presentation.ownThread else { return nil }
        return run.failures.lazy.flatMap(\.itemIDs).compactMap { presentation.bookmarks[$0] }.first
    }
}

private struct ChatLimitFailureLine: View {
    let failure: ChatLimitFailure
    let presentation: ChatPresentation

    var body: some View {
        ChatLine(press: press) {
            Image(lucide: failure.turn == nil ? "bot" : "message-square", size: ChatLineMetrics.icon)
        } words: {
            ChatLimitLineWords(
                name: Text(ChatLimitWords.name(failure)).fontWeight(.medium),
                detail: ChatLimitWords.detail(failure))
        } side: {
            // Failures of one run can lie within the same minute.
            Text(verbatim: Format.clockSeconds(Date(timeIntervalSince1970: failure.at / 1000))).monospacedDigit()
        }
    }

    /// A sub-agent the thread holds no row of has nowhere to lead.
    private var press: ChatLinePress {
        guard let toolUseID = failure.toolUseID, failure.agent != nil else { return .none }
        return .leads { presentation.openConversation(toolUseID: toolUseID) }
    }
}

/// A name and what follows it, under each other where a phone has no room for both.
private struct ChatLimitLineWords: View {
    let name: Text
    let detail: String?

    var body: some View {
        if let detail {
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .firstTextBaseline, spacing: ChatLineMetrics.gap) {
                    title.lineLimit(1)
                    aside(detail).lineLimit(1)
                }
                VStack(alignment: .leading, spacing: 2) {
                    title
                    aside(detail)
                }
                .multilineTextAlignment(.leading)
            }
        } else {
            title.multilineTextAlignment(.leading)
        }
    }

    private var title: Text { name.foregroundStyle(MobileStyle.text) }

    private func aside(_ detail: String) -> some View {
        Text(detail).monospacedDigit()
    }
}
