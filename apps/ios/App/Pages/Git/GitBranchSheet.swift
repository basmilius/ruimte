import RuimtePulsar
import RuimteTransport
import SwiftUI

/// The sheet behind the branch chip: the project folder and its worktrees, each with where it stands, a switch to
/// another branch with a search and a new branch, and the way to the worktrees to merge them back.
struct GitBranchSheet: View {
    let client: any MachineRequesting
    let repositories: GitRepositories
    let folder: String
    let worktrees: GitWorktreesState
    /// The worktree Git looks at, nil for the project folder.
    let root: String?
    var workspace: MobileWorkspace?
    /// Opens a view of the project and closes this sheet; nil where nothing can.
    var openView: ((String) -> Void)?
    let switchRoot: (String?) -> Void
    @State private var actions: GitBranchActions
    @State private var query = ""
    @State private var binding = false
    @State private var allBranches = false
    @State private var mergeWorktrees = false
    @Environment(\.dismiss) private var dismiss

    init(
        client: any MachineRequesting, repositories: GitRepositories, folder: String, worktrees: GitWorktreesState,
        root: String?, workspace: MobileWorkspace?, openView: ((String) -> Void)? = nil,
        switchRoot: @escaping (String?) -> Void
    ) {
        self.client = client
        self.repositories = repositories
        self.folder = folder
        self.worktrees = worktrees
        self.root = root
        self.workspace = workspace
        self.openView = openView
        self.switchRoot = switchRoot
        _actions = State(
            initialValue: GitBranchActions(
                repositories: repositories, path: repositories.checkouts.first?.path ?? root ?? folder))
    }

    private var branches: [GitRef] {
        let needle = query.trimmingCharacters(in: .whitespaces).lowercased()
        let local = actions.refs.branches
        return needle.isEmpty ? local : local.filter { $0.name.lowercased().contains(needle) }
    }

