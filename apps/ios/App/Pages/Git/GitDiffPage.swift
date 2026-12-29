import RuimtePulsar
import RuimteTransport
import SwiftUI

/// What a diff page is asked for: one file of a checkout, a whole commit of it, or everything a checkout
/// holds over the branch it was made from.
struct GitDiffTarget: Hashable, Identifiable {
    let cwd: String
    /// Nil for a whole commit or a whole checkout, which is every file it touched.
    let path: String?
    let staged: Bool
    let commit: String?
    /// What a whole checkout is measured from; nil measures from the repository's base branch. With a path, one
    /// file against that ref, staged and unstaged together.
    var base: String? = nil
    /// One file against the repository's base branch instead of the working tree.
    var againstBase = false

    var id: String {
        "\(cwd)\u{0}\(path ?? "")\u{0}\(commit ?? "")\u{0}\(staged)\u{0}\(base ?? "")\u{0}\(againstBase)"
    }
    /// The patch against the repository's base branch leaves `base` out, so the machine picks that branch.
    func request(showWhitespace: Bool) -> [String: JSONValue] {
        var fields: [String: JSONValue] = [
            "cwd": .string(cwd), "scope": .string(scope), "staged": .bool(staged),
        ]
        if let path { fields["path"] = .string(path) }
        if let commit { fields["commit"] = .string(commit) }
        if let base, !againstBase { fields["base"] = .string(base) }
        if !showWhitespace { fields["ignoreWhitespace"] = .bool(true) }
        return fields
    }
    var scope: String { commit != nil ? "commit" : path == nil || base != nil || againstBase ? "base" : "worktree" }
    var title: String {
        if let path { return (path as NSString).lastPathComponent }
        if let commit { return String(commit.prefix(7)) }
        return MachinePath(inferring: cwd).name(cwd)
    }
    /// What the patch is measured against, in words.
    var comparison: String {
        if let commit { return String(localized: "Commit \(String(commit.prefix(7)))") }
        if path == nil || againstBase { return String(localized: "Against the base branch") }
        return staged ? String(localized: "Staged") : String(localized: "Against the working tree")
    }
    /// The same file of the same checkout, whatever it is compared against.
    var file: String { "\(cwd)\u{0}\(path ?? "")" }
}

/// The patch itself. One file shows its own hunks, with the other files of the list a tap away; a whole commit
/// opens as the commit with its files; a whole checkout shows every file it touched, each under its own heading.
struct GitDiffPage: View {
    let client: any MachineRequesting
    /// The other files the page can step to with the arrows at the bottom, this one among them.
    var siblings: [GitDiffTarget] = []
    /// Where staging the file goes through; nil leaves Stage out.
    var repositories: GitRepositories?
    /// The project the file is in, which Open file shows it with.
    var project: FilesProject?
    @State private var target: GitDiffTarget
    @Environment(PadRouter.self) private var router: PadRouter?
    @State private var state = RemotePageState()
    @State private var diff: GitDiffResult?
    @State private var showWhitespace =
        UserDefaults.standard.object(forKey: Settings.showWhitespace.name) as? Bool
        ?? Settings.showWhitespace.fallback
    @State private var openFile = false

    init(
        client: any MachineRequesting, target: GitDiffTarget, siblings: [GitDiffTarget] = [],
        repositories: GitRepositories? = nil, project: FilesProject? = nil
    ) {
        self.client = client
        self.siblings = siblings
        self.repositories = repositories
        self.project = project
        _target = State(initialValue: target)
    }

    var body: some View {
        if target.commit != nil && target.path == nil {
            GitCommitDetailPage(client: client, target: target, project: project)
        } else {
            patchPage
        }
    }

