import RuimtePulsar
import RuimteTransport
import SwiftUI

/// One repository of the project folder: where its branch stands, everything that acts on it alone, its stash,
/// and the way into its branches, its history and its worktrees.
struct GitRepositoryPage: View {
    let client: any MachineRequesting
    let repositories: GitRepositories
    let path: String
    var workspace: MobileWorkspace?
    /// Opens a view of the project, closing Git; nil where nothing can.
    var openView: ((String) -> Void)?
    @State private var actions: GitBranchActions

    init(
        client: any MachineRequesting, repositories: GitRepositories, path: String, workspace: MobileWorkspace? = nil,
        openView: ((String) -> Void)? = nil
    ) {
        self.client = client
        self.repositories = repositories
        self.path = path
        self.workspace = workspace
        self.openView = openView
        _actions = State(initialValue: GitBranchActions(repositories: repositories, path: path))
    }

    private var checkout: GitCheckout? { repositories.checkout(path) }
    private var refs: GitRefsState { actions.refs }

    var body: some View {
        MobileList {
            if repositories.busy {
                GitBusyRow(text: repositories.progress ?? String(localized: "Working"))
            }
            if let problem = repositories.problem ?? refs.problem {
                Label(problem, lucideIcon: "triangle-alert").foregroundStyle(MobileStyle.statusError)
            }
            if let checkout {
                Section {
                    LabeledContent("Branch", value: GitPanel.pillTitle([checkout]))
                    if let upstream = checkout.status?.upstream {
                        LabeledContent("Upstream", value: upstream)
                    }
                    LabeledContent(
                        "Ahead and behind",
                        value: String(localized: "\(checkout.ahead) ahead, \(checkout.behind) behind"))
                    if let base = checkout.status?.base {
                        LabeledContent("Base", value: base)
                    }
                    if checkout.status?.live == false {
                        Label(
                            String(localized: "Too large to keep up to date. Pull to refresh it."),
                            lucideIcon: "refresh-cw",
                            iconSize: 14
                        )
                        .font(.caption).foregroundStyle(MobileStyle.muted)
                    }
                }
                if GitPanel.diverged(checkout) {
                    GitDivergedRow(client: client, repositories: repositories, checkout: checkout, named: false)
                }
                MobileSection("Remote") {
                    action(String(localized: "Pull"), icon: "arrow-down", kind: "pull")
                    action(GitPanel.pushLabel(checkout), icon: "arrow-up", kind: GitPanel.pushKind(checkout))
                    action(String(localized: "Sync"), icon: "refresh-cw", kind: "sync")
                    action(String(localized: "Fetch"), icon: "cloud-download", kind: "fetch")
                    Button(String(localized: "Force push"), lucideIcon: "triangle-alert", role: .destructive) {
                        actions.confirmation = .forcePush(cwd: path)
                    }.disabled(repositories.busy)
                }
                MobileSection("Working tree") {
                    Button(String(localized: "Stash changes"), lucideIcon: "archive") {
                        actions.prompt = .stash(cwd: path)
                    }
                    .disabled(repositories.busy || checkout.files.isEmpty)
                    Button(String(localized: "Pop stash"), lucideIcon: "archive-restore") {
                        if refs.stashes.count > 1 {
                            actions.popping = true
                        } else {
                            Task { await actions.pop(client: client, stash: nil) }
                        }
                    }.disabled(repositories.busy || refs.stashes.isEmpty)
                }
                Section {
                    NavigationLink {
                        GitBranchesPage(client: client, actions: actions)
                    } label: {
                        LabeledContent {
                            Text("\(refs.branches.count)").monospacedDigit().foregroundStyle(MobileStyle.muted)
                        } label: {
                            Label(String(localized: "Branches"), lucideIcon: "git-branch")
                        }
                    }
                    NavigationLink {
                        GitLogPage(client: client, repositories: repositories, only: path)
                    } label: {
                        Label(String(localized: "History"), lucideIcon: "git-commit-horizontal")
                    }
                    NavigationLink {
                        GitWorktreesPage(
                            client: client, repositories: repositories, repo: path, workspace: workspace,
                            openView: openView)
                    } label: {
                        Label(String(localized: "Worktrees"), lucideIcon: "folder-git-2")
                    }
                }
            }
        }
        .navigationTitle(checkout?.label ?? String(localized: "Repository"))
        .navigationBarTitleDisplayMode(.inline)
        .task(id: path) { await actions.load(client: client) }
        .refreshable {
            await repositories.refresh(client: client, cwd: path)
            await actions.load(client: client)
        }
        .modifier(GitBranchDialogs(client: client, actions: actions))
    }

    private func action(_ title: String, icon: String, kind: String) -> some View {
        Button(title, lucideIcon: icon) {
            Task { await repositories.act(client: client, cwd: path, kind: kind) }
        }.disabled(repositories.busy)
    }
}

