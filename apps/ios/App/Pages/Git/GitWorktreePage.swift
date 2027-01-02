import RuimtePulsar
import RuimteTransport
import SwiftUI

/// One worktree, as the desktop's head over it: whose work it is, how much there is, how the tests went, and the ways
/// to its changes, a merge and a removal.
struct GitWorktreePage: View {
    let client: any MachineRequesting
    let repositories: GitRepositories
    let path: String
    var workspace: MobileWorkspace?
    /// Opens a view of the project, closing what the page stands in; nil where nothing can.
    var openView: ((String) -> Void)?
    @State private var state: GitWorktreesState
    @State private var diff: GitDiffTarget?
    @State private var chat: ProjectAgent?
    @State private var resolving = false
    @Environment(\.movedOn) private var movedOn

    init(
        client: any MachineRequesting, repositories: GitRepositories, repo: String, worktree: GitWorktree,
        workspace: MobileWorkspace? = nil, openView: ((String) -> Void)? = nil
    ) {
        self.client = client
        self.repositories = repositories
        path = worktree.path
        self.workspace = workspace
        self.openView = openView
        _state = State(initialValue: GitWorktreesState(repo: repo, worktrees: [worktree]))
    }

    var body: some View {
        let agents = workspace?.agents ?? []
        let entry = state.worktrees.first { $0.path == path }.map { WorktreeEntry($0, agents: agents) }
        PageList {
            Group {
                GitWorktreeStatusRows(client: client, state: state)
                if let outcome = state.outcome {
                    GitWorktreeOutcomeSection(
                        client: client, repositories: repositories, state: state, outcome: outcome)
                }
            }
            .padding(.horizontal, PageMetrics.margin)
            .padding(.vertical, MobileSpacing.xSmall)
            if let entry {
                rows(entry, agents: agents)
            } else {
                ContentUnavailableView(
                    String(localized: "This worktree is already gone."), lucideIcon: "folder-x"
                )
                .pageListLoose()
            }
        }
        .navigationTitle(entry?.title ?? MachinePath(inferring: path).name(path))
        .navigationSubtitle(entry.map { $0.agents.isEmpty ? $0.group.label : $0.worktree.branch } ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .modifier(GitWorktreeBar(entry: entry, client: client, state: state) { resolving = true })
        .contentDestination(item: $diff) { target in
            GitDiffPage(
                client: client, target: target,
                project: workspace.map { FilesProject(workspace: $0, openView: openView) }
            )
        }
        .contentDestination(item: $chat) { agent in
            if let workspace {
                ChatScreen(
                    client: client, chatID: agent.id, title: agent.title, isPrepared: true, workspace: workspace)
            }
        }
        .navigationDestination(isPresented: $resolving) {
            GitConflictsPage(client: client, session: repositories.conflicts[path: path])
        }
        .task(id: path) {
            await RemotePageLifecycle.run(
                client: client, events: [.gitWorktrees], load: { await state.load(client: client) })
        }
        .refreshable { await state.load(client: client) }
        .modifier(GitWorktreeDialogs(client: client, state: state, workspace: workspace))
    }

    @ViewBuilder private func rows(_ entry: WorktreeEntry, agents: [ProjectAgent]) -> some View {
        let worktree = entry.worktree
        PageGroup(String(localized: "Agents")) {
            if entry.agents.isEmpty {
                PageNote(text: String(localized: "No agent works here"))
            }
            ForEach(entry.agents) { agent in
                Button {
                    show(agent, among: agents)
                } label: {
                    PageRow(title: agent.title, subtitle: opener(of: agent, among: agents)) {
                        WorktreeMark(provider: agent.provider, missing: false)
                    } trailing: {
                        HStack(spacing: 7) {
                            if let wait = agent.wait {
                                Text(verbatim: wait.label).foregroundStyle(MobileStyle.statusNeedsYou)
                            } else if agent.working {
                                MobileStateMark(tone: .working)
                            }
                            PageChevron()
                        }
                        .font(.footnote)
                    }
                }
                .buttonStyle(.plain)
                .accessibilityHint("Show agent")
            }
        }
        if !worktree.isMissing {
            PageGroup(String(localized: "Changes")) {
                VStack(alignment: .leading, spacing: MobileSpacing.small) {
                    HStack(alignment: .firstTextBaseline) {
                        Text(verbatim: worktree.sizeSentence ?? GitWorktreeText.changes(worktree))
                            .foregroundStyle(MobileStyle.text)
                        Spacer(minLength: MobileSpacing.small)
                        if let size = worktree.size { WorktreeLineCounts(size: size) }
                    }
                    if let place = GitWorktreeText.place(worktree) {
                        Text(verbatim: place).foregroundStyle(MobileStyle.muted)
                    }
                    if let tests = worktree.tests { WorktreeTestsLine(tests: tests, detailed: true) }
                }
                .font(.footnote)
                .padding(.horizontal, PageMetrics.margin)
                .padding(.vertical, MobileSpacing.small)
                Button {
                    diff = .all(of: worktree)
                } label: {
                    PageRow(title: String(localized: "View all changes")) {
                        PageGlyph(icon: "file-diff")
                    } trailing: {
                        PageChevron()
                    }
                }
                .buttonStyle(.plain)
            }
        }
    }

    private func opener(of agent: ProjectAgent, among agents: [ProjectAgent]) -> String? {
        guard let id = agent.openedBy, let opener = agents.first(where: { $0.id == id }) else { return nil }
        return String(localized: "Opened by \(opener.title)", comment: "%@ is the chat that opened an agent")
    }

    /// A view of the project comes into view; an agent that stands in none opens its conversation here, and a terminal
    /// there, which has no page of its own, the node that opened it.
    private func show(_ agent: ProjectAgent, among agents: [ProjectAgent]) {
        if workspace?.canOpen(agent.id) == true, let openView {
            movedOn()
            openView(agent.id)
        } else if agent.kind == .chat {
            chat = agent
        } else if let id = agent.openedBy, let opener = agents.first(where: { $0.id == id }) {
            show(opener, among: agents.filter { $0.id != agent.id })
        }
    }
}

/// Merge or, where a merge or a rebase stopped halfway, Resolve, and Remove, floating at the bottom of a worktree.
private struct GitWorktreeBar: ViewModifier {
    let entry: WorktreeEntry?
    let client: any MachineRequesting
    let state: GitWorktreesState
    let resolve: () -> Void

