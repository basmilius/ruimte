import SwiftUI

/// A line of a patch with its numbers on both sides; a hunk header has neither.
struct GitPatchLine: Equatable {
    enum Kind { case context, added, removed, hunk, meta }

    let kind: Kind
    let text: String
    var old: Int?
    var new: Int?
    /// On a hunk after the first, how many unchanged lines lie between it and the one before.
    var gap: Int?
}

enum GitPatch {
    static func lines(_ diff: String) -> [GitPatchLine] {
        var result: [GitPatchLine] = []
        var old = 0
        var new = 0
        var inHunk = false
        let body = diff.hasSuffix("\n") ? String(diff.dropLast()) : diff
        for raw in body.components(separatedBy: "\n") {
            if raw.hasPrefix("@@") {
                let numbers = raw.split(separator: " ").dropFirst().prefix(2).map {
                    Int($0.dropFirst().split(separator: ",").first ?? "") ?? 0
                }
                let start = numbers.count > 1 ? numbers[1] : 0
                let gap = inHunk ? max(0, start - new) : nil
                old = numbers.first ?? 0
                new = start
                inHunk = true
                result.append(GitPatchLine(kind: .hunk, text: raw, gap: gap))
            } else if raw.hasPrefix("diff ") || !inHunk {
                // `---` and `+++` name the file only here; in a hunk they are changes to a line of `--` or `++`.
                inHunk = false
                result.append(GitPatchLine(kind: .meta, text: raw))
            } else if raw.hasPrefix("\\") {
                // "\ No newline at end of file" is git's note, not a line of the file.
                continue
            } else if raw.hasPrefix("+") {
                result.append(GitPatchLine(kind: .added, text: String(raw.dropFirst()), new: new))
                new += 1
            } else if raw.hasPrefix("-") {
                result.append(GitPatchLine(kind: .removed, text: String(raw.dropFirst()), old: old))
                old += 1
            } else {
                result.append(GitPatchLine(kind: .context, text: String(raw.dropFirst()), old: old, new: new))
                old += 1
                new += 1
            }
        }
        return result
    }

    /// Old and new side by side: a run of removed lines pairs with the run of added lines after it.
    static func pairs(_ lines: [GitPatchLine]) -> [(GitPatchLine?, GitPatchLine?)] {
        var result: [(GitPatchLine?, GitPatchLine?)] = []
        var index = 0
        while index < lines.count {
            let line = lines[index]
            switch line.kind {
            case .removed, .added:
                var removed: [GitPatchLine] = []
                var added: [GitPatchLine] = []
                while index < lines.count, lines[index].kind == .removed {
                    removed.append(lines[index])
                    index += 1
                }
                while index < lines.count, lines[index].kind == .added {
                    added.append(lines[index])
                    index += 1
                }
                for row in 0..<max(removed.count, added.count) {
                    result.append((row < removed.count ? removed[row] : nil, row < added.count ? added[row] : nil))
                }
            case .meta:
                index += 1
            default:
                result.append((line, line))
                index += 1
            }
        }
        return result
    }
}

/// A patch as the desktop draws one: Stacked, old above new, or Split, side by side, as a person chose under
/// Files and Git. A phone held upright has no room for two columns, so Split shows as Stacked there.
struct GitPatchView: View {
    let diff: String
    /// Takes comments on its lines; nil for a patch that only shows.
    var commenting: PatchCommenting?
    @AppStorage(Settings.diffLayout) private var layout
    @Environment(\.horizontalSizeClass) private var horizontal
    @Environment(\.verticalSizeClass) private var vertical
    @Environment(\.dynamicTypeSize) private var typeSize

    private static let numberWidth: CGFloat = 34
    private static let numberSpacing: CGFloat = 8

    private var splits: Bool { layout == "split" && (horizontal == .regular || vertical == .compact) }

