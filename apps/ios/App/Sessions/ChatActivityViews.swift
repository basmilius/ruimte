import RuimtePulsar
import RuimteShared
import SwiftUI

struct ChatLiveLabel: View {
    let text: AttributedString
    var active = true
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    init(text: String, active: Bool = true) {
        self.init(attributed: AttributedString(text), active: active)
    }

    init(attributed: AttributedString, active: Bool = true) {
        self.text = attributed
        self.active = active
    }

    var body: some View {
        Text(text)
            .foregroundStyle(MobileStyle.muted)
            .overlay {
                if active && !reduceMotion {
                    ChatLiveSheen()
                        .mask(Text(text))
                        .accessibilityHidden(true)
                        .allowsHitTesting(false)
                }
            }
    }
}

/// The light that passes over words while something works.
private struct ChatLiveSheen: UIViewRepresentable {
    func makeUIView(context: Context) -> ChatLiveSheenView { ChatLiveSheenView() }

    func updateUIView(_ view: ChatLiveSheenView, context: Context) {}
}

final class ChatLiveSheenView: LoopingLayersView {
    private let light = CAGradientLayer()

    override init(frame: CGRect) {
        super.init(frame: frame)
        light.startPoint = CGPoint(x: 0, y: 0.5)
        light.endPoint = CGPoint(x: 1, y: 0.5)
        layer.addSublayer(light)
        // A layer keeps the color it got, so the other appearance needs a new one.
        registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (view: Self, _) in view.setNeedsLayout() }
    }

    override func place() {
        let color = UIColor(MobileStyle.text).resolvedColor(with: traitCollection)
        let clear = color.withAlphaComponent(0)
        light.colors = [clear.cgColor, color.cgColor, clear.cgColor]
        // Rests beside the words, where nothing of it shows.
        light.frame = bounds.offsetBy(dx: -1.5 * bounds.width, dy: 0)
    }

    override func loop() {
        let pass = CABasicAnimation(keyPath: "transform.translation.x")
        pass.fromValue = 0
        pass.toValue = 3 * bounds.width
        pass.loops(every: 1.6, frames: 30)
        light.add(pass, forKey: "pass")
    }
}

struct ChatElapsed: View {
    let startedAt: Double
    var clock = false
    /// The words around the time, which say it in one sentence.
    var words: (String) -> String = { $0 }
    @Environment(\.scenePhase) private var scenePhase

    @State private var visible = false

    var body: some View {
        TimelineView(.animation(minimumInterval: 1, paused: !visible || scenePhase != .active)) { context in
            let elapsed = max(0, context.date.timeIntervalSince1970 * 1000 - startedAt)
            let value = clock ? Format.clockDuration(milliseconds: elapsed) : Format.elapsedShort(milliseconds: elapsed)
            Text(words(value)).monospacedDigit()
        }
        .onAppear { visible = true }
        .onDisappear { visible = false }
    }
}

/// The header of a turn: how long it takes or took and what it did, over a hairline that sets it apart from its work.
/// The status (the counts, and on a turn the agent opened by itself how long it took) goes under the title where a phone
/// has no room for both.
private struct ChatTurnHeader<Icon: View, Title: View, Status: View>: View {
    var icon: Icon?
    @ViewBuilder var title: Title
    @ViewBuilder var status: Status

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(alignment: .firstTextBaseline, spacing: ChatLineMetrics.gap) {
                lead
                status.lineLimit(1)
            }
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline, spacing: ChatLineMetrics.gap) { lead }
                status.padding(.leading, icon == nil ? 0 : ChatLineMetrics.indent)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .font(.footnote).monospacedDigit().foregroundStyle(MobileStyle.muted)
        .frame(maxWidth: .infinity, minHeight: ChatLineMetrics.height, alignment: .leading)
        .padding(.bottom, 8)
        .overlay(alignment: .bottom) { ChatCardRule() }
        .contentShape(Rectangle())
    }

    @ViewBuilder private var lead: some View {
        if let icon {
            icon.frame(width: ChatLineMetrics.gutter).centeredOnFirstLine(of: .footnote)
        }
        title.foregroundStyle(MobileStyle.text).lineLimit(1)
    }
}

