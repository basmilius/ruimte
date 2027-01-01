import Foundation
import RuimteIntelligentUI
import RuimtePulsar
import RuimteTransport

/// What a turn did, for its header (`turnCounts` in `chat/logic/timeline.ts` of `@adecore/agents-react`).
struct ChatTurnCounts: Equatable {
    var steps = 0
    var thoughts = 0
    var questions = 0
    var subagents = 0
    var tasks = 0
    var messages = 0
    var errors = 0
    /// The tasks among the errors, since only a task's own record says it was canceled, which is no error.
    var failedTasks: [String] = []

    /// A sub-agent's own work belongs to its row, a hand-back is the report it carries, and the to-do list has a card,
    /// so none of the three is a step of the turn.
    @MainActor init(_ items: [ChatItemState]) {
        for record in items where record.item.parentToolUseID == nil {
            switch record.item {
            case .thinking: thoughts += 1
            case .question(let asked): questions += asked.state == .pending ? 0 : 1
            case .note(let note): messages += note.message == nil ? 0 : 1
            case .subagent(let agent):
                if agent.origin == .ruimte { tasks += 1 } else { subagents += 1 }
                if agent.status == .failed, agent.stopped != true {
                    errors += 1
                    if let task = ChatSubagents.taskID(agent) { failedTasks.append(task) }
                }
            case .tool(let tool)
            where ChatSubagents.handbackReport(record.item) == nil && ChatTodoList.todos(of: tool) == nil:
                let sent = record.sent
                if sent == nil { steps += 1 } else { messages += 1 }
                // A call that was cut off reads as a message that failed.
                let failed = ChatToolPresentation.failed(tool) || (sent?.state == .failed && tool.stopped != true)
                errors += failed ? 1 : 0
            default: break
            }
        }
    }
}

/// The rows of a thread: messages, the calls between them gathered into runs, and a header over the work of every turn
/// that folds it once the turn is done. The rules are those of `chat/logic/timeline.ts` in `@adecore/agents-react`,
/// which `AdecorePortTests` holds these to.
@MainActor struct ChatTimelineRows {
    var activeTurnID: String?
    /// Whether the agent works while nothing says in which turn.
    var live = false
    var expandedTurns: Set<String> = []
    /// The groups a person opened or closed, by the id that toggles them.
    var expandedGroups: Set<String> = []
    var openCalls: Set<String> = []
    var hidesToolCalls = false
    var forkedTurns: Set<String> = []

    static func groupID(_ firstCall: String) -> String { "group-\(firstCall)" }

    /// The key of what opened by itself. One of its own, so what a person did then never opens it afterwards.
    static func openByItself(_ id: String) -> String { "\(id):open" }

    func rows(_ all: [ChatItemState]) -> [ChatTimelineEntry] {
        let children = Dictionary(grouping: all.filter { $0.item.parentToolUseID != nil }) { $0.item.parentToolUseID! }
        var rows: [ChatTimelineEntry] = []
        var selection: ChatTurnItemSelection?
        for (turnID, items) in Self.chunks(all) {
            guard let turnID else {
                let conversation = Self.conversation(items)
                let todos = Self.todosRow(conversation, running: activeTurnID != nil || live)
                let refusals = ChatLimitRefusals(turn: nil, items: conversation.map(\.item))
                rows += Self.openingWords(
                    shown(
                        rowsFor(
                            conversation, todos: todos, children: children, refusals: refusals,
                            settled: activeTurnID == nil && !live)))
                continue
            }
            let turn = items.first { $0.item.turnItem != nil }
            let turnItem = turn?.item.turnItem
            var start: ChatTimelineEntry?
            if let turn, let turnItem {
                // A turn without a selection (older ones, or one the CLI started on its own) compares the next with
                // the one before it.
                if let next = turnItem.selection {
                    if let selection, ChatSelectionSwitch.switches(from: selection, to: next) {
                        rows.append(
                            ChatTimelineEntry(
                                id: "switch-\(turnID)", kind: .selectionSwitch, items: [turn], switchedFrom: selection))
                    }
                    selection = next
                }
                // A turn a message opened needs no line of its own when that message stands right above it.
                if turnItem.origin == .agent && !ChatPresentation.opensUnderItsMessages(turnItem, rows: rows) {
                    start = ChatTimelineEntry(id: "start-\(turnID)", kind: .turnStart, items: [turn])
                }
            }
            let active = turnID == activeTurnID || turnItem?.state == .running
            let turnRows =
                if let turn, let turnItem, !active {
                    settledRows(
                        turnID, turn: turn, turnItem: turnItem, items: items, children: children, start: start,
                        toldByLimit: start != nil
                            && ChatLimitRefusals.woke(turnItem, items: items, above: rows, thread: all))
                } else {
                    Self.joined(
                        start, activeRows(turnID, turn: turn, items: items, active: active, children: children))
                }
            rows += turnRows
        }
        return ChatLimitRefusals.gathered(rows, thread: all, expandedGroups: expandedGroups)
    }