    var body: some View {
        let lines = GitPatch.lines(diff)
        let widest = MonospacedWidth.widest(
            lines.lazy.filter { $0.kind != .hunk && $0.kind != .meta }.map(\.text), typeSize: typeSize)
        let column = Self.numberWidth + Self.numberSpacing + widest
        let comments = commenting.map { PatchComments(lines: lines, commenting: $0) }
        // Selection stays on every line: iOS selects within one text anyway, and a lazy stack keeps it cheap.
        LazyVStack(alignment: .leading, spacing: 0) {
            if splits {
                ForEach(Array(GitPatch.pairs(lines).enumerated()), id: \.offset) { _, pair in
                    HStack(spacing: 0) {
                        cell(pair.0, side: .removed, widest: widest)
                            .modifier(PatchLineTap(line: pair.0, comments: comments))
                            .frame(minWidth: column, maxWidth: .infinity, alignment: .leading)
                        MobileStyle.hairline.frame(width: 1)
                        cell(pair.1, side: .added, widest: widest)
                            .modifier(PatchLineTap(line: pair.1, comments: comments))
                            .frame(minWidth: column, maxWidth: .infinity, alignment: .leading)
                    }
                    comments?.cards(under: [pair.0, pair.1])
                }
            } else {
                ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
                    if line.kind != .meta {
                        cell(line, side: nil, widest: widest)
                            .modifier(PatchLineTap(line: line, comments: comments))
                        comments?.cards(under: [line])
                    }
                }
            }
        }
        .font(.system(.caption, design: .monospaced))
        .textSelection(.enabled)
    }

    @ViewBuilder private func cell(_ line: GitPatchLine?, side: GitPatchLine.Kind?, widest: CGFloat) -> some View {
        if let line, line.kind == .hunk {
            // The first hunk's header says nothing a reader needs; between two, the lines left out.
            if let gap = line.gap, gap > 0 {
                HStack(spacing: 6) {
                    Text(verbatim: "\u{22EF}")
                    Text("\(gap) unchanged lines")
                }
                .foregroundStyle(MobileStyle.muted)
                .padding(.leading, Self.numberWidth + Self.numberSpacing)
                .padding(.vertical, 6)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        } else if let line {
            let number = side == .removed ? line.old : side == .added ? line.new : (line.new ?? line.old)
            HStack(alignment: .firstTextBaseline, spacing: Self.numberSpacing) {
                Text(number.map(String.init) ?? "").foregroundStyle(MobileStyle.muted)
                    .frame(width: Self.numberWidth, alignment: .trailing)
                Text(line.text.isEmpty ? " " : line.text)
                    .foregroundStyle(MobileStyle.text)
                    .fixedSize(horizontal: true, vertical: false)
                    .frame(minWidth: widest, maxWidth: .infinity, alignment: .leading)
            }
            .padding(.vertical, 1)
            .background(ground(line.kind))
        } else {
            Color.clear.frame(height: 1)
        }
    }

    private func ground(_ kind: GitPatchLine.Kind) -> Color {
        switch kind {
        case .added: MobileStyle.positive.opacity(0.2)
        case .removed: MobileStyle.statusError.opacity(0.2)
        default: .clear
        }
    }
}

/// The comments on one file of a diff, placed among its lines as they are now.
private struct PatchComments {
    let commenting: PatchCommenting
    let rows: [DiffRow]
    /// By the row they stand under.
    private let placed: [DiffAnchor: [DiffComment]]
    private let picked: Set<DiffAnchor>

    @MainActor init(lines: [GitPatchLine], commenting: PatchCommenting) {
        self.commenting = commenting
        let rows = DiffCommentRules.rows(lines)
        self.rows = rows
        let own = DiffReviews.shared.comments(commenting.review).filter { $0.path == commenting.path }
        placed =
            rows.isEmpty
            ? [:]
            : Dictionary(grouping: own) {
                rows[DiffCommentRules.row(rows, $0.lines)].anchor ?? DiffAnchor(side: .new, line: 0)
            }
        let draft = DiffReviews.shared.draft(commenting.review)
        picked = draft.flatMap { $0.path == commenting.path ? Self.anchors(rows, $0.lines) : nil } ?? []
    }