extension GitPanel {
    /// A branch git has never seen is published with an upstream in the same push, which is a different word for
    /// a person and a different flag for git.
    static func pushLabel(_ checkout: GitCheckout) -> String {
        checkout.status?.upstream == nil ? String(localized: "Publish branch") : String(localized: "Push")
    }

    static func pushKind(_ checkout: GitCheckout) -> String {
        checkout.status?.upstream == nil ? "publish" : "push"
    }
}

/// A branch that moved on both sides. A pull only fast-forwards, so the person says here how the two come
/// together; nothing merges or rebases on its own.
struct GitDivergedRow: View {
    let client: any MachineRequesting
    let repositories: GitRepositories
    let checkout: GitCheckout
    let named: Bool

    var body: some View {
        let branch = checkout.branch ?? String(localized: "This branch")
        VStack(alignment: .leading, spacing: 8) {
            Text(
                named
                    ? "How do you want to update \(branch) in \(checkout.label)?"
                    : "How do you want to update \(branch)?"
            )
            .font(.callout)
            Text(
                "It has \(checkout.ahead) commits of its own and \(checkout.behind) from \(checkout.status?.upstream ?? String(localized: "the remote")). A pull only fast-forwards until you choose."
            ).font(.caption).foregroundStyle(MobileStyle.muted)
            HStack(spacing: 8) {
                Button("Merge") { pull("merge") }
                Button("Rebase") { pull("rebase") }
            }
            .buttonStyle(.mobileCapsule).disabled(repositories.busy)
        }
        .padding(.vertical, 6)
    }

    private func pull(_ strategy: String) {
        Task { await repositories.pull(client: client, cwd: checkout.path, strategy: strategy) }
    }
}

/// What the upstream has that the branch lacks, as a band over the changes. Behind alone, a pull fast-forwards; moved
/// on both sides, the person says how the two come together, as in `GitDivergedRow`.
struct GitIncomingBanner: View {
    let client: any MachineRequesting
    let repositories: GitRepositories
    let checkout: GitCheckout
    let named: Bool

    var body: some View {
        let upstream = checkout.status?.upstream ?? String(localized: "the remote")
        let diverged = GitPanel.diverged(checkout)
        PageBanner(
            icon: "arrow-down", title: String(localized: "\(upstream) has \(checkout.behind) new commits"),
            subtitle: subtitle(upstream: upstream, diverged: diverged)
        ) {
            HStack(spacing: MobileSpacing.small) {
                if diverged {
                    Button("Merge") { pull("merge") }
                    Button("Rebase") { pull("rebase") }
                } else {
                    Button("Pull") { pull(nil) }
                }
            }
            .disabled(repositories.busy)
        }
    }

    private func subtitle(upstream: String, diverged: Bool) -> String? {
        let choice = String(
            localized:
                "It has \(checkout.ahead) commits of its own and \(checkout.behind) from \(upstream). A pull only fast-forwards until you choose."
        )
        let lines = [named ? checkout.label : nil, diverged ? choice : nil].compactMap { $0 }
        return lines.isEmpty ? nil : lines.joined(separator: "\n")
    }

    private func pull(_ strategy: String?) {
        Task { await repositories.pull(client: client, cwd: checkout.path, strategy: strategy) }
    }
}

@MainActor @Observable final class GitRefsState {
    private(set) var refs: [GitRef] = []
    private(set) var stashes: [GitStash] = []
    private let state = RemotePageState()

    var branches: [GitRef] { refs.filter { $0.kind == .local } }
    var loading: Bool { state.loading }
    /// Why the last read failed; what an earlier one found stays.
    var problem: String? { state.problem }

    func clear() {
        refs = []
        stashes = []
        state.problem = nil
    }

    func load(client: any MachineRequesting, cwd: String) async {
        await state.read(loaded: !refs.isEmpty) { stillTheLatest in
            let answer = try await client.request(.gitRefs, payload: .object(["cwd": .string(cwd)]))
                .decoded(as: GitRefsResult.self)
            try stillTheLatest()
            refs = answer.refs
            stashes = answer.stashes
        }
    }
}

struct GitStashSheet: View {
    let stashes: [GitStash]
    @Binding var isPresented: Bool
    let onPick: (String) -> Void

    var body: some View {
        NavigationStack {
            MobileList {
                ForEach(stashes, id: \.ref) { stash in
                    Button {
                        onPick(stash.ref)
                        isPresented = false
                    } label: {
                        VStack(alignment: .leading, spacing: 3) {
                            Text(stash.ref).font(.callout.monospaced())
                            Text(stash.message).font(.caption).foregroundStyle(MobileStyle.muted).lineLimit(2)
                        }.modifier(MobileSidebarLabel())
                    }.modifier(MobileSidebarRow())
                }
            }
            .navigationTitle("Pop stash")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) { CloseButton { isPresented = false } }
            }
        }
    }
}
