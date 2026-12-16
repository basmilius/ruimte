import RuimtePulsar
import RuimteTransport
import SwiftUI

struct GitConflictTarget: Hashable, Identifiable {
    let cwd: String
    let path: String

    var id: String { "\(cwd)\u{0}\(path)" }
}

/// What a pull, a merge or a rebase left behind in one checkout: every file that waits on a person, and
/// the operation itself, which is only finished or taken back from here.
struct GitConflictsPage: View {
    let client: any MachineRequesting
    let session: GitConflictSession
    @State private var confirmAbort = false

    var body: some View {
        PageList {
            GitConflictStatusRows(client: client, session: session)
                .padding(.horizontal, PageMetrics.margin)
            if !session.loaded {
                MobileLoadingRow(String(localized: "Loading")).frame(maxWidth: .infinity).padding()
            } else {
                files
                if session.operation != nil {
                    PageNote(
                        text: session.entries.isEmpty
                            ? String(localized: "All files resolved.")
                            : String(localized: "\(session.entries.count) files left."))
                }
            }
        }
        .navigationTitle(String(localized: "Conflicts"))
        .modifier(PhoneSubtitle(text: GitConflictModel.subtitle(session)))
        .navigationBarTitleDisplayMode(.inline)
        .pageBottomBar {
            if let operation = session.operation {
                Button(role: .destructive) {
                    confirmAbort = true
                } label: {
                    Label(GitConflictModel.abortLabel(operation), lucideIcon: "ban")
                }
                .disabled(session.busy)
                Spacer(minLength: 0)
                Button {
                    Task { await session.finish(client: client, action: "continue") }
                } label: {
                    Label(GitConflictModel.continueLabel(operation), lucideIcon: "git-merge")
                }
                .disabled(session.busy || !session.entries.isEmpty)
            }
        }
        .toolbar {
            ToolbarItem {
                let text = session.entries.filter { $0.kind == .text }.map(\.path)
                Button(String(localized: "Ask an agent about every file"), lucideIcon: "sparkles") {
                    Task { await session.ask(client: client, paths: text) }
                }.disabled(session.busy || text.isEmpty)
            }
        }
        .task(id: session.cwd) {
            await RemotePageLifecycle.run(
                client: client, events: [.gitStatus], matches: { $0.text("cwd") == session.cwd },
                watch: { GitPanel.watch(cwd: session.cwd) }, load: { await session.load(client: client) }
            )
        }
        .refreshable { await session.load(client: client) }
        .modifier(
            GitAbortConfirmation(operation: session.operation ?? "merge", isPresented: $confirmAbort) {
                Task { await session.finish(client: client, action: "abort") }
            })
    }

    @ViewBuilder private var files: some View {
        PageGroup("\(session.ours) against \(session.theirs)") {
            if session.entries.isEmpty {
                ContentUnavailableView(
                    String(localized: "No conflicts left"), lucideIcon: "circle-check",
                    description: Text(
                        session.operation.map {
                            String(
                                localized: "All resolved. Finish the \($0) below.",
                                comment: "%@ is a git operation: merge, rebase, cherry-pick or revert")
                        } ?? String(localized: "Nothing to resolve.")))
            }
            ForEach(session.entries) { entry in
                NavigationLink {
                    GitConflictFilePage(client: client, session: session, path: entry.path)
                } label: {
                    fileRow(entry)
                }
                .buttonStyle(.plain)
                .disabled(session.busy)
            }
            let ready = session.ready
            if ready.count > 1 {
                Button {
                    Task { await session.save(client: client, paths: ready) }
                } label: {
                    PageRow(title: String(localized: "Mark \(ready.count) files resolved")) {
                        PageGlyph(icon: "check")
                    }
                }
                .buttonStyle(.plain)
                .disabled(session.busy)
            }
        }
    }

    private func fileRow(_ entry: GitConflictSession.Entry) -> some View {
        let open = session.openCount(entry.path)
        return PageRow(
            title: (entry.path as NSString).lastPathComponent,
            subtitle: open.map {
                $0 == 0
                    ? String(localized: "Resolved", comment: "A conflicted file") : String(localized: "\($0) conflicts")
            } ?? entry.path
        ) {
            PageGlyph(
                icon: open == 0 ? "circle-check" : "triangle-alert",
                color: open == 0 ? MobileStyle.statusIdle : MobileStyle.statusNeedsYou)
        } trailing: {
            PageChevron()
        }
        .accessibilityElement(children: .combine)
    }
}

