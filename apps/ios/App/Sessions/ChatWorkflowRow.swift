import RuimtePulsar
import RuimteShared
import RuimteTransport
import SwiftUI

/// Where an agent of a workflow stands: the words of the wire, `waiting` for one that has not started yet and
/// `stopped` for one still at work by the last report when the workflow ended.
enum WorkflowAgentState: String, Equatable {
    case running, done, failed, waiting, stopped
}

struct WorkflowAgentView: Identifiable, Equatable {
    let agent: ChatToolItemWorkflowAgentsItem
    let state: WorkflowAgentState
    var id: Int64 { agent.index }
}

struct WorkflowPhaseView: Identifiable, Equatable {
    let id: String
    /// Nil for the agents outside any phase the script announced.
    let title: String?
    let agents: [WorkflowAgentView]

    var settled: Int { agents.count(where: { $0.state != .running && $0.state != .waiting }) }
}

/// The second line of an agent: the tool it last called, drawn apart from what it was called on, and a line of text.
struct WorkflowAgentPreview: Equatable {
    var tool: String?
    var text: String?
}

struct WorkflowCounts: Equatable {
    var total = 0
    var running = 0
    var waiting = 0
    var stopped = 0
    var done = 0
    var failed = 0
}

/// What a Workflow call runs, laid out as `chat/logic/workflow.ts` of `@adecore/agents-react` does.
enum ChatWorkflowLayout {
    static func state(_ agent: ChatToolItemWorkflowAgentsItem, workflowRunning: Bool) -> WorkflowAgentState {
        switch agent.status {
        case .done: return .done
        case .failed: return .failed
        case .running:
            if !workflowRunning { return .stopped }
            return agent.startedAt == nil ? .waiting : .running
        }
    }

    /// The phases in the order the script announced them, each with the agents it started in it. A phase announced
    /// ahead of its agents is there without any, and agents of no known phase come first, untitled.
    static func phases(_ workflow: ChatToolItemWorkflow, running: Bool) -> [WorkflowPhaseView] {
        let known = Set(workflow.phases.map(\.index))
        var loose: [WorkflowAgentView] = []
        var byPhase: [Int64: [WorkflowAgentView]] = [:]
        for agent in workflow.agents {
            let view = WorkflowAgentView(agent: agent, state: state(agent, workflowRunning: running))
            if let phase = agent.phaseIndex, known.contains(phase) {
                byPhase[phase, default: []].append(view)
            } else {
                loose.append(view)
            }
        }
        let phases = workflow.phases.map {
            WorkflowPhaseView(id: "phase-\($0.index)", title: $0.title, agents: byPhase[$0.index] ?? [])
        }
        return loose.isEmpty ? phases : [WorkflowPhaseView(id: "loose", title: nil, agents: loose)] + phases
    }

    /// The phase of the agent that started last among those at work, and before any is the first that has none at work
    /// yet; nil once the workflow stopped running, since then nothing is live.
    static func livePhase(_ phases: [WorkflowPhaseView], running: Bool) -> WorkflowPhaseView? {
        guard running else { return nil }
        var live: (phase: WorkflowPhaseView, startedAt: Double)?
        for phase in phases {
            for view in phase.agents where view.state == .running {
                let startedAt = view.agent.startedAt ?? 0
                if live.map({ startedAt >= $0.startedAt }) ?? true { live = (phase, startedAt) }
            }
        }
        return live?.phase ?? phases.first { $0.settled == 0 }
    }

    /// What the line of an agent that is not at work says about its time; one at work counts on by itself.
    static func time(_ view: WorkflowAgentView) -> String? {
        switch view.state {
        case .running: return nil
        case .waiting: return String(localized: "waiting", comment: "A workflow's agent that has not started yet")
        case .stopped: return String(localized: "stopped", comment: "A workflow's agent that ended with its workflow")
        case .done, .failed: return view.agent.durationMs.map { Format.elapsedShort(milliseconds: Double($0)) }
        }
    }

