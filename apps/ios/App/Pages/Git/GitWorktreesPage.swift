import RuimtePulsar
import RuimteShared
import RuimteTransport
import SwiftUI

/// The worktrees of one repository by what they wait for, each with whose work it is, how much there is and how its
/// tests went. They are made, merged back and removed here.
struct GitWorktreesPage: View {
    let client: any MachineRequesting
    let repositories: GitRepositories
    let repo: String
    var workspace: MobileWorkspace?
    /// Opens a view of the project, closing what the page stands in; nil where nothing can.
    var openView: ((String) -> Void)?
    @State private var state: GitWorktreesState
    @State private var diff: GitDiffTarget?
    @State private var opened: String?

    init(
        client: any MachineRequesting, repositories: GitRepositories, repo: String, workspace: MobileWorkspace? = nil,
        openView: ((String) -> Void)? = nil
    ) {
        self.client = client
        self.repositories = repositories
        self.repo = repo
        self.workspace = workspace
        self.openView = openView
        _state = State(initialValue: GitWorktreesState(repo: repo))
    }

    var body: some View {
        MobileList {
            GitWorktreeStatusRows(client: client, state: state)
            if let outcome = state.outcome {
                GitWorktreeOutcomeSection(client: client, repositories: repositories, state: state, outcome: outcome)
            }
            if !state.loaded {
                MobileLoadingRow(String(localized: "Loading")).frame(maxWidth: .infinity).padding()
            } else if state.worktrees.isEmpty {
                ContentUnavailableView(
                    String(localized: "No worktrees"), lucideIcon: "git-fork",
                    description: Text("A chat in a worktree works on its own copy, apart from your files."))
            } else {
                ForEach(WorktreeEntry.grouped(state.worktrees, agents: workspace?.agents ?? []), id: \.group) { group in
                    MobileSection(group.group.label) {
                        ForEach(group.entries) { entry in
                            GitWorktreeRow(client: client, state: state, entry: entry) {
                                opened = entry.id
                            } onDiff: {
                                diff = $0
                            }
                        }
                    }
                }
            }
        }
        .navigationTitle("Worktrees")
        .navigationBarTitleDisplayMode(.inline)
        .navigationDestination(item: $diff) { target in
            GitDiffPage(
                client: client, target: target,
                project: workspace.map { FilesProject(workspace: $0, openView: openView) })
        }
        .navigationDestination(item: $opened) { path in
            if let worktree = state.worktrees.first(where: { $0.path == path }) {
                GitWorktreePage(
                    client: client, repositories: repositories, repo: repo, worktree: worktree, workspace: workspace,
                    openView: openView)
            }
        }
        .toolbar {
            ToolbarItem {
                Button(String(localized: "New worktree"), lucideIcon: "plus") { state.creating = true }
                    .disabled(state.busy)
            }
        }
        .task(id: repo) {
            await RemotePageLifecycle.run(
                client: client, events: [.gitWorktrees], load: { await state.load(client: client) })
        }
        .refreshable { await state.load(client: client) }
        .modifier(GitWorktreeDialogs(client: client, state: state, workspace: workspace))
    }
}

struct GitWorktreeStatusRows: View {
    let client: any MachineRequesting
    let state: GitWorktreesState

    var body: some View {
        if state.busy {
            GitBusyRow(
                text: state.progress ?? String(localized: "Working"),
                cancel: state.mergeAction == nil ? nil : { Task { await state.cancelMerge(client: client) } })
        }
        if let problem = state.problem {
            Label(problem, lucideIcon: "triangle-alert").foregroundStyle(MobileStyle.statusError)
        }
        if let note = state.note {
            Text(note).font(.caption).foregroundStyle(MobileStyle.muted)
        }
    }
}

struct GitWorktreeRow: View {
    let client: any MachineRequesting
    let state: GitWorktreesState
    let entry: WorktreeEntry
    let onOpen: () -> Void
    let onDiff: (GitDiffTarget) -> Void

    private var worktree: GitWorktree { entry.worktree }