struct GitConflictStatusRows: View {
    let client: any MachineRequesting
    let session: GitConflictSession

    var body: some View {
        if let run = session.agentRun {
            GitBusyRow(
                text: String(
                    localized:
                        "Asking an agent: \((run.path as NSString).lastPathComponent), \(run.done + 1) of \(run.total)"),
                cancel: { Task { await session.cancelAgent(client: client) } })
        } else if session.busy {
            GitBusyRow(text: session.progress ?? String(localized: "Working"))
        }
        if let problem = session.problem {
            Label(problem, lucideIcon: "triangle-alert").foregroundStyle(MobileStyle.statusError)
        }
        if let note = session.note {
            Text(note).font(.caption).foregroundStyle(MobileStyle.muted)
        }
    }
}

/// The question before a halfway operation is taken back, since what was resolved goes with it.
struct GitAbortConfirmation: ViewModifier {
    let operation: String
    @Binding var isPresented: Bool
    let onAbort: () -> Void

    func body(content: Content) -> some View {
        content.alert(
            "Abort the \(operation)?", isPresented: $isPresented
        ) {
            Button(GitConflictModel.abortLabel(operation), role: .destructive, action: onAbort)
            Button("Cancel", role: .cancel) {}
        } message: {
            Text(
                "The checkout goes back to how it was before the \(operation). What was resolved so far is lost.",
                comment: "%@ is a git operation: merge, rebase, cherry-pick or revert")
        }
    }
}

private struct GitBlockEdit: Identifiable {
    let block: Int?
    let text: String
    var id: Int { block ?? -1 }
}

/// One unmerged file. The stretches that merge by themselves are folded; every conflict shows both sides
/// and what it stands at, and nothing is written until the file is marked resolved.
struct GitConflictFilePage: View {
    let client: any MachineRequesting
    let session: GitConflictSession
    let path: String
    @State private var editing: GitBlockEdit?
    @State private var confirmDrop = false
    @Environment(\.dismiss) private var dismiss

    private var file: GitConflictFile? { session.files[path] }
    private var draft: GitConflictDraft { session.draft(path) }

    var body: some View {
        PageList {
            GitConflictStatusRows(client: client, session: session)
                .padding(.horizontal, PageMetrics.margin)
            if let file {
                if file.whole {
                    whole(file)
                } else {
                    summary(file)
                    ForEach(file.blocks.indices, id: \.self) { index in
                        if file.blocks[index].kind == .conflict {
                            GitConflictBlockView(
                                block: file.blocks[index],
                                number: (file.conflictIndexes.firstIndex(of: index) ?? 0) + 1,
                                total: file.conflictIndexes.count, answer: draft.answers[index], ours: session.ours,
                                theirs: session.theirs, busy: session.busy,
                                onAnswer: { session.answer(path, block: index, lines: $0) },
                                onClear: { session.clear(path, block: index) },
                                onEdit: {
                                    editing = GitBlockEdit(
                                        block: index, text: draft.lines(of: index, in: file).joined(separator: "\n"))
                                })
                        } else {
                            GitMergedBlockView(
                                kind: file.blocks[index].kind, lines: draft.lines(of: index, in: file),
                                edited: draft.answers[index] != nil
                            ) {
                                editing = GitBlockEdit(
                                    block: index, text: draft.lines(of: index, in: file).joined(separator: "\n"))
                            }
                        }
                    }
                }
            } else if session.problem == nil {
                MobileLoadingRow(String(localized: "Reading the file")).frame(maxWidth: .infinity).padding()
            }
        }
        .navigationTitle((path as NSString).lastPathComponent)
        .modifier(PhoneSubtitle(text: GitConflictModel.subtitle(session)))
        .navigationBarTitleDisplayMode(.inline)
        .pageBottomBar {
            if let file, !file.whole {
                Menu {
                    let wandable = draft.wandable(in: file).count
                    Button(
                        wandable == 0
                            ? String(localized: "Nothing to auto-resolve")
                            : String(
                                localized: "Resolve the \(wandable) that need no choice",
                                comment: "%lld counts conflicts"),
                        lucideIcon: "wand-sparkles"
                    ) { session.wand(path) }.disabled(wandable == 0)
                    Button(String(localized: "Ask an agent about this file"), lucideIcon: "sparkles") {
                        Task { await session.ask(client: client, paths: [path]) }
                    }
                    Button(String(localized: "Edit the whole file"), lucideIcon: "square-pen") {
                        editing = GitBlockEdit(block: nil, text: draft.lines(in: file).joined(separator: "\n"))
                    }
                } label: {
                    Label(String(localized: "Resolve with an agent"), lucideIcon: "sparkles").labelStyle(.iconOnly)
                }
                .disabled(session.busy)
                Spacer(minLength: 0)
                Button {
                    Task {
                        if await session.save(client: client, paths: [path]) { dismiss() }
                    }
                } label: {
                    Label(String(localized: "Stage as resolved"), lucideIcon: "check")
                }
                .disabled(session.busy || !draft.open(in: file).isEmpty)
            }
        }
        .task(id: path) {
            if !session.loaded { await session.load(client: client) }
            await session.open(client: client, path: path)
        }
        .mobileSheet(item: $editing) { edit in
            GitBlockEditSheet(
                title: edit.block == nil ? String(localized: "Edit the whole file") : String(localized: "Edit stretch"),
                initial: edit.text
            ) { text in
                if let block = edit.block {
                    session.answer(path, block: block, lines: GitConflictModel.editedLines(text))
                } else {
                    session.editWhole(path, text: text)
                }
                editing = nil
            } onCancel: {
                editing = nil
            }
        }
        .alert("Drop \((path as NSString).lastPathComponent)?", isPresented: $confirmDrop) {
            Button("Drop file", role: .destructive) { Task { await take("delete") } }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text(
                "Removes the file from the checkout on both sides of the \(session.operation ?? "merge").",
                comment: "%@ is a git operation: merge, rebase, cherry-pick or revert")
        }
    }