extension ChatTurnCounts {
    /// "6 steps · 1 thought · 1 error", without the zeros. The errors come last, where their color closes the line.
    func line(canceled: Int = 0, thinkingTokens: Double? = nil) -> AttributedString {
        let errors = errors - canceled
        var parts = [
            steps > 0 ? String(localized: "\(steps) steps", comment: "What a turn of an agent did") : nil,
            thoughts > 0 ? String(localized: "\(thoughts) thoughts", comment: "What a turn of an agent did") : nil,
            questions > 0 ? String(localized: "\(questions) questions") : nil,
            subagents > 0 ? String(localized: "\(subagents) sub-agents") : nil,
            tasks > 0 ? String(localized: "\(tasks) tasks", comment: "Tasks an agent gave to other agents") : nil,
            messages > 0 ? String(localized: "\(messages) messages") : nil,
        ].compactMap { $0.map { AttributedString($0) } }
        if errors > 0 {
            var words = AttributedString(String(localized: "\(errors) errors", comment: "What a turn of an agent did"))
            words.foregroundColor = MobileStyle.statusError
            parts.append(words)
        }
        if let thinkingTokens {
            parts.append(
                AttributedString(
                    String(
                        localized: "thinking, ~\(Format.tokens(thinkingTokens)) tokens",
                        comment: "Follows how long a turn has worked so far. %@ is a compact number, like 12K")))
        }
        return parts.enumerated().reduce(into: AttributedString()) { line, part in
            if part.offset > 0 { line += AttributedString(" · ") }
            line += part.element
        }
    }
}

extension ChatPresentation {
    /// The failed tasks of a turn that were canceled, which only a task's own record says and which is no error.
    func canceledTasks(_ counts: ChatTurnCounts?) -> Int {
        counts?.failedTasks.count { agentSources?.tasks?.task($0)?.status == .cancelled } ?? 0
    }
}

/// The header of a running turn, in the place its settled one takes: a spinner while it works, a yellow pause while it
/// waits on the person, and that its machine is gone, which the desktop says elsewhere.
struct ChatWorkingRow: View {
    let entry: ChatTimelineEntry
    let presentation: ChatPresentation

    var body: some View {
        let startedAt = entry.startedAt ?? presentation.startedAt
        let waiting = presentation.connected ? presentation.waitingSince : nil
        let tokens = presentation.thinkingTokens(turn: entry.turnID)
        let counts =
            entry.counts?.line(canceled: presentation.canceledTasks(entry.counts), thinkingTokens: tokens) ?? ""
        if let start = entry.start?.item.turnItem {
            // Why it went on leads the line, and the spinner already says it works, so only the time follows.
            let header = ChatTurnHeader(icon: mark(waiting: waiting != nil)) {
                Text(ChatPresentation.agentTurnLabel(start))
            } status: {
                HStack(alignment: .firstTextBaseline, spacing: 0) {
                    if !presentation.connected {
                        Text("Connection lost")
                    } else if let waiting {
                        ChatElapsed(startedAt: waiting) {
                            String(localized: "Waiting for you, \($0)", comment: "%@ is how long, as 1m 21s")
                        }
                    } else if let startedAt {
                        ChatElapsed(startedAt: startedAt)
                    }
                    if !counts.characters.isEmpty { Text(ChatTurnStatus.separator + counts) }
                }
            }
            ChatTurnOpener(task: start.taskToolUseId, presentation: presentation) { header }
                .accessibilityIdentifier("chat.working")
        } else {
            ChatTurnHeader(icon: mark(waiting: waiting != nil)) {
                if !presentation.connected {
                    Text("Connection lost")
                } else if let waiting {
                    ChatElapsed(startedAt: waiting) {
                        String(localized: "Waiting for you, \($0)", comment: "%@ is how long, as 1m 21s")
                    }
                } else if let startedAt {
                    ChatElapsed(startedAt: startedAt) {
                        String(localized: "Working, \($0)", comment: "%@ is how long a turn works so far, as 1m 58s")
                    }
                }
            } status: {
                if !counts.characters.isEmpty { Text(counts) }
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("chat.working")
        }
    }

    @ViewBuilder private func mark(waiting: Bool) -> some View {
        if !presentation.connected {
            Image(lucide: "wifi-off", size: 14).foregroundStyle(MobileStyle.muted)
        } else if waiting {
            Image(lucide: "circle-pause", size: 14).foregroundStyle(MobileStyle.statusNeedsYou)
        } else {
            Spinner(size: 14).foregroundStyle(MobileStyle.statusRunning)
        }
    }
}

/// The header of a settled turn, with the work folded behind it. One that hides nothing is a label.
struct ChatTurnFoldRow: View {
    let entry: ChatTimelineEntry
    let presentation: ChatPresentation

