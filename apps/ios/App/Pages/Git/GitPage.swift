import RuimtePulsar
import RuimteTransport
import SwiftUI

/// The mark a repository row carries: a module git tracks for the project reads apart from one that
/// only happens to sit beside it.
func gitRepoIcon(_ kind: GitRepoKind) -> String {
    switch kind {
    case .submodule: "boxes"
    case .root, .nested: "folder-git-2"
    }
}

/// The git sheet: Changes, History and Branches as segments under a pill that says where the project stands and
/// switches between the project folder and its worktrees. Every repository the folder holds is in it at once;
/// the staged files say where a commit lands, so there is no repository to pick first.
struct GitPage: View {
    let client: any MachineRequesting
    let folder: String
    /// The project, which a worktree's occupants and binding a group need; nil leaves those out.
    var workspace: MobileWorkspace?
    /// Opens a view of the project, which Open as view on a file ends with; nil leaves the view made but unopened.
    var openView: ((String) -> Void)?
    /// A worktree of the project the sheet looks at instead of the project folder.
    @State private var root: String?
    @State private var repositories = GitRepositories()
    @State private var projectWorktrees: GitWorktreesState
    @State private var segment = GitSegment.changes
    @State private var history = GitHistoryModel()
    @State private var commitModel: GitCommitModel?
    @State private var committing = false
    @State private var showRepositories = false
    @State private var repositoryPage: String?
    @State private var diff: GitDiffTarget?
    @State private var conflictFile: GitConflictTarget?
    @State private var note: String?
    @State private var detent = PresentationDetent.large
    @State private var changeFolder: GitFolderTarget?
    @State private var discarding: GitChangeEntry?
    @State private var branchSheet = false
    @State private var opened: GitOpen?
    @State private var actions: GitBranchActions?

    init(
        client: any MachineRequesting, folder: String, workspace: MobileWorkspace? = nil,
        openView: ((String) -> Void)? = nil
    ) {
        self.client = client
        self.folder = folder
        self.workspace = workspace
        self.openView = openView
        _projectWorktrees = State(initialValue: GitWorktreesState(repo: folder))
    }

    private var current: String { root ?? folder }
    private var checkouts: [GitCheckout] { repositories.checkouts }
    private var project: FilesProject? { workspace.map { FilesProject(workspace: $0, openView: openView) } }
    private var commit: GitCommitModel? { commitModel?.repositories === repositories ? commitModel : nil }
    /// Every changed file of the page, which the diff steps through with its arrows.
    private var allTargets: [GitDiffTarget] {
        (GitChangeTree.entries(checkouts, named: repositories.named, untracked: false)
            + GitChangeTree.entries(checkouts, named: repositories.named, untracked: true)).map(\.target)
    }