    var body: some View {
        Button(action: onOpen) {
            HStack(alignment: .top, spacing: 10) {
                WorktreeMark(provider: entry.agent?.provider, missing: worktree.isMissing)
                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 6) {
                        Text(verbatim: entry.title)
                            .font(entry.agents.isEmpty ? .callout.monospaced() : .callout).lineLimit(1)
                            .foregroundStyle(MobileStyle.text)
                        if worktree.isLocked {
                            Image(lucide: "lock", size: 12).foregroundStyle(MobileStyle.muted)
                                .accessibilityLabel("Locked")
                        }
                        Spacer(minLength: 6)
                        status
                    }
                    HStack(spacing: 6) {
                        Text(
                            verbatim: entry.agents.isEmpty ? String(localized: "No agent works here") : worktree.branch
                        )
                        .font(entry.agents.isEmpty ? .caption : .caption.monospaced())
                        .foregroundStyle(MobileStyle.muted).lineLimit(1)
                        Spacer(minLength: 6)
                        if let size = worktree.size { WorktreeLineCounts(size: size) }
                    }
                    // A machine that does not measure the work says what the worktree holds instead.
                    if worktree.size == nil, !worktree.isMissing {
                        let detail = GitWorktreeText.rowDetail(worktree)
                        if !detail.isEmpty {
                            Text(detail).font(.caption).foregroundStyle(MobileStyle.muted).lineLimit(2)
                        }
                    }
                    if let wait = entry.wait {
                        Text(verbatim: wait.label).font(.caption).foregroundStyle(MobileStyle.statusNeedsYou)
                    } else if let operation = worktree.work?.operation {
                        Text(verbatim: GitWorktreeText.waiting(operation)).font(.caption)
                            .foregroundStyle(MobileStyle.statusNeedsYou)
                    }
                    if !worktree.isMissing, let tests = worktree.tests { WorktreeTestsLine(tests: tests) }
                }
            }
            .modifier(MobileSidebarLabel(disclosure: true))
        }
        .modifier(MobileSidebarRow())
        .disabled(state.busy)
        .swipeActions(edge: .trailing, allowsFullSwipe: false) {
            Button("Remove", role: .destructive) { Task { await state.ask(client: client, remove: worktree) } }
                .tint(MobileStyle.swipeDestructive)
            if !worktree.isMissing {
                Button("Merge") { Task { await state.ask(client: client, merge: worktree) } }
                    .tint(MobileStyle.swipeAction)
            }
        }
        .contextMenu {
            if !worktree.isMissing {
                Button(String(localized: "View all changes"), lucideIcon: "eye") { onDiff(.all(of: worktree)) }
                Button(
                    worktree.fromBranch.map { String(localized: "Merge into \($0)…") } ?? String(localized: "Merge…"),
                    lucideIcon: "git-merge"
                ) { Task { await state.ask(client: client, merge: worktree) } }
            }
            Button(String(localized: "Remove…"), lucideIcon: "trash", role: .destructive) {
                Task { await state.ask(client: client, remove: worktree) }
            }
        }
    }

    /// Since when the work stands as it does, or that an agent is at it.
    @ViewBuilder private var status: some View {
        if worktree.isMissing {
            Text("Folder missing").font(.caption).foregroundStyle(MobileStyle.muted)
        } else if entry.isWorking, entry.wait == nil {
            MobileStateMark(tone: .working)
        } else if let since = entry.since {
            TimelineView(.everyMinute) { timeline in
                Text(verbatim: Format.ago(milliseconds: timeline.date.timeIntervalSince1970 * 1000 - since))
                    .font(.caption).foregroundStyle(MobileStyle.muted)
            }
        }
    }
}

struct GitWorktreeOutcomeSection: View {
    let client: any MachineRequesting
    let repositories: GitRepositories
    let state: GitWorktreesState
    let outcome: GitWorktreeMergeOutcome

    var body: some View {
        switch outcome {
        case .conflict(let cwd, let files, let summary):
            Section {
                Label(summary, lucideIcon: "git-merge").foregroundStyle(MobileStyle.statusNeedsYou)
                if !files.isEmpty {
                    Text(files.joined(separator: ", ")).font(.caption).foregroundStyle(MobileStyle.muted).lineLimit(4)
                }
                NavigationLink {
                    GitConflictsPage(client: client, session: repositories.conflicts[path: cwd])
                } label: {
                    Label(String(localized: "Resolve"), lucideIcon: "file-exclamation-point")
                }
                Button(String(localized: "Abort merge"), lucideIcon: "ban", role: .destructive) {
                    state.confirmAbort = cwd
                }
                .disabled(state.busy)
            } header: {
                MobileSectionTitle("The merge waits for you")
            }
        case .refused(let code, let message, let request, let folderBranch):
            Section {
                Label(message, lucideIcon: "triangle-alert").foregroundStyle(MobileStyle.statusError)
                if let hint = GitWorktreeText.refusalHint(code) {
                    Text(hint).font(.caption).foregroundStyle(MobileStyle.muted)
                }
                if let branch = folderBranch, branch != request.worktree.branch {
                    Button(String(localized: "Merge into \(branch) instead"), lucideIcon: "git-merge") {
                        var retry = request
                        retry.into = branch
                        Task { await state.merge(client: client, request: retry) }
                    }.disabled(state.busy)
                }
                if code == .mergeWouldOverwrite {
                    Text(
                        "Stash and retry puts your changes in the target branch in a stash named \"\(GitWorktreeText.stashMessage(request.worktree.branch))\" and merges again."
                    ).font(.caption).foregroundStyle(MobileStyle.muted)
                    Button(String(localized: "Stash and retry"), lucideIcon: "archive") {
                        Task { await state.stashAndRetry(client: client, request: request) }
                    }.disabled(state.busy)
                }
                if code == .agentWorking {
                    Button(String(localized: "Stop the agents and merge"), lucideIcon: "git-merge") {
                        var retry = request
                        retry.stopAgent = true
                        Task { await state.merge(client: client, request: retry) }
                    }.disabled(state.busy)
                }
                Button("Dismiss") { state.outcome = nil }
            } header: {
                MobileSectionTitle("Could not merge \(request.worktree.branch)")
            }
        }
    }
}

