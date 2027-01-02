import RuimtePulsar
import RuimteTransport
import SwiftUI
import UIKit

struct ChatFileChange: Equatable, Identifiable {
    var id: String { path }
    let path: String
    var diff: String
    var added: Int
    var deleted: Int
    var omitted: String?
    /// How many changes a call reported for the file, which a card built from them says instead of the lines.
    var edits = 1
}

enum ChatFileChanges {
    /// Whether `fromTool` finds any, without counting a line: a rebuild asks this of every edit in the thread.
    static func hasChanges(_ tool: ChatToolItem) -> Bool {
        (tool.changes ?? []).contains { !$0.diff.isEmpty } || !replacements(name: tool.name, input: tool.input).isEmpty
    }

    static func fromTool(_ tool: ChatToolItem) -> [ChatFileChange] {
        let patches = (tool.changes ?? []).filter { !$0.diff.isEmpty }
        if !patches.isEmpty { return patches.map { counted(path: $0.path, diff: $0.diff) } }
        return fromInput(name: tool.name, input: tool.input)
    }

    /// An approval carries the changes its call would make in its input, which has no schema of its own.
    static func fromApproval(_ approval: ChatApprovalItem) -> [ChatFileChange] {
        let patches = approval.input.list("changes").filter { !$0.text("diff").isEmpty }
        if !patches.isEmpty { return patches.map(fromJSON) }
        return fromInput(name: approval.toolName, input: approval.input)
    }

    /// The heads a turn started and ended on, cut short, when the branch moved under it: its diff then also holds what
    /// came in with the move.
    static func baseMoved(_ turn: ChatTurnItem) -> (from: String, to: String)? {
        guard let from = turn.checkpointHead, let to = turn.checkpointHeadAfter, from != to else { return nil }
        return (String(from.prefix(7)), String(to.prefix(7)))
    }

    static func fromFile(_ file: ChatTurnItemCheckpointDiffFilesItem) -> ChatFileChange {
        ChatFileChange(
            path: file.path, diff: file.diff, added: Int(file.added), deleted: Int(file.deleted),
            omitted: file.omitted?.rawValue)
    }

    /// The file an `Edit`, `Write` or `MultiEdit` call changes, from its input, as `toolFileEdit` in
    /// `@adecore/agent-contracts` reads it: nothing for another tool and for a call that names no `file_path` or, for
    /// `MultiEdit`, no `edits` list.
    private static func fromInput(name: String, input: JSONValue) -> [ChatFileChange] {
        guard let path = input["file_path"]?.stringValue else { return [] }
        return replacements(name: name, input: input).map {
            replacement(path: path, before: $0.before, after: $0.after)
        }
    }

    private static func replacements(name: String, input: JSONValue) -> [(before: String, after: String)] {
        guard input.objectValue != nil, input["file_path"]?.stringValue != nil else { return [] }
        switch name {
        case "Edit": return [(input.text("old_string"), input.text("new_string"))]
        case "Write": return [("", input.text("content"))]
        case "MultiEdit":
            guard let edits = input["edits"]?.arrayValue else { return [] }
            return edits.filter { $0.objectValue != nil }.map { ($0.text("old_string"), $0.text("new_string")) }
        default: return []
        }
    }

    private static func fromJSON(_ value: JSONValue) -> ChatFileChange {
        var change = counted(path: value.text("path"), diff: value.text("diff"))
        if let added = value["added"]?.numberValue { change.added = Int(added) }
        if let deleted = value["deleted"]?.numberValue { change.deleted = Int(deleted) }
        change.omitted = value["omitted"]?.stringValue
        return change
    }

    /// A change that says only its diff, counted from the diff's own lines.
    private static func counted(path: String, diff: String) -> ChatFileChange {
        let counts = patchCounts(diff)
        return ChatFileChange(path: path, diff: diff, added: counts.added, deleted: counts.removed)
    }