    var body: some View {
        GitChangesList(
            client: client, repositories: repositories, folder: current, note: $note,
            onDiff: { diff = $0 }, onConflict: { conflictFile = $0 }, onCommit: openCommit,
            commit: commit,
            onFolder: { key, untracked in changeFolder = GitFolderTarget(key: key, untracked: untracked) },
            header: AnyView(headerRow), footer: AnyView(historyRows), project: project, open: { opened = $0 }
        )
        .task(id: ObjectIdentifier(repositories)) {
            if commitModel?.repositories !== repositories { commitModel = GitCommitModel(repositories: repositories) }
        }
        .task(id: checkouts.map(\.path)) { await history.load(client: client, sources: checkouts) }
        .navigationTitle("Git")
        .modifier(PhoneSubtitle(text: workspace?.title))
        .navigationBarTitleDisplayMode(.inline)
        .navigationDestination(item: $changeFolder) { target in
            GitChangeFolderPage(
                client: client, repositories: repositories, untracked: target.untracked, prefix: target.key,
                onDiff: { diff = $0 },
                onDiscard: { discarding = $0 },
                jump: { key in changeFolder = key.map { GitFolderTarget(key: $0, untracked: target.untracked) } },
                project: project, open: { opened = $0 }, commit: commit, more: openCommit
            )
            .toolbar { NeedsYouToolbarItem() }
        }
        .navigationDestination(item: $opened) { place in
            Group {
                switch place {
                case .file(let path):
                    FileContentPage(client: client, path: path, project: project)
                case .reveal(let path):
                    MachineFilesPage(client: client, path: path, project: project, marks: repositories)
                        .environment(\.filesTrail, FilesTrail())
                }
            }
            .toolbar { NeedsYouToolbarItem() }
        }
        .mobileSheet(isPresented: $branchSheet) {
            GitBranchSheet(
                client: client, repositories: repositories, folder: folder, worktrees: projectWorktrees, root: root,
                workspace: workspace, switchRoot: switchRoot(to:))
        }
        .navigationDestination(item: $diff) { target in
            GitDiffPage(
                client: client, target: target, siblings: target.commit == nil ? allTargets : [],
                repositories: repositories, project: project)
        }
        .navigationDestination(item: $conflictFile) { target in
            GitConflictFilePage(client: client, session: repositories.conflicts[path: target.cwd], path: target.path)
        }
        .navigationDestination(isPresented: $committing) {
            if let commitModel {
                GitCommitPage(client: client, model: commitModel) { note = $0 }
            }
        }
        .navigationDestination(isPresented: $showRepositories) {
            GitRepositoriesPage(
                client: client, repositories: repositories, workspace: workspace,
                title: workspace?.title ?? (current as NSString).lastPathComponent)
        }
        .navigationDestination(item: $repositoryPage) { path in
            GitRepositoryPage(client: client, repositories: repositories, path: path, workspace: workspace)
        }
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) { moreMenu }
        }
        .alert(
            String(localized: "Discard the changes to this file?"), isPresented: $discarding.isPresent(),
            presenting: discarding
        ) { entry in
            Button(String(localized: "Discard"), role: .destructive) {
                Task {
                    let stash = await repositories.discard(client: client, cwd: entry.checkout.path, path: entry.path)
                    note = stash.map {
                        String(localized: "Discarded \(entry.path). Restore it with git stash pop \($0).")
                    }
                }
            }
            Button(String(localized: "Cancel"), role: .cancel) {}
        } message: { entry in
            Text(verbatim: entry.path)
        }
        .task(id: current) {
            await repositories.run(client: client, folder: current)
        }
        .task(id: folder) {
            await RemotePageLifecycle.run(
                client: client, events: [.gitWorktrees], load: { await projectWorktrees.load(client: client) })
        }
        // The branch actions of the menu are the lone repository's; several each keep theirs on their own page.
        .task(id: repositories.named ? nil : checkouts.first?.path) {
            guard let path = checkouts.first?.path, !repositories.named else {
                actions = nil
                return
            }
            let next = GitBranchActions(repositories: repositories, path: path)
            actions = next
            await next.load(client: client)
        }
        .modifier(GitOptionalBranchDialogs(client: client, actions: actions))
        .presentationDetents([.medium, .large], selection: $detent)
    }

    /// The branch chip, which opens the sheet of the project folder, its worktrees and its branches.
    private var pill: some View {
        Button {
            branchSheet = true
        } label: {
            // Ahead stands on the push beside it and behind in the band over the changes.
            HStack(spacing: 6) {
                Image(lucide: repositories.named ? "folders" : root == nil ? "git-branch" : "git-fork", size: 14)
                Text(GitPanel.pillTitle(checkouts)).font(.subheadline.weight(.medium).monospaced()).lineLimit(1)
                    .truncationMode(.middle)
                Image(lucide: "chevron-down", size: 12).foregroundStyle(MobileStyle.muted)
            }
        }
        .accessibilityLabel(root == nil ? "Branch" : "Worktree")
        .accessibilityValue(GitPanel.pillTitle(checkouts))
        .disabled(checkouts.isEmpty)
    }

    private var moreMenu: some View {
        Menu {
            if repositories.named {
                Button(String(localized: "Pull all"), lucideIcon: "arrow-down-to-line") {
                    Task { await repositories.actAll(client: client, kind: "pull") }
                }
                Button(String(localized: "Push all"), lucideIcon: "arrow-up-from-line") {
                    Task { await repositories.pushAll(client: client) }
                }
                Button(String(localized: "Sync all"), lucideIcon: "refresh-cw") {
                    Task { await repositories.actAll(client: client, kind: "sync") }
                }
                Button(String(localized: "Fetch all"), lucideIcon: "cloud-download") {
                    Task { await repositories.actAll(client: client, kind: "fetch") }
                }
                Divider()
                Button(String(localized: "Repositories"), lucideIcon: "folder-git-2") { showRepositories = true }
            } else if let only = checkouts.first {
                Button(String(localized: "Pull"), lucideIcon: "arrow-down-to-line") { act(only, "pull") }
                Button(GitPanel.pushLabel(only), lucideIcon: "arrow-up-from-line") {
                    act(only, GitPanel.pushKind(only))
                }
                Button(String(localized: "Sync"), lucideIcon: "refresh-cw") { act(only, "sync") }
                Button(String(localized: "Fetch"), lucideIcon: "cloud-download") { act(only, "fetch") }
                Divider()
                if let actions {
                    GitBranchMenu(client: client, actions: actions)
                    GitStashMenu(client: client, actions: actions)
                    Button(String(localized: "Force push…"), lucideIcon: "arrow-up-from-line", role: .destructive) {
                        actions.confirmation = .forcePush(cwd: only.path)
                    }
                }
                Divider()
                Button(String(localized: "Repository"), lucideIcon: "folder-git-2") { repositoryPage = only.path }
            }
            Button(String(localized: "Refresh"), lucideIcon: "rotate-cw") {
                Task { await repositories.reload(client: client, folder: current) }
            }
        } label: {
            Label(String(localized: "More git actions"), lucideIcon: "ellipsis")
        }
        .disabled(repositories.busy || checkouts.isEmpty)
    }

    /// The push and, behind the arrow beside it, a push of one repository or publishing a branch git has never seen.
    @ViewBuilder private var pushSplit: some View {
        let pushable = GitPanel.pushable(checkouts)
        if !pushable.isEmpty {
            let ahead = repositories.ahead
            HStack(spacing: 0) {
                Button {
                    if let only = pushable.first, pushable.count == 1 {
                        act(only.checkout, only.kind)
                    } else {
                        Task { await repositories.pushAll(client: client) }
                    }
                } label: {
                    Label(
                        ahead > 0 ? "\(ahead)" : GitPanel.pushLabel(pushable[0].checkout),
                        lucideIcon: "arrow-up")
                }
                .padding(.leading, MobileSpacing.medium)
                .padding(.trailing, MobileSpacing.small)
                MobileStyle.separator.frame(width: 1, height: 16)
                Menu {
                    let pushing = pushable.filter { $0.kind == "push" }
                    if !pushing.isEmpty {
                        Section(String(localized: "Push one repository")) {
                            ForEach(pushing, id: \.checkout.path) { entry in
                                Button {
                                    act(entry.checkout, "push")
                                } label: {
                                    Label(entry.checkout.label, lucideIcon: gitRepoIcon(entry.checkout.kind))
                                    Text(verbatim: "\u{2191}\(entry.checkout.ahead)")
                                }
                            }
                        }
                    }
                    ForEach(pushable.filter { $0.kind == "publish" }, id: \.checkout.path) { entry in
                        Button {
                            act(entry.checkout, "publish")
                        } label: {
                            Label(String(localized: "Publish branch"), lucideIcon: "upload")
                            if repositories.named { Text(verbatim: entry.checkout.label) }
                        }
                    }
                } label: {
                    Label(String(localized: "More ways to push"), lucideIcon: "chevron-down").labelStyle(.iconOnly)
                        .padding(.horizontal, MobileSpacing.small)
                }
                .padding(.trailing, MobileSpacing.xSmall)
            }
            .font(.subheadline.weight(.medium))
            .frame(minHeight: 36)
            .background(MobileStyle.fill, in: .capsule)
            .buttonStyle(.plain)
            .disabled(repositories.busy)
        }
    }

    /// The branch chip and the push beside it, the first row of the page.
    private var headerRow: some View {
        HStack(spacing: MobileSpacing.small) {
            pill
                .buttonStyle(MobileCapsuleButtonStyle())
            Spacer(minLength: 0)
            pushSplit
        }
        .padding(.horizontal, MobileSpacing.large)
        .padding(.vertical, MobileSpacing.xSmall)
        .pageListLoose()
    }

    /// The commits of every repository under the changes, a day at a time.
    @ViewBuilder private var historyRows: some View {
        if !checkouts.isEmpty {
            PageGroup(title: String(localized: "History")) {
                if repositories.named { Text("All repos") }
            } content: {
                GitHistoryRows(
                    client: client, history: history, named: repositories.named,
                    reload: { Task { await history.load(client: client, sources: checkouts) } },
                    onOpen: { diff = $0 })
            }
        }
    }

    private func act(_ checkout: GitCheckout, _ kind: String) {
        Task { await repositories.act(client: client, cwd: checkout.path, kind: kind) }
    }

    /// The commit opens inside the sheet; what was typed stays while the sheet looks at the same checkout.
    private func openCommit() {
        if commitModel?.repositories !== repositories { commitModel = GitCommitModel(repositories: repositories) }
        committing = true
    }

    private func switchRoot(to path: String?) {
        guard path != root else { return }
        root = path
        repositories = GitRepositories()
        history = GitHistoryModel()
        commitModel = nil
        note = nil
    }
}