    /// The line of why the agent went on, taken into the header of its work right under it, so the turn opens on one
    /// line (`joinStart`). Words the agent said before it started working keep the two apart.
    private static func joined(_ start: ChatTimelineEntry?, _ rows: [ChatTimelineEntry]) -> [ChatTimelineEntry] {
        guard let start else { return rows }
        guard var header = rows.first, header.kind == .turnFold || header.kind == .activity else {
            return [start] + rows
        }
        header.start = start.items.first
        return [header] + rows.dropFirst()
    }

    /// Items grouped by turn, in the order the turns first appear; a run of items without one keeps its place.
    private static func chunks(_ all: [ChatItemState]) -> [(turnID: String?, items: [ChatItemState])] {
        var chunks: [(turnID: String?, items: [ChatItemState])] = []
        var positions: [String: Int] = [:]
        for item in all {
            if let turnID = item.item.turnId {
                if let index = positions[turnID] {
                    chunks[index].items.append(item)
                } else {
                    positions[turnID] = chunks.count
                    chunks.append((turnID, [item]))
                }
            } else if let last = chunks.last, last.turnID == nil {
                chunks[chunks.count - 1].items.append(item)
            } else {
                chunks.append((nil, [item]))
            }
        }
        return chunks
    }

    /// What a turn draws rows of.
    private static func conversation(_ items: [ChatItemState]) -> [ChatItemState] {
        let asked = questionCalls(items)
        return items.filter { $0.item.turnItem == nil && !asked.contains($0.id) }
    }

    /// The calls that put a question to the person, where that question stands in the thread itself and says everything
    /// the call does. A call that failed before it asked anything keeps its line.
    private static func questionCalls(_ items: [ChatItemState]) -> Set<String> {
        let asked = Set(
            items.compactMap { record -> [String]? in
                guard case .question(let question) = record.item else { return nil }
                return question.questions.map(\.question)
            })
        guard !asked.isEmpty else { return [] }
        return Set(
            items.compactMap { record in
                guard let tool = record.item.toolItem, tool.name == "AskUserQuestion", tool.input.objectValue != nil
                else { return nil }
                let questions =
                    tool.input["questions"]?.arrayValue?.filter { $0.objectValue != nil }
                    ?? (tool.input["question"]?.stringValue == nil ? [] : [tool.input])
                let words = questions.map { $0["question"]?.stringValue ?? "" }
                return !words.isEmpty && asked.contains(words) ? record.id : nil
            })
    }

    /// Where the work of a turn starts: after what a person said last, since steering splits the conversation and
    /// earlier replies keep their place above it, and after what others said to open the turn. A message that comes in
    /// later is part of the work.
    private static func workStart(_ items: [ChatItemState]) -> Int {
        var start = (items.lastIndex { $0.item.userItem != nil } ?? -1) + 1
        while start < items.count, case .note(let note) = items[start].item, note.message != nil || note.said == true {
            start += 1
        }
        return start
    }

    /// Marks what others said before the work starts, which opens a turn as a person's message does.
    private static func openingWords(_ rows: [ChatTimelineEntry]) -> [ChatTimelineEntry] {
        rows.map { row in
            guard row.kind == .message, case .note(let note)? = row.items.first?.item,
                note.message != nil || note.said == true
            else { return row }
            var row = row
            row.opens = true
            return row
        }
    }