    /// The lines a patch adds and removes. A hunk says how many lines it holds, so a changed line that reads as a file
    /// header counts and a real header does not; a patch without any hunk is counted by its signs alone.
    static func patchCounts(_ patch: String) -> (added: Int, removed: Int) {
        let hunk = #/^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/#
        let lines = patch.components(separatedBy: "\n")
        guard lines.contains(where: { $0.hasPrefix("@@") && $0.firstMatch(of: hunk) != nil }) else {
            return (
                lines.count { $0.hasPrefix("+") && !$0.hasPrefix("+++") },
                lines.count { $0.hasPrefix("-") && !$0.hasPrefix("---") }
            )
        }
        var before = 0
        var after = 0
        var added = 0
        var removed = 0
        for line in lines {
            if before <= 0 && after <= 0 {
                if line.hasPrefix("@@"), let header = line.firstMatch(of: hunk) {
                    before = header.1.flatMap { Int($0) } ?? 1
                    after = header.2.flatMap { Int($0) } ?? 1
                }
            } else if line.hasPrefix("+") {
                after -= 1
                added += 1
            } else if line.hasPrefix("-") {
                before -= 1
                removed += 1
            } else if !line.hasPrefix("\\") {
                before -= 1
                after -= 1
            }
        }
        return (added, removed)
    }

    // Past this many lines a side, counting is not worth the time it takes a row to draw.
    private static let countedLines = 400

    /// How many lines a call added and removed, for the end of its line: from the patches its CLI reported, else from the
    /// text it replaced. Nil for a call that changes no file, and for a replacement too long to count.
    static func changedLines(_ tool: ChatToolItem) -> (added: Int, removed: Int)? {
        let patches = (tool.changes ?? []).filter { !$0.diff.isEmpty }
        if !patches.isEmpty {
            return patches.map { patchCounts($0.diff) }.reduce((0, 0)) { ($0.0 + $1.added, $0.1 + $1.removed) }
        }
        let counts = replacements(name: tool.name, input: tool.input).map {
            lineCounts(textLines($0.before), textLines($0.after))
        }
        guard !counts.isEmpty, !counts.contains(where: { $0 == nil }) else { return nil }
        return counts.compactMap { $0 }.reduce((0, 0)) { ($0.0 + $1.added, $0.1 + $1.removed) }
    }

    /// Nil for a replacement too long to count.
    private static func lineCounts(_ old: [String], _ new: [String]) -> (added: Int, removed: Int)? {
        guard old.isEmpty || max(old.count, new.count) <= countedLines else { return nil }
        let common = commonLines(old, new)
        return (new.count - common, old.count - common)
    }

    private static func textLines(_ text: String) -> [String] {
        guard !text.isEmpty else { return [] }
        return (endsLine(text) ? String(text.unicodeScalars.dropLast()) : text).components(separatedBy: "\n")
    }

    /// By the byte, since Swift reads the end of a Windows line as one character.
    private static func endsLine(_ text: String) -> Bool { text.utf8.last == UInt8(ascii: "\n") }

    /// By the bytes, since Swift calls two ways to store the same letter equal and an edit may change only that.
    private static func sameLine(_ first: String, _ second: String) -> Bool {
        first.utf8.count == second.utf8.count && first.utf8.elementsEqual(second.utf8)
    }

    /// How many lines the two texts have in common, in order.
    private static func commonLines(_ before: [String], _ after: [String]) -> Int {
        guard !before.isEmpty, !after.isEmpty else { return 0 }
        var row = [Int](repeating: 0, count: after.count + 1)
        for line in before {
            var diagonal = 0
            for index in after.indices {
                let above = row[index + 1]
                row[index + 1] = sameLine(line, after[index]) ? diagonal + 1 : max(above, row[index])
                diagonal = above
            }
        }
        return row[after.count]
    }