/// A folder of the changes the page shows on top of itself.
struct GitFolderTarget: Hashable {
    let key: String
    let untracked: Bool
}

/// The colors the whole app gives the same news, which a row here carries on the porcelain letter alone.
func gitStatusColor(_ status: String) -> Color {
    switch status.first {
    case "A", "?": MobileStyle.statusIdle
    case "D": MobileStyle.statusError
    case "R", "C": MobileStyle.statusRunning
    // The desktop's tree marks a modified file in the color of what waits on a person.
    case "M": MobileStyle.statusNeedsYou
    default: MobileStyle.muted
    }
}

struct GitAheadBehind: View {
    let ahead: Int
    let behind: Int

    var body: some View {
        HStack(spacing: 8) {
            if ahead > 0 {
                Label("\(ahead)", lucideIcon: "arrow-up", iconSize: 12)
            }
            if behind > 0 {
                Label("\(behind)", lucideIcon: "arrow-down", iconSize: 12)
            }
        }
        .font(.caption.monospacedDigit()).foregroundStyle(MobileStyle.muted)
        .accessibilityLabel(ahead > 0 || behind > 0 ? "\(ahead) ahead, \(behind) behind" : "")
    }
}

struct GitGroupHeader: View {
    let group: String
    let count: Int
    let busy: Bool
    let onStage: () -> Void