    private func activeRows(
        _ turnID: String, turn: ChatItemState?, items: [ChatItemState], active: Bool,
        children: [String: [ChatItemState]]
    ) -> [ChatTimelineEntry] {
        let conversation = Self.conversation(items)
        let running = active || (turn == nil && (activeTurnID != nil || live))
        let todos = Self.todosRow(conversation, running: running)
        let start = active ? Self.workStart(conversation) : 0
        let work = Array(conversation[start...])
        let refusals = ChatLimitRefusals(turn: turn?.item.turnItem, items: conversation.map(\.item))
        var rows = Self.openingWords(
            shown(
                rowsFor(
                    Array(conversation[..<start]), todos: todos, children: children, refusals: refusals,
                    settled: !running)))
        if active {
            var header = ChatTimelineEntry(id: "working-\(turnID)", kind: .activity, items: [turn].compactMap { $0 })
            header.turnID = turnID
            header.startedAt = (turn ?? items.first)?.item.createdAt
            header.counts = ChatTurnCounts(work)
            rows.append(header)
        }
        return rows
            + shown(rowsFor(work, todos: todos, children: children, refusals: refusals, settled: !running))
    }

    /// `start` is the line of why the agent went on, which goes when `toldByLimit` and the turn did nothing but join the
    /// line above it.
    private func settledRows(
        _ turnID: String, turn: ChatItemState, turnItem: ChatTurnItem, items: [ChatItemState],
        children: [String: [ChatItemState]], start opening: ChatTimelineEntry?, toldByLimit: Bool
    ) -> [ChatTimelineEntry] {
        let conversation = Self.conversation(items)
        let todos = Self.todosRow(conversation, running: false)
        let start = Self.workStart(conversation)
        let rest = Array(conversation[start...])
        var refusals = ChatLimitRefusals(turn: turnItem, items: conversation.map(\.item))
        // Such a turn has no header to open.
        let refused = refusals.areAll(of: turnItem, work: rest.map(\.item))
        var rows = Self.openingWords(
            shown(
                rowsFor(
                    Array(conversation[..<start]), todos: todos, children: children, refusals: refusals, settled: true)
            ))
        // A turn the machine took up again keeps the messages and tasks of the one before it, and its header names
        // those first.
        let headedByLabel =
            turnItem.origin == .agent && turnItem.label?.isEmpty == false && turnItem.messageFrom?.isEmpty != false
            && turnItem.taskIds?.isEmpty != false
        if refused && (toldByLimit || headedByLabel) { refusals.takeRetryNotices(rest.map(\.item)) }
        let work = rowsFor(rest, todos: todos, children: children, refusals: refusals, settled: true)
        // The closing answer stays in sight; the work after the last input folds behind the header.
        // A turn the machine ended mid-call has no closing answer, but what it last said is still the most a person can
        // read of it.
        let cutShort =
            turnItem.state == .aborted && ChatPresentation.abortedByMachine(turnItem, items: items.map(\.item))
        let lastSaid =
            cutShort ? work.lastIndex { $0.kind == .message && $0.items.first?.item.assistantItem != nil } : nil
        let replies = Self.closingReplies(work)
        let kept = replies.isEmpty ? (lastSaid.map { [$0] } ?? []) : replies
        // A turn that failed before it said anything has only its error to show, so that one is not folded away.
        let failure =
            turnItem.state == .error && kept.isEmpty
            ? work.last { $0.kind == .message && $0.items.first?.item.noteItem?.level == .error }?.id : nil
        let trailing = kept.last.map { Self.trailingRows(work[($0 + 1)...]) } ?? []
        let keptIDs = Set(kept.map { work[$0].id })
        let visible = { (row: ChatTimelineEntry) in
            refused || keptIDs.contains(row.id) || trailing.contains(row.id) || row.id == failure || Self.stands(row)
        }
        let hidden = work.filter { !visible($0) }
        // With the tool lines left out, a turn that only ran tools has nothing behind its header to open.
        let expandable = !shown(hidden).isEmpty
        let expanded = expandable && expandedTurns.contains(turnID)
        // A turn that ended badly says so, also when nothing is behind its header.
        if !refused && (!hidden.isEmpty || turnItem.state != .done) {
            let notes = conversation.filter { $0.item.noteItem != nil }
            var header = ChatTimelineEntry(id: "fold-\(turnID)", kind: .turnFold, items: [turn] + notes)
            header.expandable = expandable
            header.expanded = expanded
            header.counts = ChatTurnCounts(rest)
            rows.append(header)
        }
        var inSight = work.filter { visible($0) || (expanded && !(hidesToolCalls && Self.isToolLine($0))) }
        // Last of the turn, so it stands beside the failures that came right after and gathers them.
        let stoppedOn = inSight.last?.kind == .limit ? inSight.removeLast() : nil
        rows += inSight
        let edits = conversation.filter {
            guard case .tool(let tool) = $0.item else { return false }
            return tool.state == .done && ChatToolPresentation.changesFiles(tool.name)
                && ChatFileChanges.hasChanges(tool)
        }
        if turnItem.checkpointDiff.map({ !$0.files.isEmpty }) ?? !edits.isEmpty {
            rows.append(ChatTimelineEntry(id: "files-\(turnID)", kind: .changedFiles, items: [turn] + edits))
        }
        if forkedTurns.contains(turnID) {
            rows.append(ChatTimelineEntry(id: "forks-\(turnID)", kind: .forks, items: [turn]))
        }
        if let stoppedOn { rows.append(stoppedOn) }
        return Self.joined(refused && toldByLimit ? nil : opening, rows)
    }