    static func grouped(_ changes: [ChatFileChange]) -> [ChatFileChange] {
        var files: [ChatFileChange] = []
        var positions: [String: Int] = [:]
        for change in changes {
            if let index = positions[change.path] {
                files[index].diff += "\n" + change.diff
                files[index].added += change.added
                files[index].deleted += change.deleted
                files[index].edits += change.edits
            } else {
                positions[change.path] = files.count
                files.append(change)
            }
        }
        return files
    }

    private static func replacement(path: String, before: String, after: String) -> ChatFileChange {
        let old = textLines(before)
        let new = textLines(after)
        let counts = lineCounts(old, new)
        var lines = counts == nil ? old.map { "-" + $0 } + new.map { "+" + $0 } : diffLines(old, new)
        // The end of the last line is no line of its own, and it may be all that changes. Nearly every new
        // file ends with one, so there it goes without saying.
        if !before.isEmpty, endsLine(before) != endsLine(after) {
            let comment: StaticString = "Under a diff of a replaced fragment"
            lines.append(
                "\\ "
                    + (endsLine(before)
                        ? String(localized: "Final newline removed", comment: comment)
                        : String(localized: "Final newline added", comment: comment)))
        }
        // Provider edits describe a replacement fragment, not the complete file or its line numbers.
        let diff =
            String(localized: "Replacement", comment: "Header of a diff that shows a replaced fragment") + "\n"
            + lines.joined(separator: "\n")
        return ChatFileChange(
            path: path, diff: diff, added: counts?.added ?? new.count, deleted: counts?.removed ?? old.count)
    }

    /// The lines of a diff without hunks: what stays, and of each change what went before what came.
    private static func diffLines(_ old: [String], _ new: [String]) -> [String] {
        var removed = Set<Int>()
        var added = Set<Int>()
        for change in new.difference(from: old, by: sameLine) {
            switch change {
            case .remove(let offset, _, _): removed.insert(offset)
            case .insert(let offset, _, _): added.insert(offset)
            }
        }
        var lines: [String] = []
        var position = 0
        for (offset, line) in old.enumerated() {
            guard !removed.contains(offset) else {
                lines.append("-" + line)
                continue
            }
            while added.contains(position) {
                lines.append("+" + new[position])
                position += 1
            }
            lines.append(" " + line)
            position += 1
        }
        return lines + new[position...].map { "+" + $0 }
    }
}

struct ChatDiffView: View {
    let diff: String
    @State private var showAll = false
    @Environment(\.dynamicTypeSize) private var typeSize
    private var lines: [String] { diff.components(separatedBy: "\n") }
    var body: some View {
        let lines = lines
        let shown = showAll ? lines : Array(lines.prefix(400))
        let width = MonospacedWidth.widest(shown, typeSize: typeSize) + 24
        VStack(alignment: .leading, spacing: 0) {
            ScrollView(.horizontal) {
                LazyVStack(alignment: .leading, spacing: 0) {
                    ForEach(Array(shown.enumerated()), id: \.offset) { _, line in
                        Text(line.isEmpty ? " " : line)
                            .font(.system(.caption, design: .monospaced)).textSelection(.enabled)
                            .fixedSize(horizontal: true, vertical: false)
                            .foregroundStyle(
                                line.hasPrefix("+")
                                    ? MobileStyle.positive
                                    : line.hasPrefix("-") ? MobileStyle.statusError : MobileStyle.muted
                            )
                            .padding(.horizontal, 12).padding(.vertical, 2)
                            .frame(minWidth: width, maxWidth: .infinity, alignment: .leading)
                            .background(
                                line.hasPrefix("+")
                                    ? MobileStyle.positive.opacity(0.08)
                                    : line.hasPrefix("-") ? MobileStyle.statusError.opacity(0.08) : .clear
                            )
                    }
                }.fixedSize(horizontal: true, vertical: false)
            }
            .fixedSize(horizontal: false, vertical: true)
            if lines.count > 400 && !showAll {
                ChatExpansionButton(expanding: true) {
                    showAll = true
                } label: {
                    Text("Show all \(lines.count) lines")
                }.font(.caption).frame(minHeight: 44).padding(
                    .horizontal, 12)
            }
        }
        .contextMenu {
            Button(String(localized: "Copy diff"), lucideIcon: "file-diff") { UIPasteboard.general.string = diff }
        }
    }
}

