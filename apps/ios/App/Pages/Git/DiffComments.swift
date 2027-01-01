import Foundation
import Observation
import RuimtePulsar

/// The lines of a file a comment is about, as they read and were numbered when it was written, after
/// `diff-comment-rows.ts` of the desktop.
struct CommentedLines: Equatable {
    enum Side: String { case old, new }

    let side: Side
    /// One-based and inclusive, in the file as `side` has it.
    let startLine: Int
    let endLine: Int
    let lines: [String]
    /// The same stretch as a patch, when it takes in lines of both sides.
    var patch: [String]?
    /// The few lines above and below it, nearest first. Empty where they would fit another place just as well.
    var above: [String] = []
    var below: [String] = []
}

/// A row of a diff a person can comment on: a line of the file, never a hunk header.
struct DiffRow: Equatable {
    let line: GitPatchLine
    /// Whether lines the diff does not show stand between it and the row above.
    var afterGap = false

    /// The line's number in the new file, or in the old one for a removed line.
    var anchor: DiffAnchor? {
        line.new.map { DiffAnchor(side: .new, line: $0) } ?? line.old.map { DiffAnchor(side: .old, line: $0) }
    }

    func number(_ side: CommentedLines.Side) -> Int? { side == .new ? line.new : line.old }
}

/// A line of a file by its number, which still names it after the diff was read again.
struct DiffAnchor: Hashable {
    let side: CommentedLines.Side
    let line: Int
}

enum DiffCommentRules {
    private static let around = 3
    /// Stands in the quote where a selection runs over lines the diff does not show.
    private static let leftOut = "[lines the diff does not show]"

    static func rows(_ lines: [GitPatchLine]) -> [DiffRow] {
        var rows: [DiffRow] = []
        var gap = false
        for line in lines {
            switch line.kind {
            case .meta: continue
            case .hunk: gap = (line.gap ?? 0) > 0
            default:
                rows.append(DiffRow(line: line, afterGap: gap))
                gap = false
            }
        }
        return rows
    }

    /// The rows `from` to `to`, inclusive, as what a comment on them is about.
    static func commented(_ rows: [DiffRow], from: Int, to: Int) -> CommentedLines? {
        guard from <= to, rows.indices.contains(from), rows.indices.contains(to) else { return nil }
        let picked = Array(rows[from...to].enumerated())
        let side: CommentedLines.Side = picked.contains { $0.element.line.new != nil } ? .new : .old
        let own = picked.filter { $0.element.number(side) != nil }
        guard let start = own.first?.element.number(side), let end = own.last?.element.number(side) else { return nil }

        let quote = { (part: [(offset: Int, element: DiffRow)], text: (GitPatchLine) -> String) in
            part.flatMap { entry in
                (entry.offset > 0 && entry.element.afterGap ? [leftOut] : []) + [text(entry.element.line)]
            }
        }
        let known = known(rows, side)
        let lines = quote(own, \.text)
        let above = nearby(known, from: start - 1, step: -1)
        let below = nearby(known, from: end + 1, step: 1)
        return CommentedLines(
            side: side, startLine: start, endLine: end, lines: lines,
            patch: own.count == picked.count ? nil : quote(picked) { sign($0.kind) + $0.text },
            above: places(known, lines: lines, above: above, below: []).count == 1 ? above : [],
            below: places(known, lines: lines, above: [], below: below).count == 1 ? below : [])
    }

    /// The line a comment starts on in the diff as it is now: the only place where its lines stand with the ones
    /// around them. In doubt that is the line it was written on.
    static func currentStart(_ rows: [DiffRow], _ comment: CommentedLines) -> Int {
        let known = known(rows, comment.side)
        // A line outside the hunks may well be where it was.
        guard known[comment.startLine] != nil else { return comment.startLine }
        let places = places(known, lines: comment.lines, above: comment.above, below: comment.below)
        return places.count == 1 ? places[0] : comment.startLine
    }

    /// How a comment's lines stand in the diff as it is now.
    enum Standing: Equatable {
        case same
        /// Another text stands on its lines, and its own is nowhere else to be told apart.
        case changed
        /// The diff no longer shows its lines, which may still be as they were.
        case absent
    }

    static func standing(_ rows: [DiffRow], _ comment: CommentedLines) -> Standing {
        let known = known(rows, comment.side)
        let start = currentStart(rows, comment)
        guard known[start] != nil else { return .absent }
        // Lines the diff did not show have no text to hold against, so the parts around them are compared alone.
        let shown = comment.lines.split(separator: leftOut).map(Array.init)
        guard let first = shown.first, stands(known, at: start, step: 1, first) else { return .changed }
        guard shown.count > 1, let last = shown.last else { return .same }
        let end = start + comment.endLine - comment.startLine
        return stands(known, at: end - last.count + 1, step: 1, last) ? .same : .changed
    }