    // A generated image is a call but reads as the turn's result, so it stays.
    private static func isToolLine(_ row: ChatTimelineEntry) -> Bool {
        row.kind == .call || row.kind == .tools || row.kind == .computer || row.kind == .browser
    }

    /// The rows without the tool lines while they are hidden.
    private func shown(_ rows: [ChatTimelineEntry]) -> [ChatTimelineEntry] {
        hidesToolCalls ? rows.filter { !Self.isToolLine($0) } : rows
    }

    // Under this many characters a closing reply reads as a wrap-up, as "Watching #3." or "The review above is complete."
    // do. Counted in UTF-16 units, as the desktop counts.
    private static let wrapUpLength = 200

    private static func reply(_ row: ChatTimelineEntry) -> ChatAssistantItem? {
        guard row.kind == .message, let reply = row.items.first?.item.assistantItem,
            !reply.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, reply.phase != "commentary"
        else { return nil }
        return reply
    }

    static func isWrapUp(_ reply: ChatAssistantItem) -> Bool {
        reply.text.trimmingCharacters(in: .whitespacesAndNewlines).utf16.count < wrapUpLength
    }

    /// The replies a settled turn keeps in sight, by their place in the turn's rows (`closingReplies`). The closing
    /// answer is the last reply the CLI marked as the turn's final answer, else the last reply, also when housekeeping
    /// calls came after it. A short closing reply wraps up what came before, so the last longer reply before it stays in
    /// sight as well.
    private static func closingReplies(_ rows: [ChatTimelineEntry]) -> [Int] {
        let replies = rows.indices.compactMap { index in reply(rows[index]).map { (index: index, reply: $0) } }
        let finals = replies.filter { $0.reply.phase == "final_answer" }
        let candidates = finals.isEmpty ? replies : finals
        guard let closing = candidates.last else { return [] }
        let answer = isWrapUp(closing.reply) ? candidates.dropLast().last { !isWrapUp($0.reply) } : nil
        return answer.map { [$0.index, closing.index] } ?? [closing.index]
    }

    /// What stays in sight below the closing answer, by id: notes, images, and a call the person turned down with its
    /// denial, as an agent that stops on a refusal leaves them.
    private static func trailingRows(_ rows: ArraySlice<ChatTimelineEntry>) -> Set<String> {
        let refused = Set(
            rows.compactMap { row -> String? in
                guard row.kind == .message, case .approval(let approval)? = row.items.first?.item,
                    approval.decision == .deny
                else { return nil }
                return approval.toolUseId
            })
        let stays = rows.filter { row in
            if row.kind == .limit { return true }
            return switch row.items.first?.item {
            case .note(let note)? where row.kind == .message: note.message == nil
            case .approval(let approval)? where row.kind == .message: approval.decision == .deny
            case .tool(let tool)? where row.kind == .message: UiGeneratedImage.isGeneration(tool)
            case .tool(let tool)? where row.kind == .call: refused.contains(tool.toolUseId)
            case .tool(let tool)? where row.kind == .tools: row.items.count == 1 && refused.contains(tool.toolUseId)
            default: false
            }
        }
        return Set(stays.map(\.id))
    }