    var body: some View {
        if let record = entry.items.first, let turn = record.item.turnItem {
            let turnID = turn.turnId ?? turn.id
            let counts = entry.counts?.line(canceled: presentation.canceledTasks(entry.counts)) ?? ""
            let label = ChatPresentation.turnLabel(turn, items: entry.items.map(\.item))
            if let start = entry.start?.item.turnItem {
                let task = start.taskToolUseId.flatMap { $0.isEmpty ? nil : $0 }
                let header = ChatTurnHeader(icon: startMark(start)) {
                    Text(ChatPresentation.agentTurnLabel(start))
                } status: {
                    Text(ChatTurnStatus.took(turn, label: label) + counts.prefixed(by: ChatTurnStatus.separator))
                }
                // A line that folds can open the sub-agent behind it only from its menu.
                if entry.expandable {
                    fold(header, turnID: turnID)
                        .modifier(
                            ChatForkMenu(
                                presentation: presentation, turnID: record.id,
                                openAgent: task.map { task in { presentation.openSubagent(toolUseID: task) } }))
                } else {
                    ChatTurnOpener(task: task, presentation: presentation) { header }
                        .modifier(ChatForkMenu(presentation: presentation, turnID: record.id))
                }
            } else {
                let header = ChatTurnHeader(
                    icon: entry.expandable
                        ? Image(lucide: entry.expanded ? "chevron-down" : "chevron-right", size: 12) : nil
                ) {
                    Text(label).foregroundStyle(turn.state == .error ? MobileStyle.statusError : MobileStyle.text)
                } status: {
                    if !counts.characters.isEmpty { Text(counts) }
                }
                Group {
                    if entry.expandable {
                        fold(header, turnID: turnID)
                    } else {
                        header.accessibilityElement(children: .combine)
                    }
                }
                .modifier(ChatForkMenu(presentation: presentation, turnID: record.id))
            }
        }
    }

    private func fold(_ header: some View, turnID: String) -> some View {
        ChatExpansionButton(expanding: !entry.expanded) {
            presentation.toggleTurn(turnID)
        } label: {
            header
        }
        .buttonStyle(.plain)
        .accessibilityValue(entry.expanded ? "Expanded" : "Collapsed")
    }

    /// The agent's mark, which gives way to the chevron while the work stands open.
    private func startMark(_ start: ChatTurnItem) -> Image {
        if entry.expanded { return Image(lucide: "chevron-down", size: 12) }
        return Image(lucide: start.wakeup == true ? "clock" : "bot", size: ChatLineMetrics.icon)
    }
}

/// The words after the label of a turn the agent opened by itself.
enum ChatTurnStatus {
    static let separator = AttributedString(" · ")