    var body: some View {
        HStack {
            Text(Self.title(group))
            Text("\(count)").monospacedDigit().foregroundStyle(MobileStyle.faint)
            Spacer()
            if group != "conflicted" {
                Button(group == "staged" ? "Unstage all" : "Stage all", action: onStage)
                    .font(.caption).buttonStyle(.plain).foregroundStyle(MobileStyle.accent).disabled(busy)
            }
        }
    }

    static func title(_ group: String) -> String {
        switch group {
        case "conflicted": String(localized: "Conflicted", comment: "Git state of a file")
        case "staged": String(localized: "Staged", comment: "Git state of a file")
        case "unstaged": String(localized: "Unstaged", comment: "Git state of a file")
        case "untracked": String(localized: "Untracked", comment: "Git state of a file")
        default: group.capitalized
        }
    }
}

struct GitRepoHeaderRow: View {
    let checkout: GitCheckout
    let count: Int
    let staged: Bool
    let conflicted: Bool
    let busy: Bool
    let onStage: () -> Void

    var body: some View {
        HStack(spacing: 8) {
            Image(lucide: gitRepoIcon(checkout.kind), size: 13).foregroundStyle(MobileStyle.faint)
            Text(checkout.label).font(.caption).foregroundStyle(MobileStyle.muted).lineLimit(1)
            Text("\(count)").font(.caption.monospacedDigit()).foregroundStyle(MobileStyle.faint)
            Spacer()
            if !conflicted {
                Button(staged ? "Unstage" : "Stage", action: onStage)
                    .font(.caption).buttonStyle(.plain).foregroundStyle(MobileStyle.accent).disabled(busy)
            }
        }
        .listRowInsets(EdgeInsets(top: 6, leading: 28, bottom: 2, trailing: 28))
    }
}

struct GitHaltedRows: View {
    let client: any MachineRequesting
    let repositories: GitRepositories
    let checkout: GitCheckout
    let named: Bool
    @State private var confirmAbort = false

    private var session: GitConflictSession { repositories.conflicts[path: checkout.path] }

    var body: some View {
        NavigationLink {
            GitConflictsPage(client: client, session: session)
        } label: {
            HStack(spacing: 10) {
                Image(lucide: "git-merge", size: 16).foregroundStyle(MobileStyle.statusNeedsYou)
                VStack(alignment: .leading, spacing: 3) {
                    Text(GitHaltedText.title(checkout, named: named)).lineLimit(1)
                    Text(
                        checkout.conflictCount == 0
                            ? "All files resolved." : "\(checkout.conflictCount) files conflict"
                    ).font(.caption).foregroundStyle(MobileStyle.muted)
                }
            }
        }
        if let operation = checkout.operation {
            HStack(spacing: 8) {
                Button(GitConflictModel.continueLabel(operation)) { Task { await finish("continue") } }
                    .disabled(session.busy || checkout.conflictCount > 0)
                Button(GitConflictModel.abortLabel(operation), role: .destructive) { confirmAbort = true }
                    .disabled(session.busy)
                Spacer(minLength: 0)
            }
            .buttonStyle(.mobileCapsuleSmall)
            .modifier(
                GitAbortConfirmation(operation: operation, isPresented: $confirmAbort) {
                    Task { await finish("abort") }
                })
        }
        if session.busy {
            GitBusyRow(text: session.progress ?? String(localized: "Working"))
        }
        if let problem = session.problem {
            Label(problem, lucideIcon: "triangle-alert").font(.caption).foregroundStyle(MobileStyle.statusError)
        }
    }

    private func finish(_ action: String) async {
        await session.finish(client: client, action: action)
        await repositories.refresh(client: client, cwd: checkout.path)
    }
}