    private func summary(_ file: GitConflictFile) -> some View {
        let open = draft.open(in: file).count
        let total = file.conflictIndexes.count
        return PageRow(
            title: (path as NSString).lastPathComponent,
            subtitle: total == 0
                ? String(localized: "Nothing in this file needs a choice.")
                : String(localized: "\(open) of \(total) open")
        ) {
            PageGlyph(
                icon: open == 0 ? "circle-check" : "triangle-alert",
                color: open == 0 ? MobileStyle.statusIdle : MobileStyle.statusNeedsYou)
        }
        .pageListLoose()
    }

    @ViewBuilder private func whole(_ file: GitConflictFile) -> some View {
        PageGroup(path) {
            PageNote(text: GitConflictModel.wholeDetail(kind: file.kind, ours: session.ours, theirs: session.theirs))
            HStack(spacing: MobileSpacing.small) {
                Button(String(localized: "Keep \(session.ours)")) { Task { await take("ours") } }
                    .disabled(session.busy || file.kind == .deletedByUs)
                Button(String(localized: "Keep \(session.theirs)")) { Task { await take("theirs") } }
                    .disabled(session.busy || file.kind == .deletedByThem)
                Button(String(localized: "Drop file"), role: .destructive) { confirmDrop = true }
                    .disabled(session.busy)
            }
            .buttonStyle(.mobileCapsuleSmall)
            .lineLimit(1)
            .padding(.horizontal, PageMetrics.margin)
            .pageListLoose()
        }
    }

    private func take(_ side: String) async {
        if await session.take(client: client, path: path, side: side) { dismiss() }
    }
}

private struct GitMergedBlockView: View {
    let kind: MergeBlockKind
    let lines: [String]
    let edited: Bool
    let onEdit: () -> Void

    var body: some View {
        DisclosureGroup {
            GitLinesView(lines: lines, tint: kind == .stable ? nil : MobileStyle.accent)
        } label: {
            HStack(spacing: 8) {
                Text(edited ? String(localized: "Edited by you") : GitConflictModel.blockLabel(kind))
                    .font(.caption).foregroundStyle(kind == .stable ? MobileStyle.faint : MobileStyle.muted)
                Spacer(minLength: 8)
                Text("\(lines.count) lines")
                    .font(.caption.monospacedDigit()).foregroundStyle(MobileStyle.faint)
            }
        }
        .padding(.horizontal, PageMetrics.margin)
        .padding(.vertical, MobileSpacing.xSmall)
        .pageListLoose()
        .contextMenu {
            Button(String(localized: "Edit"), lucideIcon: "pencil", action: onEdit)
        }
    }
}

private struct GitConflictBlockView: View {
    let block: MergeBlock
    let number: Int
    let total: Int
    let answer: GitBlockAnswer?
    let ours: String
    let theirs: String
    let busy: Bool
    let onAnswer: ([String]) -> Void
    let onClear: () -> Void
    let onEdit: () -> Void