struct GitWorktreeDialogs: ViewModifier {
    let client: any MachineRequesting
    @Bindable var state: GitWorktreesState
    var workspace: MobileWorkspace?

    func body(content: Content) -> some View {
        content
            .mobileSheet(isPresented: $state.creating) {
                GitPromptSheet(pending: .createWorktree(repo: state.repo)) { branch in
                    state.creating = false
                    Task { await state.add(client: client, branch: branch) }
                } onCancel: {
                    state.creating = false
                }
            }
            .mobileSheet(item: $state.merging) { worktree in
                GitWorktreeMergeSheet(client: client, worktree: worktree, workspace: workspace) { request in
                    state.merging = nil
                    Task { await state.merge(client: client, request: request) }
                } onCancel: {
                    state.merging = nil
                }
            }
            .alert(
                state.removal?.title ?? "",
                isPresented: $state.removal.isPresent(),
                presenting: state.removal
            ) { pending in
                Button(pending.confirmLabel, role: .destructive) {
                    Task { state.removal = await state.remove(client: client, removal: pending) }
                }
                if pending.force && !pending.worktree.isMissing {
                    Button("Merge first") { state.merging = pending.worktree }
                }
                Button("Cancel", role: .cancel) {}
            } message: { pending in
                Text(pending.detail)
            }
            .alert(
                "Abort the merge?",
                isPresented: $state.confirmAbort.isPresent(),
                presenting: state.confirmAbort
            ) { cwd in
                Button("Abort merge", role: .destructive) { Task { await state.abortMerge(client: client, cwd: cwd) } }
                Button("Cancel", role: .cancel) {}
            } message: { cwd in
                Text("\((cwd as NSString).lastPathComponent) goes back to how it was before the merge.")
            }
    }
}

/// The one question before a worktree is merged: how much there is and how its tests went, whether its loose work is
/// committed first and under what message, how its branch lands, and whether the worktree goes afterwards.
struct GitWorktreeMergeSheet: View {
    let client: any MachineRequesting
    let worktree: GitWorktree
    var workspace: MobileWorkspace?
    let onMerge: (GitWorktreeMergeRequest) -> Void
    let onCancel: () -> Void
    @AppStorage("ruimte.ios.worktreeMergeStrategy") private var strategy = GitMergeStrategy.squash.rawValue
    @State private var commitFirst = true
    @State private var subject = ""
    @State private var remove = true
    @State private var ended = 0

    private var chosen: GitMergeStrategy { GitMergeStrategy(rawValue: strategy) ?? .squash }
    private var needsMessage: Bool { (worktree.hasLooseWork && commitFirst) || chosen == .squash }
    private var blocked: Bool {
        (worktree.hasLooseWork && !commitFirst)
            || (needsMessage && subject.trimmingCharacters(in: .whitespaces).isEmpty)
    }