    /// Images, sub-agents and the to-do list stay a turn's visible result, and a workflow may still run after its turn
    /// ended. A compaction is never folded away, so a turn that only compacted shows its divider and no fold. Nor is a
    /// note that names tool servers the turn went without, since the answer above it may be wrong for that reason.
    private static func stands(_ row: ChatTimelineEntry) -> Bool {
        if row.kind == .todos { return true }
        // A turn the limit stopped shows so, also when it had said something before.
        if let run = row.limit { return run.failures.contains { $0.turn != nil } }
        return switch row.items.first?.item {
        case .compaction? where row.kind == .message: true
        case .tool(let tool)? where row.kind == .message:
            UiGeneratedImage.isGeneration(tool) || tool.workflow != nil && tool.state == .running
        case .subagent? where row.kind == .subagent: true
        case .note(let note)? where row.kind == .message: note.mcpServers?.isEmpty == false
        default: false
        }
    }

    /// The one list of a turn, where the agent began it. An agent sends the whole list at every change, so a row for
    /// each would repeat it.
    private static func todosRow(_ items: [ChatItemState], running: Bool) -> ChatTimelineEntry? {
        let updates = items.compactMap { record -> (record: ChatItemState, todos: [ChatTodo])? in
            guard record.item.parentToolUseID == nil, let tool = record.item.toolItem else { return nil }
            return ChatTodoList.todos(of: tool).map { (record, $0) }
        }
        guard let first = updates.first(where: { !$0.todos.isEmpty })?.record, let todos = updates.last?.todos,
            !todos.isEmpty
        else { return nil }
        return ChatTimelineEntry(
            id: first.id, kind: .todos, items: [first],
            todos: ChatTodoList(id: first.id, todos: todos, running: running))
    }

    private func callRow(_ call: ChatItemState, nested: Bool, holds: String? = nil) -> ChatTimelineEntry {
        var row = ChatTimelineEntry(id: call.id, kind: .call, items: [call])
        row.nested = nested
        row.expanded = openCalls.contains(call.id)
        row.holds = holds
        return row
    }

    /// The rows of a run of calls. A thought alone and a single call are lines of their own; two calls or more, or a
    /// call under a thought, are one line that lists them. A running call counts in that line from its start, so the line
    /// stays where it is while calls come and go.
    private func runRows(_ calls: [ChatItemState], thought: ChatItemState?) -> [ChatTimelineEntry] {
        guard let first = calls.first else {
            return thought.map { [ChatTimelineEntry(id: $0.id, kind: .message, items: [$0])] } ?? []
        }
        if calls.count == 1 && thought == nil { return [callRow(first, nested: false)] }
        let id = Self.groupID(first.id)
        // A call a person opened stays in sight when others join it. A failure does not open the group, whose line
        // counts it.
        let opened = calls.filter { openCalls.contains($0.id) }
        let opens = !opened.isEmpty
        let toggleID = opens ? Self.openByItself(id) : id
        let holder = expandedGroups.contains(id) || opened.count > 1 ? nil : opened.first?.id
        var group = ChatTimelineEntry(id: id, kind: .tools, items: calls)
        group.thought = thought
        group.toggleID = toggleID
        group.expanded = expandedGroups.contains(toggleID) != opens
        guard group.expanded else { return [group] }
        return [group] + calls.map { callRow($0, nested: true, holds: $0.id == holder ? id : nil) }
    }

