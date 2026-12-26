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
    var project: FilesProject?
    var open: ((GitOpen) -> Void)?
    @State private var discard: GitConfirmation?
    @State private var confirmAbort = false
    /// The checkout whose conflicts are open, by path.
    @State private var resolving: String?

    private var checkouts: [GitCheckout] { repositories.checkouts }
    /// The one checkout that stopped halfway, which then heads the page.
    private var halted: GitCheckout? {
        let halted = checkouts.filter(\.halted)
        return halted.count == 1 ? halted[0] : nil
    }
    /// A lone repository that stopped halfway owns the bar at the bottom; among several, the others still commit and
    /// the stopped one finishes on its conflicts page.
    private var barHalted: GitCheckout? { repositories.named ? nil : halted }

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
        .navigationDestination(item: $resolving) { path in
            GitConflictsPage(client: client, session: repositories.conflicts[path: path])
                .toolbar { NeedsYouToolbarItem() }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) { bar }
        .alert(discard?.title ?? "", isPresented: $discard.isPresent(), presenting: discard) { pending in
            Button(pending.confirmLabel, role: .destructive) {
                guard case .discard(let cwd, let path) = pending else { return }
                Task {
                    let answer = await repositories.discard(client: client, cwd: cwd, path: path)
                    note = answer.map { answer in
                        answer.stash.map {
                            String(localized: "Discarded \(path). Restore it with git stash pop \($0).")
                        }
                            ?? String(localized: "Nothing to discard in \(path).")
                    }
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: { pending in
            Text(pending.detail)
        }
    }

    @ViewBuilder private var bar: some View {
        if let halted = barHalted, let operation = halted.operation {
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
            GitHaltedCard(client: client, repositories: repositories, checkout: halted, named: repositories.named) {
                resolving = halted.path
            }
        } else if onFolder == nil {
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
        if repositories.named {
            repositoryFolders(open)
        } else {
            fileFolders(open)
        }
    }

    /// Among several repositories each is a folder of its own with its branch and where it stands, and a repository
    /// that stopped halfway stands under Conflicts.
    @ViewBuilder private func repositoryFolders(_ open: @escaping (String, Bool) -> Void) -> some View {
        let conflicted = checkouts.filter(\.halted)
        if !conflicted.isEmpty {
            PageGroup(
                String(localized: "Conflicts"),
                value: String(localized: "\(conflicted.reduce(0) { $0 + $1.conflictCount }) files")
            ) {
                ForEach(conflicted) { checkout in
                    Button {
                        resolving = checkout.path
                    } label: {
                        PageRow(title: checkout.label, subtitle: conflictLine(checkout)) {
                            LucideIcon(name: gitRepoIcon(checkout.kind), size: 16).foregroundStyle(MobileStyle.muted)
                        } trailing: {
                            HStack(spacing: 7) {
                                Text(checkout.conflictCount, format: .number).foregroundStyle(MobileStyle.muted)
                                LucideIcon(name: "triangle-alert", size: 14).foregroundStyle(
                                    MobileStyle.statusNeedsYou)
                                PageChevron()
                            }
                            .font(.footnote)
                        }
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        ForEach([false, true], id: \.self) { untracked in
            let entries = GitChangeTree.entries(checkouts, named: true, untracked: untracked)
            let clean = untracked ? [] : checkouts.filter { $0.files.isEmpty && !$0.halted && $0.isRepository }
            if !entries.isEmpty || !clean.isEmpty {
                PageGroup(
                    untracked ? String(localized: "Unversioned files") : String(localized: "Changes"),
                    value: String(localized: "\(entries.count) files")
                ) {
                    ForEach(checkouts) { checkout in
                        let inside = entries.filter { $0.checkout.path == checkout.path }
                        if !inside.isEmpty {
                            repositoryRow(checkout, inside: inside) { open(checkout.label, untracked) }
                        }
                    }
                    ForEach(clean) { checkout in
                        PageRow(
                            title: checkout.label,
                            subtitle: [checkout.branch, String(localized: "no changes")].compactMap { $0 }.joined(
                                separator: " · "),
                            muted: true
                        ) {
                            LucideIcon(name: gitRepoIcon(checkout.kind), size: 16).foregroundStyle(MobileStyle.faint)
                        }
                    }
                }
            }
        }
    }

    private func conflictLine(_ checkout: GitCheckout) -> String {
        let session = repositories.conflicts[path: checkout.path]
        var parts = [checkout.branch].compactMap { $0 }
        if let operation = checkout.operation, session.loaded {
            parts.append(GitConflictModel.ongoing(operation, theirs: session.theirs))
        }
        return parts.joined(separator: " · ")
    }

    private func repositoryRow(_ checkout: GitCheckout, inside: [GitChangeEntry], open: @escaping () -> Void)
        -> some View
    {
        HStack(spacing: 0) {
            GitCheckbox(check: GitCheck.of(inside)) {
                let stage = GitCheck.of(inside) != .on
                Task {
                    await repositories.stage(
                        client: client, cwd: checkout.path, paths: inside.map(\.path), staged: stage)
                }
            }
            .padding(.leading, PageMetrics.margin - 6)
            Button(action: open) {
                PageRow(title: checkout.label, subtitle: checkout.branch) {
                    LucideIcon(name: gitRepoIcon(checkout.kind), size: 16).foregroundStyle(MobileStyle.muted)
                } trailing: {
                    HStack(spacing: 7) {
                        Text(inside.count, format: .number).foregroundStyle(MobileStyle.muted)
                        if checkout.ahead > 0 {
                            Text(verbatim: "\u{2191}\(checkout.ahead)").foregroundStyle(MobileStyle.statusNeedsYou)
                        }
                        if checkout.behind > 0 {
                            Text(verbatim: "\u{2193}\(checkout.behind)").foregroundStyle(MobileStyle.statusNeedsYou)
                        }
                        PageChevron()
                    }
                    .font(.footnote.monospacedDigit())
                }
                .padding(.leading, -PageMetrics.margin + 4)
            }
            .buttonStyle(.plain)
        }
        .disabled(repositories.busy)
        .contextMenu {
            Button(String(localized: "Pull"), lucideIcon: "arrow-down-to-line") { act(checkout, "pull") }
            Button(GitPanel.pushLabel(checkout), lucideIcon: "arrow-up-from-line") {
                act(checkout, GitPanel.pushKind(checkout))
            }
            Button(String(localized: "Sync"), lucideIcon: "refresh-cw") { act(checkout, "sync") }
            Button(String(localized: "Fetch"), lucideIcon: "cloud-download") { act(checkout, "fetch") }
            if let open = self.open {
                Divider()
                Button(String(localized: "Reveal in Files"), lucideIcon: "folder-search") {
                    open(.reveal(checkout.path))
                }
            }
        }
    }

    private func act(_ checkout: GitCheckout, _ kind: String) {
        Task { await repositories.act(client: client, cwd: checkout.path, kind: kind) }
    }

    @ViewBuilder private func fileFolders(_ open: @escaping (String, Bool) -> Void) -> some View {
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
                    openFolder: { open($0, false) }, project: project, open: self.open)
            }
        }
        let untracked = GitChangeTree.entries(checkouts, named: repositories.named, untracked: true)
        if !untracked.isEmpty {
            PageGroup(String(localized: "Unversioned files"), value: untracked.count.formatted()) {
                GitChangeRows(
                    client: client, repositories: repositories, entries: untracked, prefix: "", onDiff: onDiff,
                    onDiscard: { discard = .discard(cwd: $0.checkout.path, path: $0.path) },
                    openFolder: { open($0, true) }, project: project, open: self.open)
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
    let resolve: () -> Void

    private var session: GitConflictSession { repositories.conflicts[path: checkout.path] }

    /// Which repository and how many files, or once every file is resolved, that Continue finishes it.
    private var line: String {
        let count = checkout.conflictCount
        let files =
            count == 0
            ? String(localized: "Every file is resolved. Continue finishes it.")
            : String(localized: "\(count) files")
        return named ? "\(checkout.label) · \(files)" : files
    }

    var body: some View {
        HStack(spacing: MobileSpacing.medium) {
            LucideIcon(name: "triangle-alert", size: 18).foregroundStyle(MobileStyle.statusNeedsYou)
            VStack(alignment: .leading, spacing: 2) {
                Text(GitHaltedText.title(checkout, named: false)).font(.subheadline)
                Text(verbatim: line).font(.footnote).foregroundStyle(MobileStyle.muted)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Button("Resolve", action: resolve)
                .buttonStyle(MobileCapsuleButtonStyle())
        }
        .padding(.vertical, MobileSpacing.small)
        .padding(.leading, 14)
        .padding(.trailing, MobileSpacing.small)
        .background(MobileStyle.statusNeedsYou.opacity(0.14), in: RoundedRectangle(cornerRadius: 14))
        .padding(.horizontal, MobileSpacing.large)
        .padding(.vertical, 2)
        .pageListLoose()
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