    private var patchPage: some View {
        ScrollView([.horizontal, .vertical]) {
            VStack(alignment: .leading, spacing: 16) {
                RemotePageStatus(state: state) { Task { await load() } }
                if let diff {
                    let files = diff.files ?? []
                    if let oldPath = diff.oldPath, diff.omitted == nil, diff.added == 0, diff.deleted == 0 {
                        ContentUnavailableView(
                            String(localized: "Moved from \(oldPath), nothing else changed"), lucideIcon: "file-text")
                    } else if files.isEmpty {
                        patch(diff.diff, path: target.path ?? diff.path, omitted: diff.omitted)
                    } else {
                        ForEach(files, id: \.path) { file in
                            VStack(alignment: .leading, spacing: 6) {
                                Text(file.path).font(.caption.monospaced()).foregroundStyle(MobileStyle.muted)
                                    .padding(.horizontal, MobileSpacing.medium)
                                patch(file.diff, path: file.path, omitted: file.omitted)
                            }
                        }
                    }
                    if let review, target.path == nil {
                        DiffOrphanComments(review: review, shown: Set(files.map(\.path)))
                    }
                    if diff.truncated == true {
                        Text("Some files of this commit were left out.")
                            .font(.caption).foregroundStyle(MobileStyle.muted)
                            .padding(.horizontal, MobileSpacing.medium)
                    }
                }
            }
            .padding(.vertical, MobileSpacing.small)
        }
        .modifier(MobilePageSurface())
        .navigationTitle(target.title)
        .navigationSubtitle(Text(verbatim: subtitle))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if target.path != nil {
                ToolbarItem(placement: .topBarTrailing) { menu }
            }
        }
        .modifier(OptionalDiffCommentLayer(review: review, project: project))
        .modifier(GitDiffBar(show: target.path != nil && (siblings.count > 1 || canStage)) { bar })
        .navigationDestination(isPresented: $openFile) {
            if let path = target.path {
                FileContentPage(client: client, path: "\(target.cwd)/\(path)", project: project)
                    .toolbar { NeedsYouToolbarItem() }
            }
        }
        .onChange(of: target) { _, target in router?.stepped = AnyHashable(target) }
        .task(id: "\(target.id)\u{0}\(showWhitespace)") {
            // A commit never changes, so only a working-tree diff follows the repository it came from.
            if target.commit != nil {
                await load()
                return
            }
            let cwd = target.cwd
            await RemotePageLifecycle.run(
                client: client, events: [.gitStatus],
                matches: RemotePageLifecycle.typed(GitStatusEvent.self) { $0.cwd == cwd },
                watch: { GitPanel.watch(cwd: cwd) }, load: load)
        }
    }

    /// The comments on this checkout or commit; nil outside a project, which has no chat to send them to.
    private var review: DiffReviews.Key? {
        project.map {
            DiffReviews.Key(
                machineID: $0.workspace.session.machine.id, cwd: target.cwd, commit: target.commit)
        }
    }

    /// What the patch is measured against, and how much it changes.
    private var subtitle: String {
        var parts = [target.comparison]
        if let diff, target.path != nil {
            parts.append("+\(diff.added) \u{2212}\(diff.deleted)")
        }
        return parts.joined(separator: " · ")
    }

    private var canStage: Bool { repositories != nil && target.scope == "worktree" }

    private var index: Int? { siblings.firstIndex { $0.file == target.file } }

    private var menu: some View {
        Menu {
            if target.commit == nil {
                Section(String(localized: "Compare")) {
                    Button {
                        target.againstBase = false
                    } label: {
                        Label(
                            String(localized: "Against the working tree"),
                            lucideIcon: target.againstBase ? "monitor" : "check")
                    }
                    Button {
                        target.againstBase = true
                    } label: {
                        Label(
                            String(localized: "Against the base branch"),
                            lucideIcon: target.againstBase ? "check" : "git-branch")
                    }
                }
            }
            Toggle(isOn: $showWhitespace) {
                Label(String(localized: "Show whitespace changes"), lucideIcon: "pilcrow")
            }
            Divider()
            if canStage {
                Button(
                    target.staged ? String(localized: "Unstage file") : String(localized: "Stage file"),
                    lucideIcon: target.staged ? "minus" : "plus", action: stage
                )
                .disabled(repositories?.busy == true)
            }
            Button(String(localized: "Open file"), lucideIcon: "file") { openFile = true }
        } label: {
            Label(String(localized: "Diff options"), lucideIcon: "ellipsis")
        }
    }

    @ViewBuilder private var bar: some View {
        if siblings.count > 1 {
            Button {
                step(-1)
            } label: {
                Label(String(localized: "Previous file"), lucideIcon: "chevron-up").labelStyle(.iconOnly)
            }
            .disabled((index ?? 0) == 0)
            Button {
                step(1)
            } label: {
                Label(String(localized: "Next file"), lucideIcon: "chevron-down").labelStyle(.iconOnly)
            }
            .disabled((index ?? siblings.count) >= siblings.count - 1)
        }
        Spacer(minLength: 0)
        if canStage {
            Button(action: stage) {
                Label(
                    target.staged ? String(localized: "Unstage") : String(localized: "Stage"),
                    lucideIcon: target.staged ? "minus" : "plus")
            }
            .disabled(repositories?.busy == true)
        }
    }

    private func step(_ offset: Int) {
        guard let index, siblings.indices.contains(index + offset) else { return }
        var next = siblings[index + offset]
        next.againstBase = target.againstBase
        diff = nil
        target = next
    }

    private func stage() {
        guard let repositories, let path = target.path else { return }
        let shown = target
        Task {
            let done = await repositories.stage(client: client, cwd: shown.cwd, paths: [path], staged: !shown.staged)
            if done, target == shown {
                target = GitDiffTarget(cwd: shown.cwd, path: path, staged: !shown.staged, commit: nil)
            }
        }
    }

    @ViewBuilder private func patch(_ diff: String, path: String, omitted: GitDiffOmitted?) -> some View {
        if let omitted {
            ContentUnavailableView(
                omitted == .binary ? String(localized: "Binary file") : String(localized: "Diff too large"),
                lucideIcon: "file-text")
        } else {
            GitPatchView(diff: diff, commenting: review.map { PatchCommenting(review: $0, path: path) })
        }
    }

    private func load() async {
        let target = target
        await state.read(loaded: diff != nil) { stillTheLatest in
            let result = try await client.request(
                .gitDiff, payload: .object(target.request(showWhitespace: showWhitespace))
            ).decoded(as: GitDiffResult.self)
            try stillTheLatest()
            diff = result
        }
    }
}

/// The comments of a diff, left off where nothing can take them.
private struct OptionalDiffCommentLayer: ViewModifier {
    let review: DiffReviews.Key?
    let project: FilesProject?

    func body(content: Content) -> some View {
        if let review, let project {
            content.modifier(DiffCommentLayer(review: review, project: project))
        } else {
            content
        }
    }
}

/// The arrows and Stage floating at the bottom of a file's diff, left off where there is nothing to float.
private struct GitDiffBar<Bar: View>: ViewModifier {
    let show: Bool
    @ViewBuilder var bar: Bar

    func body(content: Content) -> some View {
        if show { content.pageBottomBar { bar } } else { content }
    }
}