    var body: some View {
        NavigationStack {
            PageList {
                if repositories.busy {
                    GitBusyRow(text: repositories.progress ?? String(localized: "Working"))
                }
                if let problem = repositories.problem ?? actions.refs.problem {
                    PageNote(text: problem)
                }
                PageGroup(String(localized: "Project")) {
                    checkoutRow(
                        title: MachinePath(inferring: folder).name(folder), subtitle: root == nil ? projectLine : nil,
                        icon: "folder", picked: root == nil
                    ) { switchRoot(nil) }
                }
                let shown = worktrees.worktrees
                if !shown.isEmpty {
                    PageGroup(String(localized: "Worktrees")) {
                        ForEach(shown) { worktree in
                            checkoutRow(
                                title: MachinePath(inferring: worktree.path).name(worktree.path),
                                subtitle: worktreeLine(worktree), icon: "git-fork", picked: root == worktree.path,
                                muted: worktree.isMissing
                            ) { switchRoot(worktree.path) }
                            .disabled(worktree.isMissing)
                        }
                    }
                }
                if repositories.named {
                    PageGroup(String(localized: "Repository")) {
                        Picker(
                            String(localized: "Repository"),
                            selection: Binding(get: { actions.path }, set: { actions.point(at: $0) })
                        ) {
                            ForEach(repositories.checkouts) { checkout in
                                Text(checkout.label).tag(checkout.path)
                            }
                        }
                        .pickerStyle(.menu)
                        .padding(.horizontal, PageMetrics.margin)
                        .frame(minHeight: PageMetrics.compactRow)
                    }
                }
                PageGroup(String(localized: "Switch branch")) {
                    search
                    if actions.refs.loading && actions.refs.branches.isEmpty {
                        MobileLoadingRow(String(localized: "Loading")).frame(maxWidth: .infinity).padding()
                    }
                    ForEach(branches, id: \.name) { ref in
                        branchRow(ref)
                    }
                    Button {
                        allBranches = true
                    } label: {
                        PageRow(title: String(localized: "All branches")) {
                            PageGlyph(icon: "git-branch")
                        } trailing: {
                            PageChevron()
                        }
                    }
                    .buttonStyle(.plain)
                    Button {
                        mergeWorktrees = true
                    } label: {
                        PageRow(title: String(localized: "Merge worktrees…")) {
                            PageGlyph(icon: "git-merge")
                        }
                    }
                    .buttonStyle(.plain)
                    if let workspace, actions.path == workspace.folder,
                        !GitWorktreeBinding.groups(in: workspace.storedViews).isEmpty
                    {
                        Button {
                            binding = true
                        } label: {
                            PageRow(title: String(localized: "Bind a group to a worktree")) {
                                PageGlyph(icon: "group")
                            }
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            .navigationTitle(String(localized: "Branch"))
            .modifier(PhoneSubtitle(text: workspace?.title))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) { CloseButton { dismiss() } }
            }
            .navigationDestination(isPresented: $allBranches) { GitBranchesPage(client: client, actions: actions) }
            .navigationDestination(isPresented: $mergeWorktrees) {
                GitWorktreesPage(
                    client: client, repositories: repositories, repo: actions.path, workspace: workspace,
                    openView: openView)
            }
        }
        .task(id: actions.path) { await actions.load(client: client) }
        .modifier(GitBranchDialogs(client: client, actions: actions))
        .mobileSheet(isPresented: $binding) {
            if let workspace {
                GitWorktreeBindSheet(client: client, model: GitWorktreeBindModel(workspace: workspace))
                    .onDisappear { Task { await worktrees.load(client: client) } }
            }
        }
    }

    /// The project folder's branch and how many files changed in it.
    private var projectLine: String? {
        guard let only = repositories.checkouts.first, !repositories.named else {
            return repositories.named ? String(localized: "\(repositories.checkouts.count) repos") : nil
        }
        return [only.branch, String(localized: "\(only.files.count) changes")].compactMap { $0 }.joined(
            separator: " · ")
    }

    private func worktreeLine(_ worktree: GitWorktree) -> String {
        if worktree.isMissing {
            return [worktree.branch, String(localized: "folder missing")].joined(separator: " · ")
        }
        let chat = worktree.nodeId.flatMap { workspace?.nodeTitles[$0] }
        return [worktree.branch, chat].compactMap { $0 }.joined(separator: " · ")
    }

    private func checkoutRow(
        title: String, subtitle: String?, icon: String, picked: Bool, muted: Bool = false,
        action: @escaping () -> Void
    ) -> some View {
        Button {
            action()
            dismiss()
        } label: {
            PageRow(title: title, subtitle: subtitle, muted: muted) {
                PageGlyph(icon: icon)
            } trailing: {
                if picked {
                    LucideIcon(name: "check", size: 16).foregroundStyle(MobileStyle.text)
                }
            }
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(picked ? .isSelected : [])
    }

    private var search: some View {
        HStack(spacing: MobileSpacing.small) {
            LucideIcon(name: "search", size: 16).foregroundStyle(MobileStyle.muted)
            TextField(String(localized: "Search branches"), text: $query)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
            Button {
                actions.prompt = .createBranch(cwd: actions.path)
            } label: {
                Label(String(localized: "New branch"), lucideIcon: "plus").labelStyle(.iconOnly)
            }
            .buttonStyle(.plain)
            .foregroundStyle(MobileStyle.muted)
            .disabled(repositories.busy)
        }
        .padding(.horizontal, 14)
        .frame(minHeight: 44)
        .background(MobileStyle.fill, in: .capsule)
        .padding(.horizontal, MobileSpacing.large)
        .padding(.bottom, MobileSpacing.xSmall)
        .pageListLoose()
    }

    private func branchRow(_ ref: GitRef) -> some View {
        let elsewhere = ref.worktree != nil && !ref.current
        let detail: String? =
            elsewhere
            ? String(localized: "in another worktree")
            : ref.isDefault ? String(localized: "default", comment: "The default branch of a repository") : nil
        return Button {
            Task { await actions.switchTo(client: client, branch: ref.name) }
        } label: {
            PageRow(title: ref.name, subtitle: detail) {
                PageGlyph(icon: "git-branch")
            } trailing: {
                if ref.current {
                    LucideIcon(name: "check", size: 16).foregroundStyle(MobileStyle.text)
                }
            }
        }
        .buttonStyle(.plain)
        .disabled(repositories.busy || ref.current || elsewhere)
        .contextMenu { GitBranchRowMenu(client: client, actions: actions, ref: ref) }
    }
}

/// Branch in the Git menu: merging another branch in, rebasing onto one, renaming the branch that is out and deleting
/// another, each with the question it asks on the branches page.
struct GitBranchMenu: View {
    let client: any MachineRequesting
    let actions: GitBranchActions

    private var others: [GitRef] { actions.refs.branches.filter { !$0.current } }

    var body: some View {
        Menu {
            Menu {
                ForEach(others, id: \.name) { ref in
                    Button(ref.name) { Task { await actions.merge(client: client, branch: ref.name) } }
                }
            } label: {
                Label(String(localized: "Merge branch…"), lucideIcon: "git-merge")
            }
            .disabled(others.isEmpty)
            Menu {
                ForEach(others.filter { $0.worktree == nil }, id: \.name) { ref in
                    Button(ref.name) { actions.confirmation = .rebase(cwd: actions.path, onto: ref.name) }
                }
            } label: {
                Label(String(localized: "Rebase onto…"), lucideIcon: "git-pull-request-arrow")
            }
            .disabled(others.isEmpty)
            if let branch = actions.checkout?.branch {
                Button(String(localized: "Rename branch…"), lucideIcon: "pencil") {
                    actions.prompt = .renameBranch(cwd: actions.path, branch: branch)
                }
            }
            Menu {
                ForEach(others.filter { $0.kind == .local && $0.worktree == nil }, id: \.name) { ref in
                    Button(ref.name, role: .destructive) {
                        actions.confirmation = .deleteBranch(cwd: actions.path, ref: ref.name, force: false)
                    }
                }
            } label: {
                Label(String(localized: "Delete branch…"), lucideIcon: "trash")
            }
            .disabled(others.isEmpty)
        } label: {
            Label(String(localized: "Branch"), lucideIcon: "git-branch")
        }
    }
}

/// Stash in the Git menu: putting the working tree away and taking the last stash back.
struct GitStashMenu: View {
    let client: any MachineRequesting
    let actions: GitBranchActions

    var body: some View {
        Menu {
            Button(String(localized: "Stash changes…"), lucideIcon: "archive") {
                actions.prompt = .stash(cwd: actions.path)
            }
            .disabled(actions.checkout?.files.isEmpty ?? true)
            Button(String(localized: "Pop stash"), lucideIcon: "archive-restore") {
                if actions.refs.stashes.count > 1 {
                    actions.popping = true
                } else {
                    Task { await actions.pop(client: client, stash: nil) }
                }
            }
            .disabled(actions.refs.stashes.isEmpty)
        } label: {
            Label(String(localized: "Stash", comment: "Section of git stashes"), lucideIcon: "archive")
        }
    }
}

/// The questions of the branch actions, while there are branch actions to ask them for. They hang behind the content,
/// since a content that moves between two branches of an `if` starts all of its tasks again.
struct GitOptionalBranchDialogs: ViewModifier {
    let client: any MachineRequesting
    let actions: GitBranchActions?

    func body(content: Content) -> some View {
        content.background {
            if let actions {
                Color.clear.modifier(GitBranchDialogs(client: client, actions: actions))
            }
        }
    }
}