    func body(content: Content) -> some View {
        if let worktree = entry?.worktree {
            content.pageBottomBar {
                Button(String(localized: "Remove…"), lucideIcon: "trash", role: .destructive) {
                    Task { await state.ask(client: client, remove: worktree) }
                }
                .disabled(state.busy)
                Spacer(minLength: 0)
                if worktree.work?.operation != nil {
                    Button(String(localized: "Resolve"), lucideIcon: "file-exclamation-point", action: resolve)
                        .disabled(state.busy)
                } else if !worktree.isMissing {
                    Button(String(localized: "Merge…"), lucideIcon: "git-merge") {
                        Task { await state.ask(client: client, merge: worktree) }
                    }
                    .disabled(state.busy)
                }
            }
        } else {
            content
        }
    }
}

/// The CLI of the agent in a worktree, or the worktree's own mark while none works there.
struct WorktreeMark: View {
    let provider: String?
    let missing: Bool

    var body: some View {
        Group {
            if let provider {
                ProviderMark(provider: provider, size: 16, tint: MobileStyle.muted)
            } else {
                Image(lucide: missing ? "folder-x" : "git-fork", size: 16).foregroundStyle(MobileStyle.muted)
                    .accessibilityHidden(true)
            }
        }
        .frame(width: PageMetrics.glyph)
    }
}

extension GitDiffTarget {
    /// Everything a worktree holds over the branch it was made from, committed or not.
    static func all(of worktree: GitWorktree) -> GitDiffTarget {
        GitDiffTarget(cwd: worktree.path, path: nil, staged: false, commit: nil, base: worktree.base)
    }
}