    /// Why the agent went on already leads the line, so a turn that went well says only how long it took.
    static func took(_ turn: ChatTurnItem, label: String) -> AttributedString {
        guard turn.state != .done else {
            return AttributedString(
                Format.elapsedShort(milliseconds: (turn.endedAt ?? turn.createdAt) - turn.createdAt))
        }
        var words = AttributedString(label)
        if turn.state == .error { words.foregroundColor = MobileStyle.statusError }
        return words
    }
}

extension AttributedString {
    /// Nothing for an empty text, so a line without counts ends without a separator.
    fileprivate func prefixed(by prefix: AttributedString) -> AttributedString {
        characters.isEmpty ? self : prefix + self
    }
}

/// A header that took in the line of why the agent went on, and leads to the sub-agent whose work woke the turn.
private struct ChatTurnOpener<Content: View>: View {
    let task: String?
    let presentation: ChatPresentation
    @ViewBuilder var content: Content

    var body: some View {
        if let task, !task.isEmpty {
            Button {
                presentation.openSubagent(toolUseID: task)
            } label: {
                content
            }
            .buttonStyle(.plain)
        } else {
            content.accessibilityElement(children: .combine)
        }
    }
}

/// What the model thought, on the line of its heading or its first sentence; opening it adds the rest.
struct ChatThinkingRow: View {
    let item: ChatThinkingItem
    @AppStorage(Settings.chatStreaming) private var streamingMode
    @State private var expanded = false

    var body: some View {
        if item.streaming {
            // Whole, the thought stays behind its placeholder until it is done.
            let live = streamingMode == .whole ? "" : ChatThought.line(item.text)
            ChatLine {
                Spinner(size: ChatLineMetrics.icon).foregroundStyle(MobileStyle.statusRunning)
            } words: {
                Text(live.isEmpty ? String(localized: "Thinking…") : live).lineLimit(1)
                    .foregroundStyle(MobileStyle.text)
            } side: {
                ChatElapsed(startedAt: item.createdAt)
            }
        } else {
            settled
        }
    }

    private var settled: some View {
        let duration = Format.elapsedShort(milliseconds: (item.endedAt ?? item.createdAt) - item.createdAt)
        let stopped = item.stopped == true
        let thought = ChatThought.split(item.text)
        let opens = !thought.body.isEmpty
        return VStack(alignment: .leading, spacing: 0) {
            ChatLine(open: expanded && opens, press: opens ? .folds { expanded.toggle() } : .none) {
                Image(lucide: "brain", size: ChatLineMetrics.icon)
            } words: {
                if thought.title.isEmpty {
                    Text(stopped ? "Stopped thinking after \(duration)" : "Thought for \(duration)").lineLimit(1)
                } else {
                    Text(thought.title).lineLimit(opens && !expanded ? 1 : nil).multilineTextAlignment(.leading)
                }
            } side: {
                if !thought.title.isEmpty {
                    Text(
                        stopped
                            ? String(localized: "stopped after \(duration)", comment: "A thought that was cut off")
                            : duration
                    )
                    .monospacedDigit()
                }
            }
            if expanded && opens { ChatThoughtBody(text: thought.body).chatLineBody() }
        }
    }
}

struct ChatThoughtBody: View {
    let text: String

    var body: some View {
        MarkdownMessage(text: text).font(.footnote).foregroundStyle(MobileStyle.muted)
    }
}

/// Whether a call stands open, kept by the thread, so it survives the call joining a run or settling.
struct ChatCallFold {
    let open: Bool
    let toggle: () -> Void
}

/// One call on a line, with what it was asked and what it answered behind it. A running one counts its time and
/// prints only once a person opens it, so a line never grows by itself.
struct ChatToolRow: View {
    let item: ChatToolItem
    /// Whether the call waits on a person's answer to an approval of it, when its clock is not running yet.
    var awaitingApproval = false
    /// Listed under the line of the run it belongs to.
    var nested = false
    /// The fold the thread keeps; a row of a sub-agent's step keeps its own.
    var fold: ChatCallFold?
    @State private var own = false
    private var running: Bool { item.state == .running }