    /// A stretch of Computer Use, or of work in browsers of its own, as one card. Thoughts between two calls are steps of it, and anything else between them
    /// is the rows it would be outside.
    private func runRow(
        _ kind: ChatRunKind, _ items: ArraySlice<ChatItemState>, stretch: ChatRunStretch, refusals: ChatLimitRefusals
    ) -> ChatTimelineEntry {
        var steps: [ChatItemState] = []
        var asides: [ChatRunAside] = []
        var passed: [ChatItemState] = []
        for item in items where !stretch.drawsNothing(item) {
            guard stretch.kind(of: item) != nil else {
                passed.append(item)
                continue
            }
            let thoughts = passed.filter { $0.item.thinkingItem != nil }
            let blank = Set(
                thoughts.filter {
                    $0.item.thinkingItem?.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty != false
                }.map(\.id))
            let rows =
                thoughts.count == passed.count
                ? []
                : rowsFor(
                    passed.filter { !blank.contains($0.id) }, todos: nil, children: [:], refusals: refusals,
                    settled: true)
            if let last = steps.last, !rows.isEmpty {
                asides.append(ChatRunAside(after: last.id, rows: rows))
            } else {
                steps += thoughts
            }
            steps.append(item)
            passed = []
        }
        var row = ChatTimelineEntry(id: kind.rowID(steps.first?.id ?? ""), kind: kind.row, items: steps)
        row.asides = asides
        row.expanded = expandedGroups.contains(row.id)
        guard !row.expanded else { return row }
        // A call a person opened stays in sight when the card goes on over it. The card opens from there only, since the
        // steps before it would push it out of view.
        let calls = asides.flatMap { aside in aside.tools.map { (id: $0.id, after: aside.after) } }
        let closed = calls.lastIndex { expandedGroups.contains(ChatComputerRun.closedKey(row.id, call: $0.id)) }
        row.openAfter =
            calls[(closed.map { $0 + 1 } ?? 0)...].first {
                openCalls.contains($0.id) || expandedGroups.contains(ChatComputerRun.heldKey(row.id, call: $0.id))
            }?.after
        row.expanded = row.openAfter != nil
        return row
    }

    /// `todos` is the turn's list, which stands in the place of the call that began it. `settled` says that nothing
    /// comes after these items.
    private func rowsFor(
        _ items: [ChatItemState], todos: ChatTimelineEntry?, children: [String: [ChatItemState]],
        refusals: ChatLimitRefusals, settled: Bool
    ) -> [ChatTimelineEntry] {
        var rows: [ChatTimelineEntry] = []
        var calls: [ChatItemState] = []
        // The thought before the calls, which titles them.
        var thought: ChatItemState?
        func flush() {
            rows += runRows(calls, thought: thought)
            calls = []
            thought = nil
        }
        let own = items.filter { $0.item.parentToolUseID == nil && !refusals.repeated.contains($0.id) }
        // Without tool lines there is no card either.
        let stretch = ChatRunStretch(
            hidesToolCalls ? [] : own, listID: todos?.id, limited: Set(refusals.runs.keys), settled: settled)
        var next = 0
        while next < own.count {
            let index = next
            let item = own[index]
            next += 1
            if let run = refusals.runs[item.id] {
                flush()
                rows.appendJoining(ChatTimelineEntry(id: run.id, kind: .limit, items: [item], limit: run))
                continue
            }
            let tool = item.item.toolItem
            if let tool, ChatTodoList.todos(of: tool) != nil {
                if let todos, item.id == todos.id {
                    flush()
                    rows.append(todos)
                }
                continue
            }
            if let kind = stretch.kind(of: item) {
                flush()
                let end = stretch.end(from: index)
                rows.append(runRow(kind, own[index...end], stretch: stretch, refusals: refusals))
                next = end + 1
                continue
            }
            if stretch.drawsNothing(item) { continue }
            if let tool {
                var row = ChatTimelineEntry(id: item.id, kind: .message, items: [item])
                if item.sent == nil && tool.workflow == nil {
                    if UiGeneratedImage.isGeneration(tool) {
                        // What led to a running image reads on the line of that call.
                        if tool.state == .running && calls.isEmpty {
                            row.thought = thought
                            thought = nil
                        }
                    } else if ChatSubagents.handbackReport(item.item) == nil {
                        // A sub-agent's `SubagentHandback` call reads as the report it carries rather than as a call.
                        calls.append(item)
                        continue
                    }
                }
                flush()
                rows.append(row)
                continue
            }
            flush()
            switch item.item {
            case .turn: continue
            case .subagent:
                let branch = ChatSubagentBranch(item, children: children)
                rows.append(ChatTimelineEntry(id: item.id, kind: .subagent, items: branch.records, branch: branch))
            case .assistant(let reply)
            where reply.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !reply.streaming:
                continue
            case .thinking(let thinking)
            where !thinking.streaming && !hidesToolCalls
                && !thinking.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty:
                // Held until the next item says whether calls follow it. Without words, or without the tool lines,
                // there is nothing for it to be the title of.
                thought = item
            default:
                if !item.item.isPending { rows.append(ChatTimelineEntry(id: item.id, kind: .message, items: [item])) }
            }
        }
        flush()
        return rows
    }
}