    func isPicked(_ line: GitPatchLine) -> Bool {
        DiffRow(line: line).anchor.map(picked.contains) ?? false
    }

    @MainActor func pick(_ line: GitPatchLine) {
        guard let index = rows.firstIndex(where: { $0.line == line }) else { return }
        DiffReviews.shared.pick(commenting.review, path: commenting.path, rows: rows, at: index)
    }

    @MainActor @ViewBuilder func cards(under lines: [GitPatchLine?]) -> some View {
        let anchors = Set(lines.compactMap { $0.flatMap { DiffRow(line: $0).anchor } })
        if !placed.isEmpty {
            ForEach(anchors.sorted { $0.side == .old && $1.side == .new }.flatMap { placed[$0] ?? [] }) { comment in
                DiffCommentCard(
                    review: commenting.review, comment: comment,
                    startLine: DiffCommentRules.currentStart(rows, comment.lines),
                    standing: DiffCommentRules.standing(rows, comment.lines))
            }
        }
    }

    /// Every row a selection runs over, those of the other side between its lines included.
    private static func anchors(_ rows: [DiffRow], _ lines: CommentedLines) -> Set<DiffAnchor> {
        let start = DiffCommentRules.currentStart(rows, lines)
        let end = start + lines.endLine - lines.startLine
        guard let first = rows.firstIndex(where: { $0.number(lines.side) == start }),
            let last = rows.lastIndex(where: { $0.number(lines.side) == end }), first <= last
        else { return [] }
        return Set(rows[first...last].compactMap(\.anchor))
    }
}

/// A tap on a line of the file picks it for a comment.
private struct PatchLineTap: ViewModifier {
    let line: GitPatchLine?
    let comments: PatchComments?

    func body(content: Content) -> some View {
        if let comments, let line, line.kind != .hunk, line.kind != .meta {
            let picked = comments.isPicked(line)
            content
                .background(picked ? MobileStyle.accent.opacity(0.28) : .clear)
                .overlay(alignment: .leading) {
                    if picked { MobileStyle.accent.frame(width: 3) }
                }
                .contentShape(Rectangle())
                .onTapGesture { comments.pick(line) }
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(picked ? [.isButton, .isSelected] : .isButton)
                .accessibilityHint("Picks this line for a comment")
        } else {
            content
        }
    }
}

/// Files and Git: how a diff lays out and whether it opens with whitespace changes, and whether hidden and ignored
/// files show.
struct FilesAndGitSettingsPage: View {
    @AppStorage(Settings.diffLayout) private var layout
    @AppStorage(Settings.showHiddenFiles) private var hidden
    @AppStorage(Settings.showWhitespace) private var whitespace

    var body: some View {
        PageList {
            PageGroup(String(localized: "Diff layout")) {
                option("stacked", String(localized: "Stacked"), String(localized: "One column, old above new"))
                option("split", String(localized: "Split"), String(localized: "Old and new side by side"))
            }
            PageNote(
                text: String(
                    localized:
                        "On an upright iPhone, Split shows as Stacked."
                ))
            PageGroup(String(localized: "Diff")) {
                Toggle(String(localized: "Show whitespace changes"), isOn: $whitespace)
                    .padding(.horizontal, PageMetrics.margin)
                    .frame(minHeight: PageMetrics.compactRow)
            }
            PageGroup(String(localized: "Files")) {
                Toggle(String(localized: "Show hidden and ignored files"), isOn: $hidden)
                    .padding(.horizontal, PageMetrics.margin)
                    .frame(minHeight: PageMetrics.compactRow)
            }
        }
        .navigationTitle(String(localized: "Files and Git"))
        .navigationBarTitleDisplayMode(.inline)
    }

    private func option(_ value: String, _ title: String, _ detail: String) -> some View {
        Button {
            layout = value
        } label: {
            PageRow(title: title, subtitle: detail) {
                EmptyView()
            } trailing: {
                if layout == value { LucideIcon(name: "check", size: 16).foregroundStyle(MobileStyle.text) }
            }
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(layout == value ? .isSelected : [])
    }
}