    /// The row a comment stands under: its last one, or the nearest above it while its own is not in the diff.
    static func row(_ rows: [DiffRow], _ comment: CommentedLines) -> Int {
        let end = currentStart(rows, comment) + comment.endLine - comment.startLine
        return max(0, rows.lastIndex { $0.number(comment.side).map { $0 <= end } ?? false } ?? 0)
    }

    private static func sign(_ kind: GitPatchLine.Kind) -> String {
        switch kind {
        case .added: "+"
        case .removed: "-"
        default: " "
        }
    }

    private static func known(_ rows: [DiffRow], _ side: CommentedLines.Side) -> [Int: String] {
        Dictionary(rows.compactMap { row in row.number(side).map { ($0, row.line.text) } }) { $1 }
    }

    private static func stands(_ known: [Int: String], at start: Int, step: Int, _ lines: [String]) -> Bool {
        lines.enumerated().allSatisfy { known[start + $0.offset * step] == $0.element }
    }

    private static func nearby(_ known: [Int: String], from start: Int, step: Int) -> [String] {
        var lines: [String] = []
        var at = start
        while lines.count < around, let text = known[at] {
            lines.append(text)
            at += step
        }
        return lines
    }

    /// The lines where a comment's own lines stand with those above or below it beside them.
    private static func places(_ known: [Int: String], lines: [String], above: [String], below: [String]) -> [Int] {
        known.keys.filter { at in
            stands(known, at: at, step: 1, lines)
                && (!above.isEmpty && stands(known, at: at - 1, step: -1, above)
                    || !below.isEmpty && stands(known, at: at + lines.count, step: 1, below))
        }
        .sorted()
    }
}

/// A comment a person put on lines of a diff, waiting to go to a chat with the others of its review.
struct DiffComment: Identifiable, Equatable {
    var id = UUID()
    /// Relative to the checkout, as the diff names it.
    let path: String
    let lines: CommentedLines
    var text: String

    /// `score.ts:24-31` where it stands now, for a person.
    func label(startLine: Int) -> String {
        let name = String(path.split(separator: "/").last ?? "")
        return Self.label(name: name, lines: lines, startLine: startLine)
    }

    static func label(name: String, lines: CommentedLines, startLine: Int) -> String {
        let range = range(name, startLine, startLine + lines.endLine - lines.startLine)
        return lines.side == .old
            ? String(localized: "\(range) before the change", comment: "%@ is a file with line numbers") : range
    }

    static func range(_ path: String, _ start: Int, _ end: Int) -> String {
        start == end ? "\(path):\(start)" : "\(path):\(start)-\(end)"
    }

    /// Every comment of a review as one message, file by file in the order of the lines, word for word the desktop's.
    /// `folder` is the checkout the paths count from, nil for the project's own folder.
    static func message(_ comments: [DiffComment], folder: String?, commit: String?) -> String {
        var paths: [String] = []
        for comment in comments where !paths.contains(comment.path) { paths.append(comment.path) }
        let sorted = paths.flatMap { path in
            comments.enumerated().filter { $0.element.path == path }
                .sorted { ($0.element.lines.startLine, $0.offset) < ($1.element.lines.startLine, $1.offset) }
                .map(\.element)
        }
        let place = folder.map { " in \($0)" } ?? ""
        // The files may have moved on since, while a commit never does.
        let heading =
            commit.map { "Comments on commit \($0.prefix(12))\(place):" }
            ?? "Comments on the changes\(place). The line numbers are from when each comment was written, so go by the quoted code:"
        return ([heading] + sorted.map(\.block)).joined(separator: "\n\n")
    }

    private var block: String {
        let range = Self.range(path, lines.startLine, lines.endLine)
        let heading = lines.side == .old ? "\(range) (before the change)" : range
        var body = (lines.patch ?? lines.lines).joined(separator: "\n")
        while body.hasSuffix("\n") { body.removeLast() }
        // One backtick longer than any run in the text, so the text never closes its own block.
        let longest = body.split { $0 != "`" }.map(\.count).max() ?? 0
        let fence = String(repeating: "`", count: max(3, longest + 1))
        return "\(heading)\n\(fence)\(lines.patch == nil ? "" : "diff")\n\(body)\n\(fence)\n\(text)"
    }
}

/// The comment being written: a new one on the lines a person picked, or an edit of one that waits.
struct DiffCommentDraft: Equatable {
    let path: String
    let lines: CommentedLines
    /// The first line picked, which the next one stretches the selection from; nil while an added comment is edited.
    var anchor: DiffAnchor?
    /// The added comment under edit.
    var editing: UUID?
    var text = ""