/// What an agent did between two steps of a card that gathers, such as a command it ran or a few words it said.
struct ChatRunAside: Equatable {
    /// The step it follows.
    let after: String
    /// The rows as the thread draws them anywhere else.
    let rows: [ChatTimelineEntry]

    /// Whether one of its rows is of this item.
    @MainActor func shows(_ itemID: String) -> Bool {
        rows.contains { row in row.id == itemID || row.items.contains { $0.id == itemID } }
    }

    /// Its calls. Those of an open run stand below that run as rows too.
    @MainActor var tools: [ChatToolItem] {
        rows.filter { $0.kind == .tools || $0.kind == .call && !$0.nested }.flatMap {
            $0.items.compactMap(\.item.toolItem)
        }
    }
}

/// How far the card of a run goes on: over other calls, thoughts, short replies and requests a person allowed, once
/// another call of its kind follows. Anything a person has to see, such as an error, a refusal or an answer of some
/// length, stands by itself. The rules are those of a card that gathers in `chat/logic/timeline.ts` of
/// `@adecore/agents-react`.
@MainActor private struct ChatRunStretch {
    private let items: [ChatItemState]
    /// The calls a card gathers, by tool use id.
    private let gathered: [String: ChatRunKind]
    /// The call that began the turn's to-do list, which has a card of its own.
    private let listID: String?
    private let limited: Set<String>
    /// The replies no card takes in: the last one before a person spoke again, and the one a settled turn ends on, also
    /// when calls came after it.
    private var standing: Set<String> = []

    init(_ items: [ChatItemState], listID: String?, limited: Set<String>, settled: Bool) {
        self.items = items
        self.listID = listID
        self.limited = limited
        gathered = Dictionary(
            items.compactMap { record in
                record.item.toolItem.flatMap { tool in ChatRunKind.of(tool).map { (tool.toolUseId, $0) } }
            }, uniquingKeysWith: { first, _ in first })
        guard !gathered.isEmpty else { return }
        var last: String?
        var lastAnswer: String?
        for record in items {
            if record.item.userItem != nil {
                standing.formUnion([last, lastAnswer].compactMap { $0 })
                last = nil
                lastAnswer = nil
            } else if let reply = record.item.assistantItem,
                !reply.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            {
                last = record.id
                if reply.phase != "commentary" { lastAnswer = record.id }
            }
        }
        if settled { standing.formUnion([last, lastAnswer].compactMap { $0 }) }
    }

    func kind(of record: ChatItemState) -> ChatRunKind? {
        record.item.toolItem.flatMap { gathered[$0.toolUseId] }
    }

    /// An answered request to run one of its calls says nothing the card does not.
    func drawsNothing(_ record: ChatItemState) -> Bool {
        guard case .approval(let approval) = record.item, let toolUseID = approval.toolUseId else { return false }
        return gathered[toolUseID] != nil
    }

    /// The place of the last call of the run that starts at `start`. What follows that call stands under the card until
    /// another one comes. A call of another kind has a card of its own.
    func end(from start: Int) -> Int {
        let kind = kind(of: items[start])
        var end = start
        for index in items.indices.dropFirst(start + 1) {
            if let other = self.kind(of: items[index]) {
                guard other == kind else { break }
                end = index
            } else if !drawsNothing(items[index]), !passes(items[index]) {
                break
            }
        }
        return end
    }

    private func passes(_ record: ChatItemState) -> Bool {
        guard !limited.contains(record.id) else { return false }
        switch record.item {
        case .thinking: return true
        case .tool(let tool):
            if ChatTodoList.todos(of: tool) != nil { return record.id != listID }
            return tool.workflow == nil && !UiGeneratedImage.isGeneration(tool)
                && ChatSubagents.handbackReport(record.item) == nil && record.sent == nil
        case .assistant(let reply):
            return !reply.streaming && reply.phase != "final_answer" && !standing.contains(record.id)
                && reply.ui?.isEmpty != false && !reply.text.contains("```") && ChatTimelineRows.isWrapUp(reply)
        case .approval(let approval): return approval.decision != .deny
        default: return false
        }
    }
}
