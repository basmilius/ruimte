import RuimtePulsar
import RuimteTransport
import SwiftUI

/// The Changes segment: every change of every repository grouped the way a person acts on them, what waits on a
/// person in a checkout that stopped halfway, and the commit at the bottom. A checkout that waits puts Abort and
/// Continue where the commit was, since nothing else can be committed there until it is done.
struct GitChangesList: View {
    let client: any MachineRequesting
    let repositories: GitRepositories
    let folder: String
    @Binding var note: String?
    let onDiff: (GitDiffTarget) -> Void
    let onConflict: (GitConflictTarget) -> Void
    let onCommit: () -> Void
    var commit: GitCommitModel?
    /// Opens a folder of the changes, of the untracked files when the flag says so.
    var onFolder: ((String, Bool) -> Void)?
    var header: AnyView?
    var footer: AnyView?
    @State private var discard: GitConfirmation?
    @State private var confirmAbort = false

    private var checkouts: [GitCheckout] { repositories.checkouts }
    /// The one checkout that stopped halfway, which then owns the bar at the bottom.
    private var halted: GitCheckout? {
        let halted = checkouts.filter(\.halted)
        return halted.count == 1 ? halted[0] : nil
    }

    var body: some View {
        PageList {
            if let header { header }
            if let problem = repositories.problem {
                VStack(alignment: .leading, spacing: 12) {
                    Label(problem, lucideIcon: "triangle-alert").foregroundStyle(MobileStyle.statusError).textSelection(
                        .enabled)
                    Button("Try again") { Task { await repositories.reload(client: client, folder: folder) } }
                }.padding(.vertical, 8)
            }
            if repositories.busy {
                GitBusyRow(text: repositories.step ?? repositories.progress ?? String(localized: "Working"))
            }
            if let note {
                Text(note).font(.caption).foregroundStyle(MobileStyle.muted).textSelection(.enabled)
            }
            if repositories.loading {
                MobileLoadingRow(String(localized: "Loading")).frame(maxWidth: .infinity).padding()
            } else if checkouts.isEmpty {
                ContentUnavailableView(
                    String(localized: "No Git repository"), lucideIcon: "git-branch", description: Text(folder))
            } else {
                waiting
                ForEach(checkouts.filter { $0.behind > 0 && $0.status?.upstream != nil }) { checkout in
                    GitIncomingBanner(
                        client: client, repositories: repositories, checkout: checkout, named: repositories.named)
                }
                changes
            }
            if let footer { footer }
        }
        .refreshable { await repositories.reload(client: client, folder: folder) }
        .safeAreaInset(edge: .bottom, spacing: 0) { bar }
        .alert(discard?.title ?? "", isPresented: $discard.isPresent(), presenting: discard) { pending in
            Button(pending.confirmLabel, role: .destructive) {
                guard case .discard(let cwd, let path) = pending else { return }
                Task {
                    let stash = await repositories.discard(client: client, cwd: cwd, path: path)
                    note =
                        stash.map { String(localized: "Discarded \(path). Restore it with git stash pop \($0).") }
                        ?? String(localized: "Nothing to discard in \(path).")
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: { pending in
            Text(pending.detail)
        }
    }

    @ViewBuilder private var bar: some View {
        if let halted, let operation = halted.operation {
            let session = repositories.conflicts[path: halted.path]
            GitBottomBar {
                GitBarButton(title: String(localized: "Abort"), prominent: false, role: .destructive) {
                    confirmAbort = true
                }
                .disabled(session.busy)
                GitBarButton(title: String(localized: "Continue")) { Task { await finish(halted, "continue") } }
                    .disabled(session.busy || halted.conflictCount > 0)
            }
            .modifier(
                GitAbortConfirmation(operation: operation, isPresented: $confirmAbort) {
                    Task { await finish(halted, "abort") }
                })
        } else if !checkouts.isEmpty, let commit {
            GitCommitDock(client: client, model: commit, note: $note, more: onCommit)
        } else if !checkouts.isEmpty {
            GitBottomBar {
                GitBarButton(title: GitPanel.commitTitle(checkouts), action: onCommit)
                    .disabled(repositories.busy || GitPanel.commitTargets(checkouts).targets.isEmpty)
            }
        }
    }

    @ViewBuilder private var waiting: some View {
        if let halted {
            GitHaltedCard(client: client, repositories: repositories, checkout: halted, named: repositories.named)
        } else {
            let all = checkouts.filter(\.halted)
            if !all.isEmpty {
                Section("Waiting on you") {
                    ForEach(all) { checkout in
                        GitHaltedRows(
                            client: client, repositories: repositories, checkout: checkout, named: repositories.named)
                    }
                }
            }
        }
    }

    @ViewBuilder private var changes: some View {
        if repositories.changeCount == 0 {
            PageRow(title: String(localized: "Working tree clean")) {
                PageGlyph(icon: "circle-check", color: MobileStyle.statusIdle)
            }
        }
        if let onFolder {
            folders(onFolder)
        } else {
            groups
        }
        if checkouts.contains(where: { $0.status?.truncated == true }) || repositories.truncated {
            PageNote(text: String(localized: "Some of what changed was left out of this list."))
        }
    }

    /// The changes as the desktop's panel shows them: Conflicts, Changes and Unversioned files, each a folder at a
    /// time with a box per row.
    @ViewBuilder private func folders(_ open: @escaping (String, Bool) -> Void) -> some View {
        let conflicted = checkouts.flatMap { checkout in checkout.files(state: "conflicted").map { (checkout, $0) } }
        if !conflicted.isEmpty {
            PageGroup(String(localized: "Conflicts"), value: conflicted.count.formatted()) {
                ForEach(conflicted, id: \.1.path) { checkout, file in
                    fileRow(checkout: checkout, file: file, group: "conflicted")
                }
            }
        }
        let tracked = GitChangeTree.entries(checkouts, named: repositories.named, untracked: false)
        if !tracked.isEmpty {
            PageGroup(String(localized: "Changes"), value: String(localized: "\(tracked.count) files")) {
                GitChangeRows(
                    client: client, repositories: repositories, entries: tracked, prefix: "", onDiff: onDiff,
                    onDiscard: { discard = .discard(cwd: $0.checkout.path, path: $0.path) },
                    openFolder: { open($0, false) })
            }
        }
        let untracked = GitChangeTree.entries(checkouts, named: repositories.named, untracked: true)
        if !untracked.isEmpty {
            PageGroup(String(localized: "Unversioned files"), value: untracked.count.formatted()) {
                GitChangeRows(
                    client: client, repositories: repositories, entries: untracked, prefix: "", onDiff: onDiff,
                    onDiscard: { discard = .discard(cwd: $0.checkout.path, path: $0.path) },
                    openFolder: { open($0, true) })
            }
        }
    }

    @ViewBuilder private var groups: some View {
        ForEach(gitFileGroups, id: \.self) { group in
            let sections = checkouts.map { ($0, $0.files(state: group)) }.filter { !$0.1.isEmpty }
            if !sections.isEmpty {
                Section {
                    ForEach(sections, id: \.0.id) { checkout, files in
                        if repositories.named {
                            GitRepoHeaderRow(
                                checkout: checkout, count: files.count, staged: group == "staged",
                                conflicted: group == "conflicted", busy: repositories.busy
                            ) {
                                Task { await stage(checkout, files, group) }
                            }
                        }
                        ForEach(files, id: \.path) { file in
                            fileRow(checkout: checkout, file: file, group: group)
                        }
                    }
                } header: {
                    GitGroupHeader(
                        group: group, count: sections.reduce(0) { $0 + $1.1.count }, busy: repositories.busy
                    ) {
                        Task {
                            for (checkout, files) in sections { await stage(checkout, files, group) }
                        }
                    }
                }
            }
        }
    }

    private func stage(_ checkout: GitCheckout, _ files: [GitStatusFile], _ group: String) async {
        await repositories.stage(
            client: client, cwd: checkout.path, paths: files.map(\.path), staged: group != "staged")
    }

    private func fileRow(checkout: GitCheckout, file: GitStatusFile, group: String) -> some View {
        let path = file.path
        let folderName = (path as NSString).deletingLastPathComponent
        return Button {
            if group == "conflicted" {
                onConflict(GitConflictTarget(cwd: checkout.path, path: path))
            } else {
                onDiff(GitDiffTarget(cwd: checkout.path, path: path, staged: group == "staged", commit: nil))
            }
        } label: {
            HStack(spacing: 10) {
                Text(group == "conflicted" ? "!" : String(file.status.prefix(1)))
                    .font(.caption.monospaced().weight(.semibold))
                    .foregroundStyle(
                        group == "conflicted" ? MobileStyle.statusNeedsYou : gitStatusColor(file.status)
                    )
                    .frame(width: 16, alignment: .leading)
                VStack(alignment: .leading, spacing: 3) {
                    Text((path as NSString).lastPathComponent).lineLimit(1)
                    Text(
                        group == "untracked"
                            ? [folderName, String(localized: "new", comment: "A file git does not track yet")].filter {
                                !$0.isEmpty
                            }.joined(separator: " · ") : folderName
                    )
                    .font(.caption).foregroundStyle(MobileStyle.muted).lineLimit(1).truncationMode(.head)
                }
                Spacer(minLength: 8)
                if group == "conflicted" {
                    Text("Resolve").font(.caption.weight(.medium)).foregroundStyle(MobileStyle.statusNeedsYou)
                } else {
                    GitLineCounts(file: file)
                }
            }
            .modifier(MobileSidebarLabel(disclosure: true))
        }
        .modifier(MobileSidebarRow())
        .swipeActions(edge: .trailing, allowsFullSwipe: false) {
            Button(group == "staged" ? "Unstage" : group == "conflicted" ? "Stage as resolved" : "Stage") {
                Task { await stage(checkout, [file], group) }
            }.tint(MobileStyle.swipeAction).disabled(repositories.busy)
            if group != "conflicted" {
                Button("Discard", role: .destructive) { discard = .discard(cwd: checkout.path, path: path) }
                    .tint(MobileStyle.swipeDestructive).disabled(repositories.busy)
            }
        }
        .contextMenu {
            Button(
                group == "staged"
                    ? String(localized: "Unstage file")
                    : group == "conflicted" ? String(localized: "Stage as resolved") : String(localized: "Stage file"),
                lucideIcon: group == "staged" ? "minus" : "plus"
            ) {
                Task { await stage(checkout, [file], group) }
            }
            if group != "conflicted" {
                Button(String(localized: "Discard changes"), lucideIcon: "trash", role: .destructive) {
                    discard = .discard(cwd: checkout.path, path: path)
                }
            }
        }
    }

    private func finish(_ checkout: GitCheckout, _ action: String) async {
        await repositories.conflicts[path: checkout.path].finish(client: client, action: action)
        await repositories.refresh(client: client, cwd: checkout.path)
    }
}

/// A checkout that stopped halfway, as the head of the Changes segment: what waits, how many files still
/// conflict, and the way to all of them. Abort and Continue sit in the bar below it.
struct GitHaltedCard: View {
    let client: any MachineRequesting
    let repositories: GitRepositories
    let checkout: GitCheckout
    let named: Bool

    private var session: GitConflictSession { repositories.conflicts[path: checkout.path] }

    var body: some View {
        NavigationLink {
            GitConflictsPage(client: client, session: session)
        } label: {
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 8) {
                    Image(lucide: "git-merge", size: 16)
                    Text(GitHaltedText.title(checkout, named: named)).font(.callout.weight(.semibold))
                }
                .foregroundStyle(MobileStyle.statusNeedsYou)
                Text(
                    GitHaltedText.detail(
                        checkout, ours: session.loaded ? session.ours : nil,
                        theirs: session.loaded ? session.theirs : nil)
                )
                .font(.caption).foregroundStyle(MobileStyle.muted)
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(MobileStyle.fill, in: RoundedRectangle(cornerRadius: 14))
        }
        .task(id: checkout.conflictCount) { await session.load(client: client) }
        if session.busy {
            GitBusyRow(text: session.progress ?? String(localized: "Working"))
        }
        if let problem = session.problem {
            Label(problem, lucideIcon: "triangle-alert").font(.caption).foregroundStyle(MobileStyle.statusError)
        }
        if let note = session.note {
            Text(note).font(.caption).foregroundStyle(MobileStyle.muted)
        }
    }
}

enum GitHaltedText {
    static func title(_ checkout: GitCheckout, named: Bool) -> String {
        let what =
            switch checkout.operation {
            case "merge": String(localized: "A merge waits on you")
            case "rebase": String(localized: "A rebase waits on you")
            case "cherry-pick": String(localized: "A cherry-pick waits on you")
            case "revert": String(localized: "A revert waits on you")
            default: String(localized: "Files conflict")
            }
        return named ? "\(what) (\(checkout.label))" : what
    }

    static func detail(_ checkout: GitCheckout, ours: String?, theirs: String?) -> String {
        let count = checkout.conflictCount
        let files =
            count == 0
            ? String(localized: "Every file is resolved. Continue finishes it.")
            : String(localized: "\(count) files conflict.")
        guard let ours, let theirs else { return files }
        return String(
            localized: "\(ours) against \(theirs). \(files)",
            comment: "%1$@ and %2$@ are git refs, %3$@ the sentence on how many files conflict")
    }
}