/// A file of a changes card on one line, which opens its diff under it.
struct ChatFileChangeView: View {
    let change: ChatFileChange
    /// Whether a line separates the file from what is above it in the card.
    var ruled = true
    /// Offered by a file whose diff the thread held back, which then reads the turn's whole diff.
    var whole: ChatFileChangeWhole? = nil
    /// Built from what the calls reported rather than a checkpoint, whose line counts say nothing about the file.
    var reported = false
    @State private var expanded = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if ruled { ChatCardRule() }
            ChatExpansionButton(expanding: !expanded) {
                expanded.toggle()
            } label: {
                HStack(spacing: ChatLineMetrics.gap) {
                    Image(lucide: expanded ? "chevron-down" : "chevron-right", size: 12)
                        .foregroundStyle(MobileStyle.faint).frame(width: ChatLineMetrics.gutter)
                    Text(change.path).font(.system(.caption, design: .monospaced)).foregroundStyle(MobileStyle.text)
                        .lineLimit(1).truncationMode(.middle)
                    Spacer(minLength: 0)
                    Group {
                        if reported {
                            Text("\(change.edits) edits")
                        } else {
                            ChatLineCounts(added: change.added, deleted: change.deleted)
                        }
                    }
                    .fixedSize()
                }
                .font(.caption).monospacedDigit().foregroundStyle(MobileStyle.muted)
                .padding(.horizontal, ChatLineMetrics.cardPadding).frame(minHeight: ChatLineMetrics.height)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityValue(expanded ? "Expanded" : "Collapsed")
            if expanded {
                ChatCardRule()
                if let omitted = change.omitted {
                    Text(omitted == "binary" ? "Binary file, no diff" : "Too large to show")
                        .font(.caption).foregroundStyle(MobileStyle.muted).padding(12)
                } else if let whole, change.diff.isEmpty {
                    ChatWholeBar(
                        whole: whole.state, label: "Show full diff", failedLabel: "Could not load the full diff",
                        read: whole.read
                    )
                    .padding(.horizontal, 12)
                } else {
                    ChatDiffView(diff: change.diff)
                }
            }
        }
    }
}

/// The turn's whole diff, which every held-back file of its card offers and one read fills in for all of them.
struct ChatFileChangeWhole {
    let state: ChatWhole<ChatTurnItemCheckpointDiff>
    let read: () async throws -> ChatTurnItemCheckpointDiff?
}

struct ChatCardRule: View {
    var body: some View { Rectangle().fill(MobileStyle.border).frame(height: 1) }
}

/// The files a settled turn changed, as a card that opens to a line per file.
struct ChatChangedFilesRow: View {
    let turn: ChatItemState
    let tools: [ChatItemState]
    let client: any MachineRequesting
    let chatID: String
    @State private var work = RemotePageState()
    @State private var fetched: ChatTurnItemCheckpointDiff?
    @State private var fetchedOnce = false
    @State private var expanded = false
    @State private var whole = ChatWhole<ChatTurnItemCheckpointDiff>()
    private var item: ChatTurnItem? { turn.item.turnItem }
    private var stored: ChatTurnItemCheckpointDiff? { whole.value ?? item?.checkpointDiff }
    /// The checkpoint's diff while it has files; a turn without one falls back to what its calls reported.
    private var checkpointFiles: [ChatFileChange]? {
        guard let diff = stored ?? fetched, !diff.files.isEmpty else { return nil }
        return ChatFileChanges.grouped(diff.files.map(ChatFileChanges.fromFile))
    }
    private var files: [ChatFileChange] {
        checkpointFiles
            ?? ChatFileChanges.grouped(tools.compactMap(\.item.toolItem).flatMap(ChatFileChanges.fromTool))
    }