    /// What an agent does while at work, what it answered once it stopped, what it was asked before.
    static func preview(_ view: WorkflowAgentView) -> WorkflowAgentPreview {
        let agent = view.agent
        switch view.state {
        case .running:
            guard let tool = agent.lastTool else {
                return WorkflowAgentPreview(text: firstLine(agent.promptPreview))
            }
            return WorkflowAgentPreview(tool: tool, text: firstLine(agent.lastToolSummary))
        case .waiting:
            return WorkflowAgentPreview(text: firstLine(agent.promptPreview))
        case .failed:
            return WorkflowAgentPreview(text: firstLine(agent.error) ?? firstLine(agent.resultPreview))
        case .done, .stopped:
            return WorkflowAgentPreview(text: firstLine(agent.resultPreview) ?? firstLine(agent.promptPreview))
        }
    }

    static func counts(_ phases: [WorkflowPhaseView]) -> WorkflowCounts {
        var counts = WorkflowCounts()
        for view in phases.flatMap(\.agents) {
            counts.total += 1
            switch view.state {
            case .running: counts.running += 1
            case .waiting: counts.waiting += 1
            case .stopped: counts.stopped += 1
            case .done: counts.done += 1
            case .failed: counts.failed += 1
            }
        }
        return counts
    }

    /// The description in the script's `meta`, which the CLI keeps a pure literal, so it reads without running
    /// anything. A saved workflow called by name has no script here.
    static func description(_ input: JSONValue) -> String? {
        guard let script = input["script"]?.stringValue, let meta = metaLiteral(script),
            let match = meta.firstMatch(
                of: #/\bdescription\s*:\s*(['"`])((?:\\[\s\S]|(?!\1)[^\\])*)\1/#.matchingSemantics(.unicodeScalar))
        else { return nil }
        let found = JSText.trimmed(unescaped(String(match.2)))
        return found.isEmpty ? nil : found
    }

    // A backslash at the end of a line joins it to the next one.
    private static let escapedCharacters = [
        "n": "\n", "r": "\r", "t": "\t", "b": "\u{8}", "f": "\u{C}", "v": "\u{B}", "0": "\0", "\n": "", "\r\n": "",
    ]

    /// The text a string literal stands for. It is put together in UTF-16, since a script may write an emoji as the
    /// two halves of a surrogate pair.
    private static func unescaped(_ text: String) -> String {
        let escapes = text.matches(
            of: #/\\(?:u\{0*((?:10|[0-9a-fA-F])?[0-9a-fA-F]{1,4})\}|u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2})|(\r\n|[\s\S]))/#
                .matchingSemantics(.unicodeScalar))
        var units: [UInt16] = []
        var index = text.startIndex
        for escape in escapes {
            units += text[index..<escape.range.lowerBound].utf16
            if let code = (escape.output.1 ?? escape.output.2 ?? escape.output.3).flatMap({ UInt32($0, radix: 16) }) {
                units += Unicode.Scalar(code).map { Array(String($0).utf16) } ?? [UInt16(truncatingIfNeeded: code)]
            } else if let character = escape.output.4.map(String.init) {
                units += (escapedCharacters[character] ?? character).utf16
            }
            index = escape.range.upperBound
        }
        units += text[index...].utf16
        return String(decoding: units, as: UTF16.self)
    }

    // The CLI's previews start with a markdown heading as often as not, which says nothing on one line.
    private static func firstLine(_ text: String?) -> String? {
        text?.split(separator: "\n", omittingEmptySubsequences: false)
            .lazy
            .map { $0.replacing(#/^#+\s*/#, with: "").trimmingCharacters(in: .whitespaces) }
            .first { !$0.isEmpty }
    }

    /// The literal from its opening brace to the one that closes it, skipping braces inside strings and without the
    /// comments in it.
    private static func metaLiteral(_ script: String) -> String? {
        guard let start = script.firstMatch(of: #/export\s+const\s+meta\s*=\s*\{/#) else { return nil }
        let characters = Array(script[script.index(before: start.range.upperBound)...].unicodeScalars)
        var literal = String.UnicodeScalarView()
        var depth = 0
        var quote: Unicode.Scalar?
        var i = 0
        while i < characters.count {
            let character = characters[i]
            if quote == nil, let end = commentEnd(characters, from: i) {
                i = end
                continue
            }
            literal.append(character)
            if let open = quote {
                if character == "\\" {
                    i += 1
                    if i < characters.count { literal.append(characters[i]) }
                } else if character == open {
                    quote = nil
                }
            } else if character == "'" || character == "\"" || character == "`" {
                quote = character
            } else if character == "{" {
                depth += 1
            } else if character == "}" {
                depth -= 1
                if depth == 0 {
                    return String(literal)
                }
            }
            i += 1
        }
        return nil
    }

    /// Where the comment that starts here ends; nil when none does, also for a block comment that never closes.
    private static func commentEnd(_ characters: [Unicode.Scalar], from start: Int) -> Int? {
        guard characters[start] == "/", start + 1 < characters.count else { return nil }
        let body = start + 2
        if characters[start + 1] == "/" {
            let lineEnds: Set<Unicode.Scalar> = ["\n", "\r", "\u{2028}", "\u{2029}"]
            return characters[body...].firstIndex(where: lineEnds.contains) ?? characters.count
        }
        guard characters[start + 1] == "*" else { return nil }
        return characters.indices.dropFirst(body).first {
            characters[$0] == "*" && $0 + 1 < characters.count && characters[$0 + 1] == "/"
        }.map { $0 + 2 }
    }
}

/// A workflow on one line, with the phase it is in; opening it lists its agents under their phase. It stays in sight
/// after the turn that launched it ended.
struct ChatWorkflowRow: View {
    let item: ChatToolItem
    let workflow: ChatToolItemWorkflow
    let presentation: ChatPresentation?
    @Environment(\.chatContent) private var context
    @State private var failure: String?
    @State private var expanded = false
    private var running: Bool { item.state == .running }
    private var failed: Bool { ChatToolPresentation.failed(item) }

    var body: some View {
        let phases = ChatWorkflowLayout.phases(workflow, running: running)
        let description = ChatWorkflowLayout.description(item.input)
        let stalled = running && workflow.stalledAt != nil
        VStack(alignment: .leading, spacing: 0) {
            ChatLine(tone: failed ? .failed : nil, open: expanded, press: .folds { expanded.toggle() }) {
                if running {
                    Spinner(size: ChatLineMetrics.icon).foregroundStyle(MobileStyle.statusRunning)
                } else if !failed, let provider = presentation?.info?.provider {
                    ChatAgentMark(provider: provider)
                } else {
                    Image(lucide: "workflow", size: ChatLineMetrics.icon)
                }
            } words: {
                Text(workflow.name ?? String(localized: "Workflow")).chatLineName()
                // Open, the description stands under the line.
                if let aside = Self.phaseLine(phases, running: running) ?? (expanded ? nil : description) {
                    Text(aside).monospacedDigit().chatLineAside()
                }
            } side: {
                side(ChatWorkflowLayout.counts(phases), stalled: stalled)
            }
            if expanded {
                VStack(alignment: .leading, spacing: 0) {
                    if let description { Text(description).padding(.vertical, 4) }
                    if stalled { Text("It is still running, and you can stop it.").padding(.vertical, 4) }
                    ForEach(phases) { phaseBlock($0) }
                    // Only a failure has more to say than its agents do.
                    if failed, ChatToolBody.opens(item) { ChatToolBodyView(item: item).padding(.vertical, 4) }
                    if running, let taskID = workflow.taskId, context != nil {
                        Button("Stop") { stop(taskID) }.buttonStyle(MobileCapsuleButtonStyle(size: .small))
                            .padding(.vertical, 6)
                    }
                }
                .font(.footnote).foregroundStyle(MobileStyle.muted)
                .frame(maxWidth: .infinity, alignment: .leading)
                .chatLineChildren()
            }
        }
        .failureAlert("Could not stop the task", $failure)
    }

    /// "Review, 2 of 5" for the phase a workflow is in; nil once none is.
    static func phaseLine(_ phases: [WorkflowPhaseView], running: Bool) -> String? {
        guard let live = ChatWorkflowLayout.livePhase(phases, running: running), let title = live.title else {
            return nil
        }
        return live.agents.isEmpty
            ? title
            : String(
                localized: "\(title), \(live.settled) of \(live.agents.count)",
                comment: "The phase a workflow is in, and how many of its agents are done")
    }

    /// That nothing moves any more, that it failed or was cut off, and otherwise how many agents it has.
    @ViewBuilder private func side(_ counts: WorkflowCounts, stalled: Bool) -> some View {
        if stalled {
            Text("no progress for 5 minutes", comment: "A workflow whose agents do nothing, lowercase")
                .foregroundStyle(MobileStyle.statusNeedsYou)
        } else if failed {
            Text("failed", comment: "On the line of a call, lowercase").foregroundStyle(MobileStyle.statusError)
        } else if item.stopped == true {
            Text("interrupted", comment: "On the line of a call that was cut off, lowercase")
        } else if counts.total > 0 {
            Text(Self.countsText(counts)).monospacedDigit()
        }
    }

    @ViewBuilder private func phaseBlock(_ phase: WorkflowPhaseView) -> some View {
        if let title = phase.title {
            ChatLine {
                Image(lucide: "workflow", size: ChatLineMetrics.icon)
            } words: {
                Text(title).lineLimit(1)
            } side: {
                if phase.agents.isEmpty {
                    Text("not started", comment: "A workflow's phase none of whose agents started")
                } else {
                    Text("\(phase.settled) of \(phase.agents.count)", comment: "How many steps of a list are done")
                        .monospacedDigit()
                }
            }
            if !phase.agents.isEmpty { agentLines(phase).chatLineChildren() }
        } else {
            agentLines(phase)
        }
    }

    private func agentLines(_ phase: WorkflowPhaseView) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(phase.agents) { view in
                WorkflowAgentLine(view: view, provider: presentation?.info?.provider, press: press(view.agent))
            }
        }
    }

    /// One still waiting has no transcript yet.
    private func press(_ agent: ChatToolItemWorkflowAgentsItem) -> ChatLinePress {
        guard let agentID = agent.agentId, let presentation else { return .none }
        return .leads {
            presentation.conversationRequest = SubagentCrumb(
                toolUseID: Self.agentRef(agentID), description: agent.label)
        }
    }

    /// "3 agents · 1 failed".
    static func countsText(_ counts: WorkflowCounts) -> AttributedString {
        var text = AttributedString(String(localized: "\(counts.total) agents"))
        if counts.failed > 0 {
            var failed = AttributedString(String(localized: "\(counts.failed) failed"))
            failed.foregroundColor = MobileStyle.statusError
            text += AttributedString(" · ") + failed
        }
        return text
    }

    /// A workflow's agent has no call of its own, so `chat.subagent` names it by its agent id under this prefix.
    static func agentRef(_ agentID: String) -> String { "workflow-agent:\(agentID)" }

    private func stop(_ taskID: String) {
        guard let context else { return }
        Task {
            do {
                _ = try await context.client.request(
                    .chatStopTask,
                    payload: .object(["chatId": .string(context.chatID), "taskId": .string(taskID)]))
            } catch {
                failure = error.localizedDescription
            }
        }
    }
}

/// One agent of a workflow: its label, what it does or did, and its time.
private struct WorkflowAgentLine: View {
    let view: WorkflowAgentView
    let provider: String?
    let press: ChatLinePress

    var body: some View {
        let failed = view.state == .failed
        let preview = ChatWorkflowLayout.preview(view)
        ChatLine(tone: failed ? .failed : nil, press: press) {
            if view.state == .running {
                Spinner(size: ChatLineMetrics.icon).foregroundStyle(MobileStyle.statusRunning)
            } else {
                ChatAgentMark(provider: provider)
            }
        } words: {
            Text(view.agent.label).chatLineName()
            let words = [preview.tool, preview.text].compactMap { $0 }.joined(separator: " ")
            if !words.isEmpty { Text(verbatim: words).chatLineAside() }
        } side: {
            if view.state == .running, let startedAt = view.agent.startedAt {
                ChatElapsed(startedAt: startedAt)
            } else if let time = ChatWorkflowLayout.time(view) {
                Text(time).monospacedDigit().foregroundStyle(failed ? MobileStyle.statusError : MobileStyle.muted)
            }
        }
    }
}