    var body: some View {
        let tail = running ? ChatToolPresentation.tail(item) : []
        let opens = ChatToolBody.opens(item) || !tail.isEmpty
        let expanded = opens && (fold?.open ?? own)
        let failed = ChatToolPresentation.failed(item)
        VStack(alignment: .leading, spacing: 0) {
            ChatLine(
                tone: running && awaitingApproval ? .waiting : failed ? .failed : nil, open: expanded,
                press: opens ? .folds { toggle() } : .none
            ) {
                if running {
                    ChatRunningMark(waiting: awaitingApproval)
                } else {
                    ChatToolMarkView(mark: ChatToolPresentation.mark(item))
                }
            } words: {
                ChatCallWords(item: item, live: running)
            } side: {
                if running {
                    ChatRunningSide(
                        waiting: awaitingApproval, startedAt: item.progress?.startedAt ?? item.createdAt)
                } else {
                    ChatCallOutcome(item: item, failed: failed)
                }
            }
            // The suffixes `readImagePath` on the desktop draws, without SVG, which UIImage cannot.
            if item.state == .done, let path = ChatToolPresentation.readImagePath(item),
                !path.lowercased().hasSuffix(".svg")
            {
                ChatInlineImage(
                    resource: .object(["kind": .string("file"), "path": .string(path)]),
                    name: (path as NSString).lastPathComponent
                )
                .chatLineBody()
            }
            if expanded {
                ChatToolBodyView(item: item, tail: tail)
                    // Under a run the hairline already sets it in, and a phone has no width to give twice.
                    .padding(.leading, nested ? 0 : ChatLineMetrics.indent).padding(.top, 2).padding(.bottom, 8)
            }
        }
        .chatLineChildren(nested)
    }

    private func toggle() {
        if let fold { fold.toggle() } else { own.toggle() }
    }
}

/// The mark of what runs now: a spinner, or a hand while it waits on the person.
private struct ChatRunningMark: View {
    let waiting: Bool

    var body: some View {
        if waiting {
            Image(lucide: "hand", size: ChatLineMetrics.icon)
        } else {
            Spinner(size: ChatLineMetrics.icon).foregroundStyle(MobileStyle.statusRunning)
        }
    }
}

private struct ChatRunningSide: View {
    let waiting: Bool
    let startedAt: Double

    var body: some View {
        if waiting {
            Text("waiting for you", comment: "On a call that waits on a person's approval, lowercase")
                .foregroundStyle(MobileStyle.statusNeedsYou)
        } else {
            ChatElapsed(startedAt: startedAt)
        }
    }
}

/// How a settled call went, at the end of its line: only what is not the ordinary outcome, and the lines an edit
/// changed.
private struct ChatCallOutcome: View {
    let item: ChatToolItem
    let failed: Bool

    var body: some View {
        if failed {
            let code = ChatToolBody.exitCode(ChatToolPresentation.resultText(item.output) ?? "").code
            Text(
                code.map { String(localized: "exit \($0)", comment: "%lld is the exit code of a command, lowercase") }
                    ?? String(localized: "failed", comment: "On the line of a call, lowercase")
            )
            .foregroundStyle(MobileStyle.statusError)
        } else if item.stopped == true {
            Text("interrupted", comment: "On the line of a call that was cut off, lowercase")
        } else if ChatToolPresentation.inBackground(item) {
            Text("background", comment: "A sub-agent that runs in the background, lowercase")
        } else if item.state == .done, let lines = ChatFileChanges.changedLines(item) {
            ChatLineCounts(added: lines.added, deleted: lines.removed)
        }
    }
}

/// The words of a call. The icon already says what kind a known tool is, so its line opens with the file, the command
/// or the pattern itself; an MCP tool is named after its server, and a tool without an icon of its own keeps its name.
private struct ChatCallWords: View {
    let item: ChatToolItem
    let live: Bool
    /// Whether something stands before it on the line, so it may be left out where it does not fit.
    var trailing = false