    private var state: String {
        guard let answer else { return String(localized: "Open", comment: "A conflict that still needs an answer") }
        return answer.byAgent ? String(localized: "Proposed by an agent") : String(localized: "Answered")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Text("Conflict \(number) of \(total)").font(.footnote.weight(.semibold))
                    .foregroundStyle(MobileStyle.muted)
                Spacer(minLength: 8)
                if answer != nil {
                    MobileStatus(
                        title: state,
                        color: answer.map { $0.byAgent ? MobileStyle.accent : MobileStyle.statusIdle }
                            ?? MobileStyle.statusNeedsYou)
                }
            }
            if let answer {
                side(
                    answer.byAgent ? String(localized: "The agent's proposal") : String(localized: "Result"),
                    lines: answer.lines, tint: MobileStyle.statusIdle)
            }
            side(ours, lines: block.ours, tint: MobileStyle.statusError)
            side(theirs, lines: block.theirs, tint: MobileStyle.positive)
            HStack(spacing: 8) {
                Button("Keep \(ours)") { onAnswer(block.ours) }
                Button("Keep \(theirs)") { onAnswer(block.theirs) }
                Menu {
                    Button("Both, \(ours) first") { onAnswer(ThreeWayMerge.bothLines(block, oursFirst: true)) }
                    Button("Both, \(theirs) first") { onAnswer(ThreeWayMerge.bothLines(block, oursFirst: false)) }
                    Button(
                        answer?.byAgent == true
                            ? String(localized: "Edit the proposal") : String(localized: "Edit by hand"),
                        lucideIcon: "pencil", action: onEdit)
                    if answer != nil {
                        Button(
                            String(localized: "Clear the answer"), lucideIcon: "rotate-ccw", role: .destructive,
                            action: onClear)
                    }
                } label: {
                    Text("Both")
                }
                Spacer(minLength: 0)
            }
            .buttonStyle(.mobileCapsuleSmall)
            .lineLimit(1)
            .disabled(busy)
        }
        .padding(14)
        .background(MobileStyle.subtleFill, in: RoundedRectangle(cornerRadius: MobileMetrics.cardRadius))
        .overlay {
            RoundedRectangle(cornerRadius: MobileMetrics.cardRadius).strokeBorder(MobileStyle.border, lineWidth: 1)
        }
        .padding(.horizontal, MobileSpacing.large)
        .padding(.vertical, MobileSpacing.xSmall)
        .pageListLoose()
    }

    private func side(_ title: String, lines: [String], tint: Color) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(.caption).foregroundStyle(MobileStyle.muted).lineLimit(1).truncationMode(.middle)
            if lines.isEmpty {
                Text("Empty on this side.").font(.caption).foregroundStyle(MobileStyle.faint)
            } else {
                GitLinesView(lines: lines, tint: tint)
            }
        }
    }
}

/// Lines of source as the file holds them, scrolled sideways rather than wrapped.
private struct GitLinesView: View {
    /// A stretch longer than this is drawn by its first lines alone; nobody reads a thousand rows on a phone.
    private static let shown = 200

    let lines: [String]
    let tint: Color?

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            ScrollView(.horizontal) {
                Text(lines.prefix(Self.shown).map { $0.isEmpty ? " " : $0 }.joined(separator: "\n"))
                    .font(.caption.monospaced()).textSelection(.enabled).fixedSize()
                    .padding(8)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .background((tint ?? MobileStyle.muted).opacity(0.08), in: RoundedRectangle(cornerRadius: 8))
            if lines.count > Self.shown {
                Text("\(lines.count - Self.shown) more lines").font(.caption).foregroundStyle(MobileStyle.faint)
            }
        }
    }
}

private struct GitBlockEditSheet: View {
    let title: String
    let initial: String
    let onSave: (String) -> Void
    let onCancel: () -> Void
    @State private var text = ""

    var body: some View {
        NavigationStack {
            TextEditor(text: $text)
                .font(.callout.monospaced())
                .autocorrectionDisabled()
                .textInputAutocapitalization(.never)
                .padding(.horizontal)
                .navigationTitle(title)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel", action: onCancel) }
                    ToolbarItem(placement: .confirmationAction) { Button(role: .confirm) { onSave(text) } }
                }
        }
        .task { text = initial }
    }
}