    var body: some View {
        // Read as the sheet stands, since an agent may begin or end a turn under it.
        let entry = WorktreeEntry(worktree, agents: workspace?.agents ?? [])
        let stopping = GitWorktreeStopping(entry.agents, remove: remove)
        NavigationStack {
            MobileForm {
                Section {
                    if let sentence = worktree.sizeSentence, let size = worktree.size, size.files > 0 {
                        HStack(alignment: .firstTextBaseline) {
                            Text(verbatim: sentence)
                            Spacer(minLength: MobileSpacing.small)
                            WorktreeLineCounts(size: size)
                        }
                    } else {
                        Text("It holds \(GitWorktreeText.mergeContents(worktree)).")
                    }
                    if let tests = worktree.tests { WorktreeTestsLine(tests: tests, detailed: true) }
                    if let line = stopping.line(ended: ended) {
                        Text(verbatim: line).foregroundStyle(MobileStyle.statusNeedsYou)
                    } else if let chat = GitWorktreeStopping.author(of: worktree, among: entry.agents) {
                        Text("\(chat.title) did this work.").foregroundStyle(MobileStyle.muted)
                    }
                    NavigationLink {
                        GitDiffPage(
                            client: client, target: .all(of: worktree),
                            project: workspace.map { FilesProject(workspace: $0) })
                    } label: {
                        Text("View all changes")
                    }
                } footer: {
                    Text(
                        "The merge runs in the checkout that has \(worktree.fromBranch ?? String(localized: "its target branch")) out."
                    )
                }
                if worktree.hasLooseWork {
                    Section {
                        Toggle("Commit uncommitted files first", isOn: $commitFirst)
                    } footer: {
                        if !commitFirst {
                            Text("Otherwise the merge leaves that work behind.")
                        }
                    }
                }
                if needsMessage {
                    MobileSection("Commit message") {
                        TextField("Commit message", text: $subject)
                            .font(.body.monospaced()).autocorrectionDisabled().textInputAutocapitalization(.never)
                    }
                }
                Section {
                    Picker("Strategy", selection: $strategy) {
                        ForEach(GitMergeStrategy.allCases) { option in
                            Text(option.label).tag(option.rawValue)
                        }
                    }.pickerStyle(.segmented)
                } header: {
                    MobileSectionTitle("Strategy")
                } footer: {
                    Text(chosen.line)
                }
                Section {
                    Toggle("Remove the worktree and its branch afterwards", isOn: $remove)
                }
            }
            .navigationTitle(
                worktree.fromBranch.map { String(localized: "Merge \(worktree.branch) into \($0)") }
                    ?? String(localized: "Merge \(worktree.branch)")
            )
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { CloseButton(action: onCancel) }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                GitBottomBar {
                    // Plain once tests failed, so it takes a choice and not a habit.
                    GitBarButton(
                        title: GitWorktreeText.mergeButton(stops: stopping.stops, testsFailed: worktree.testsFailed),
                        prominent: !worktree.testsFailed
                    ) {
                        onMerge(
                            GitWorktreeMergeRequest(
                                worktree: worktree, strategy: chosen, commitFirst: worktree.hasLooseWork && commitFirst,
                                subject: needsMessage ? subject : "", remove: remove, stopAgent: stopping.stops))
                    }
                    .disabled(blocked)
                }
            }
        }
        .task {
            let agents = workspace?.agents.filter { $0.isIn(worktree) } ?? []
            subject = GitWorktreeText.defaultSubject(agents.first?.title ?? worktree.branch)
        }
        .task(id: stopping.working.map(\.id)) {
            ended = 0
            guard !stopping.working.isEmpty else { return }
            ended = await ChatSubagents.agentsEnded(with: stopping.working.map(\.id), client: client) ?? 0
        }
    }
}

/// The agents a merge stops: those in a turn, and any still open in a worktree that goes afterwards.
struct GitWorktreeStopping: Equatable {
    let working: [ProjectAgent]
    let open: [ProjectAgent]

    init(_ agents: [ProjectAgent], remove: Bool) {
        working = agents.filter(\.working)
        open = remove ? agents.filter { $0.live && !$0.working } : []
    }

    var stops: Bool { !working.isEmpty || !open.isEmpty }

    /// What the merge stops first; `ended` counts the agents those opened, which go with them.
    func line(ended: Int) -> String? {
        if !working.isEmpty {
            let names = WorktreeEntry.names(working)
            guard working.count > 1 else {
                return ended == 0
                    ? String(localized: "\(names) is still working. Merging stops it first.")
                    : String(
                        localized: "\(names) is still working. Merging stops it first, with \(ended) agents it opened.")
            }
            return ended == 0
                ? String(localized: "\(names) are still working. Merging stops them first.")
                : String(
                    localized: "\(names) are still working. Merging stops them first, with \(ended) agents they opened."
                )
        }
        guard !open.isEmpty else { return nil }
        let names = WorktreeEntry.names(open)
        return open.count == 1
            ? String(localized: "\(names) is still open in it and stops first.")
            : String(localized: "\(names) are still open in it and stop first.")
    }

    /// The chat a worktree was made for, else the only one that works in it.
    static func author(of worktree: GitWorktree, among agents: [ProjectAgent]) -> ProjectAgent? {
        let chats = agents.filter { $0.kind == .chat && $0.isIn(worktree) }
        return chats.first { $0.id == worktree.nodeId } ?? (chats.count == 1 ? chats[0] : nil)
    }
}