    var isEmpty: Bool { text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
}

/// The comments that wait to be sent, by checkout. In memory only: they wait for as long as the app runs.
@MainActor @Observable final class DiffReviews {
    /// One review per checkout, whichever of its files or scopes a diff shows. A commit is a review of its own, because
    /// its lines are not those of the checkout.
    struct Key: Hashable {
        let machineID: String
        let cwd: String
        let commit: String?
    }

    static let shared = DiffReviews()

    private var comments: [Key: [DiffComment]] = [:]
    private var drafts: [Key: DiffCommentDraft] = [:]

    func comments(_ review: Key) -> [DiffComment] { comments[review] ?? [] }
    func draft(_ review: Key) -> DiffCommentDraft? { drafts[review] }

    /// Picks a line, or stretches the selection to it from the first one picked in the same file. A second tap on a line
    /// that stands alone lets it go. What was typed stays, on the lines picked now.
    func pick(_ review: Key, path: String, rows: [DiffRow], at index: Int) {
        guard rows.indices.contains(index), let anchor = rows[index].anchor else { return }
        let current = drafts[review]
        guard current?.editing == nil else { return }
        let first = current.flatMap { draft in
            draft.path == path ? rows.firstIndex { $0.anchor == draft.anchor } : nil
        }
        if let current, let first, first == index, current.lines.startLine == current.lines.endLine, current.isEmpty {
            drafts[review] = nil
            return
        }
        let from = first ?? index
        guard let lines = DiffCommentRules.commented(rows, from: min(from, index), to: max(from, index)) else { return }
        drafts[review] = DiffCommentDraft(
            path: path, lines: lines, anchor: rows[from].anchor ?? anchor, text: current?.text ?? "")
    }

    func type(_ review: Key, _ text: String) { drafts[review]?.text = text }

    func edit(_ review: Key, _ comment: DiffComment) {
        drafts[review] = DiffCommentDraft(
            path: comment.path, lines: comment.lines, editing: comment.id, text: comment.text)
    }

    /// Adds the comment being written, or keeps the edit. False for one with nothing in it, which stays open.
    @discardableResult func save(_ review: Key) -> Bool {
        guard let draft = drafts[review], !draft.isEmpty else { return false }
        let text = draft.text.trimmingCharacters(in: .whitespacesAndNewlines)
        if let index = comments[review]?.firstIndex(where: { $0.id == draft.editing }) {
            comments[review]?[index].text = text
        } else {
            comments[review, default: []].append(DiffComment(path: draft.path, lines: draft.lines, text: text))
        }
        drafts[review] = nil
        return true
    }

    func cancel(_ review: Key) { drafts[review] = nil }

    /// Closes a card nothing was typed in, as the page it stands on goes away.
    func leave(_ review: Key) {
        if drafts[review]?.isEmpty == true { drafts[review] = nil }
    }

    func remove(_ review: Key, _ ids: Set<UUID>) {
        let kept = comments(review).filter { !ids.contains($0.id) }
        comments[review] = kept.isEmpty ? nil : kept
        if let editing = drafts[review]?.editing, ids.contains(editing) { drafts[review] = nil }
    }
}

/// Which chats the comments on a diff can go to.
struct DiffCommentTargets: Equatable {
    /// The chat of the worktree the diff is of, with the one whose draft takes it, which is its opener for an agent
    /// that takes no more work.
    struct Target: Identifiable, Hashable {
        let chat: ProjectAgent
        let goesTo: ProjectAgent

        var id: String { chat.id }

        /// What stands above the block in a draft that is not the agent's own.
        var preface: String { chat.id == goesTo.id ? "" : "About the work of the agent \"\(chat.title)\":\n\n" }
    }

    let own: Target?
    let here: [Target]
    let others: [Target]

    /// `worktree` is nil for the project folder and a repository in it.
    init(agents: [ProjectAgent], cwd: String, worktree: GitWorktree?) {
        let targets = agents.filter { $0.kind == .chat }.compactMap { chat in
            ProjectAgents.writtenTo(chat.id, among: agents).map { Target(chat: chat, goesTo: $0) }
        }
        let place = worktree ?? GitWorktree(path: cwd, branch: "")
        let inside = worktree == nil ? [] : targets.filter { $0.chat.isIn(place) }
        own = inside.first { $0.id == worktree?.nodeId } ?? (inside.count == 1 ? inside[0] : nil)
        here = inside
        // A hidden agent elsewhere is only offered while it works.
        others = targets.filter { target in
            !inside.contains { $0.id == target.id } && (!target.chat.isHidden || target.chat.isAtWork)
        }
    }
}