    var body: some View {
        let files = files
        let reported = checkpointFiles == nil
        let moved = item.flatMap(ChatFileChanges.baseMoved)
        VStack(alignment: .leading, spacing: 0) {
            if !files.isEmpty || work.loading || work.problem != nil {
                card(files, reported: reported, moved: reported ? nil : moved)
            }
        }.task(id: turn.id) { await load() }
    }

    private func card(_ files: [ChatFileChange], reported: Bool, moved: (from: String, to: String)?) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            if !files.isEmpty {
                let truncated = !reported && (stored ?? fetched)?.truncated == true
                ChatLineCard(open: expanded, press: .folds { expanded.toggle() }, framed: false) {
                    Image(lucide: "file-text", size: ChatLineMetrics.icon)
                } words: {
                    Text(
                        truncated
                            ? String(localized: "\(files.count)+ files changed", comment: "At least this many files")
                            : String(localized: "\(files.count) files changed")
                    )
                    .chatLineName()
                    if moved != nil {
                        Text("the branch moved", comment: "On the card of the files a turn changed, lowercase")
                            .foregroundStyle(MobileStyle.statusNeedsYou).chatLineAside()
                    } else if !expanded {
                        Text(verbatim: Self.names(files)).chatLineCode().chatLineAside()
                    }
                } side: {
                    if !reported {
                        ChatLineCounts(
                            added: files.reduce(0) { $0 + $1.added }, deleted: files.reduce(0) { $0 + $1.deleted })
                    }
                } content: {
                    if let moved {
                        Text(
                            "The branch moved from \(moved.from) to \(moved.to) this turn. Changes that came in with it count too."
                        )
                        .font(.footnote).foregroundStyle(MobileStyle.muted).chatCardBody()
                    }
                    let whole = heldBack
                    ForEach(files) { change in
                        ChatFileChangeView(change: change, ruled: false, whole: whole, reported: reported)
                    }
                    Spacer().frame(height: 8)
                }
            }
            if work.loading { ProgressView("Loading changes…").font(.caption).padding(12) }
            if let problem = work.problem {
                VStack(alignment: .leading, spacing: 4) {
                    Text(problem).font(.caption).foregroundStyle(MobileStyle.muted)
                    Button("Retry") { Task { await load() } }.frame(minHeight: 44)
                }.padding(.horizontal, 12).padding(.top, 8)
            }
        }
        .modifier(ChatCardFrame())
    }

    // The names a closed card still has room for on one line.
    private static let namesShown = 3

    private static func names(_ files: [ChatFileChange]) -> String {
        files.prefix(namesShown).map { ($0.path as NSString).lastPathComponent }.joined(separator: ", ")
    }

    /// The whole diff behind a card whose later files the thread held back, until it is read.
    private var heldBack: ChatFileChangeWhole? {
        guard let item, item.checkpointDiffRef != nil, whole.value == nil else { return nil }
        let client = client
        let chatID = chatID
        let turnID = item.turnId ?? item.id
        return ChatFileChangeWhole(state: whole) {
            try await ChatWholeReads.turnDiff(client: client, chatID: chatID, turnID: turnID)
        }
    }

    private func load() async {
        guard stored == nil, !fetchedOnce, let item, item.checkpoint != nil, !work.loading else { return }
        await work.read { stillTheLatest in
            let diff = try await ChatWholeReads.turnDiff(
                client: client, chatID: chatID, turnID: item.turnId ?? item.id)
            try stillTheLatest()
            fetched = diff
            // A turn whose diff is empty still counts as read: a second attempt would answer the same.
            fetchedOnce = true
        }
    }
}