    var body: some View {
        if let run = RuimteCommandLook.run(of: item) {
            Text(RuimteCommandLook.title(run)).foregroundStyle(tone).lineLimit(1).layoutPriority(2)
            if !run.detail.isEmpty { ChatCommandDetail(run: run).chatLineAside() }
            ForEach(RuimteCommandLook.tags(run), id: \.self) { tag in
                Text(tag).font(.caption2).foregroundStyle(MobileStyle.muted).lineLimit(1)
                    .padding(.horizontal, 6).padding(.vertical, 1)
                    .background(MobileStyle.hover, in: RoundedRectangle(cornerRadius: 4))
                    .layoutPriority(1)
            }
        } else {
            let line = ChatLineWords.flat(ChatToolPresentation.lineDetail(item))
            let mcp = ChatToolPresentation.mcpTool(item.name)
            if mcp != nil || line.isEmpty || !ChatToolPresentation.known(item.name) {
                Text(mcp?.server ?? item.name).foregroundStyle(tone).lineLimit(1).layoutPriority(2)
            }
            if let mcp { Text(mcp.tool).foregroundStyle(tone).chatLineCode().layoutPriority(1) }
            if !line.isEmpty {
                let said =
                    ChatToolPresentation.inBackground(item)
                    && ChatToolPresentation.command(item).map(ChatLineWords.flat) != line
                Text(line).foregroundStyle(tone)
                    .font(said ? .footnote : .system(.caption, design: .monospaced)).lineLimit(1)
                    .truncationMode(ChatToolPresentation.summaryIsPath(item) ? .middle : .tail)
                    .chatLineAside(droppable: trailing || mcp != nil || !ChatToolPresentation.known(item.name))
                    .accessibilityLabel(
                        ChatToolPresentation.known(item.name) && mcp == nil ? "\(item.name), \(line)" : line)
            }
        }
    }

    private var tone: Color { live ? MobileStyle.text : MobileStyle.muted }
}

/// A run of calls as one line, "4 files, 2 searches"; opening it lists every call under it. The thought that led to
/// them comes first where there is one, and the count follows it. While a call runs the line says which and for how
/// long, in the same place.
struct ChatToolGroupRow: View {
    let entry: ChatTimelineEntry
    let presentation: ChatPresentation

    var body: some View {
        let tools = entry.items.compactMap(\.item.toolItem)
        let running = tools.filter { $0.state == .running }
        let waiting = running.contains { presentation.awaitingApproval.contains($0.toolUseId) }
        let thought = entry.thought?.item.thinkingItem.map { ChatThought.split($0.text) }
        let summary = ChatToolPresentation.groupLabel(tools).attributed
        VStack(alignment: .leading, spacing: 0) {
            ChatLine(
                tone: waiting ? .waiting : nil, open: entry.expanded,
                press: .folds { presentation.toggleGroup(entry.toggleID ?? entry.id) }
            ) {
                if !running.isEmpty {
                    ChatRunningMark(waiting: waiting)
                } else if thought != nil {
                    Image(lucide: "brain", size: ChatLineMetrics.icon)
                } else {
                    ChatToolMarkView(mark: ChatToolPresentation.groupMark(tools))
                }
            } words: {
                if let thought {
                    Text(thought.title).lineLimit(entry.expanded ? nil : 1).multilineTextAlignment(.leading)
                        .fontWeight(entry.expanded ? .medium : .regular)
                        .foregroundStyle(entry.expanded ? MobileStyle.text : MobileStyle.muted)
                        // Folded, a long count leaves room for the start of the thought. Opened, the thought goes first.
                        .frame(minWidth: entry.expanded ? nil : 60, alignment: .leading)
                        .layoutPriority(entry.expanded ? 2 : 0)
                    Text(summary).foregroundStyle(MobileStyle.faint).chatLineAside().layoutPriority(1)
                } else {
                    Text(summary).lineLimit(1).layoutPriority(1)
                    // Opened, the running call has a line of its own.
                    if !entry.expanded { runningWords(running) }
                }
            } side: {
                if let failures = ChatToolPresentation.groupFailures(tools) {
                    Text(failures).foregroundStyle(MobileStyle.statusError)
                }
                if !running.isEmpty {
                    ChatRunningSide(
                        waiting: waiting,
                        startedAt: running.map { $0.progress?.startedAt ?? $0.createdAt }.min() ?? 0)
                }
            }
            .monospacedDigit()
            if entry.expanded, let thought, !thought.body.isEmpty {
                ChatThoughtBody(text: thought.body)
                    .padding(.leading, ChatLineMetrics.nestedIndent).padding(.bottom, 6)
                    .frame(maxWidth: .infinity, alignment: .leading).chatLineChildren()
            }
        }
    }

    @ViewBuilder private func runningWords(_ running: [ChatToolItem]) -> some View {
        if running.count > 1 {
            Text("\(running.count) running").chatLineAside()
        } else if let tool = running.first {
            ChatCallWords(item: tool, live: false, trailing: true)
        }
    }
}

struct ChatToolMarkView: View {
    let mark: ChatToolMark
    private let size = ChatLineMetrics.icon

    var body: some View {
        switch mark {
        case .lucide(let name): Image(lucide: name, size: size)
        case .ruimte:
            Image("RuimteMark").resizable().frame(width: size, height: size).accessibilityHidden(true)
        }
    }
}

/// A `ruimte-context` call from the word that says what it does, with the ids of views and nodes of the chat's
/// project drawn as their titles.
struct ChatCommandDetail: View {
    let run: RuimteCommandRun
    @Environment(\.chatContent) private var context

    var body: some View {
        let parts = RuimteCommandLook.detailParts(run, names: names)
        Self.text(parts)
            .font(.system(.caption, design: .monospaced))
            .textRenderer(ChatNamePillRenderer())
            .accessibilityLabel(Text(verbatim: Self.spoken(parts)))
    }

    private var names: [String: ChatCommandName] {
        guard let context, let workspace = context.workspace else { return [:] }
        let names = RuimteCommandLook.projectNames(workspace.storedViews)
        // A chat of another project keeps its ids, since the ids it names are not in this one.
        return names[context.chatID] == nil ? [:] : names
    }

    private static func text(_ parts: [ChatCommandDetailPart]) -> Text {
        parts.reduce(Text(verbatim: "")) { output, part in
            switch part {
            case .text(let text):
                return Text("\(output)\(Text(verbatim: text))")
            case .name(let name):
                let pill = Text("\(Text(Image(lucide: name.icon, size: 11)))\(Text(verbatim: " \(name.name)"))")
                    .font(.caption).foregroundStyle(MobileStyle.text).customAttribute(ChatNamePill())
                return Text("\(output)\(pill)")
            }
        }
    }

    private static func spoken(_ parts: [ChatCommandDetailPart]) -> String {
        parts.map { part in
            switch part {
            case .text(let text): text
            case .name(let name): name.name
            }
        }.joined()
    }
}

private struct ChatNamePill: TextAttribute {}

/// Draws a frame behind each name, so a title reads as a reference and not as part of the command.
private struct ChatNamePillRenderer: TextRenderer {
    func draw(layout: Text.Layout, in context: inout GraphicsContext) {
        for line in layout {
            var frame: CGRect?
            for run in line {
                if run[ChatNamePill.self] != nil {
                    frame = frame?.union(run.typographicBounds.rect) ?? run.typographicBounds.rect
                } else if let pill = frame {
                    fill(pill, in: &context)
                    frame = nil
                }
            }
            if let frame { fill(frame, in: &context) }
            for run in line { context.draw(run) }
        }
    }

    private func fill(_ rect: CGRect, in context: inout GraphicsContext) {
        let shape = RoundedRectangle(cornerRadius: 4).path(in: rect.insetBy(dx: -3, dy: -1))
        context.fill(shape, with: .color(MobileStyle.hover))
        context.stroke(shape, with: .color(MobileStyle.border), lineWidth: 1)
    }
}
