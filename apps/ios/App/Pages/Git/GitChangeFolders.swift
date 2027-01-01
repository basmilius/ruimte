import RuimtePulsar
import RuimteTransport
import SwiftUI

/// Whether a file, folder or repository is in the next commit: wholly, partly or not.
enum GitCheck: Equatable {
    case on, off, partial

    static func of(_ entries: [GitChangeEntry]) -> GitCheck {
        let checks = Set(entries.map(\.check))
        if checks == [.on] { return .on }
        if checks == [.off] || checks.isEmpty { return .off }
        return .partial
    }
}

/// One changed file of one repository, its staged and unstaged halves together, as the desktop's panel shows it
/// with a box that stages it.
struct GitChangeEntry: Identifiable, Equatable {
    let checkout: GitCheckout
    /// The path under the repository.
    let path: String
    /// Where it stands in the list: the repository's label first while the page holds more than one.
    let key: String
    var staged: GitStatusFile?
    var unstaged: GitStatusFile?

    var id: String { "\(checkout.path)\u{0}\(path)" }
    var check: GitCheck {
        if staged != nil && unstaged != nil { return .partial }
        return staged != nil ? .on : .off
    }
    var letter: String {
        let status = (unstaged ?? staged)?.status ?? "M"
        return unstaged?.state == .untracked ? "U" : String(status.prefix(1))
    }
    var added: Int { Int((staged?.added ?? 0) + (unstaged?.added ?? 0)) }
    var deleted: Int { Int((staged?.deleted ?? 0) + (unstaged?.deleted ?? 0)) }
    var name: String { (path as NSString).lastPathComponent }
    var absolute: String { "\(checkout.path)/\(path)" }
    var target: GitDiffTarget { GitDiffTarget(cwd: checkout.path, path: path, staged: check == .on, commit: nil) }
}

/// Where a row of changes leads outside Git: the file itself, or its folder in Files.
enum GitOpen: Hashable {
    case file(String)
    case reveal(String)

    var isFile: Bool { if case .file = self { true } else { false } }
}

/// Copy as @mention and the other ways to copy a path, for the menus of files and folders.
struct GitCopyItems: View {
    let absolute: String
    /// The path under the repository, which git and a mention name it by.
    let relative: String
    var project: FilesProject?

    private var mention: String {
        "@" + (project.flatMap { FilesMention.relative(folder: $0.folder, path: absolute) } ?? relative)
    }

    var body: some View {
        Button(String(localized: "Copy as @mention"), lucideIcon: "at-sign") {
            UIPasteboard.general.string = mention
        }
        Menu {
            Button(String(localized: "Copy path"), lucideIcon: "copy") { UIPasteboard.general.string = absolute }
            Button(String(localized: "Copy relative path"), lucideIcon: "copy") {
                UIPasteboard.general.string = relative
            }
            Button(String(localized: "Copy name"), lucideIcon: "copy") {
                UIPasteboard.general.string = MachinePath(inferring: absolute).name(absolute)
            }
        } label: {
            Label(String(localized: "More ways to copy"), lucideIcon: "copy")
        }
    }
}

/// A changed file a folder tree places by `key`, its path from the top of that tree.
protocol GitTreeFile {
    var key: String { get }
    var name: String { get }
}

extension GitChangeEntry: GitTreeFile {}

extension GitDiffFile: GitTreeFile {
    var key: String { path }
    var name: String { (path as NSString).lastPathComponent }
    var letter: String {
        switch kind {
        case .add: "A"
        case .delete: "D"
        default: "M"
        }
    }
}

/// A row of a folder of changed files: a folder, with every file below it, or a file.
enum GitChangeRow<File: GitTreeFile>: Identifiable {
    case folder(name: String, key: String, entries: [File])
    case file(File)

    var id: String {
        switch self {
        case .folder(_, let key, _): "folder:\(key)"
        case .file(let file): "file:\(file.key)"
        }
    }
}

enum GitChangeTree {
    /// The tracked changes of every checkout, or with `untracked` the files git does not know yet.
    static func entries(_ checkouts: [GitCheckout], named: Bool, untracked: Bool) -> [GitChangeEntry] {
        var result: [GitChangeEntry] = []
        for checkout in checkouts {
            var byPath: [String: GitChangeEntry] = [:]
            var order: [String] = []
            for file in checkout.files {
                let isUntracked = file.state == .untracked
                guard file.state != .conflicted, isUntracked == untracked else { continue }
                if byPath[file.path] == nil {
                    let key = named ? "\(checkout.label)/\(file.path)" : file.path
                    byPath[file.path] = GitChangeEntry(checkout: checkout, path: file.path, key: key)
                    order.append(file.path)
                }
                if file.state == .staged {
                    byPath[file.path]?.staged = file
                } else {
                    byPath[file.path]?.unstaged = file
                }
            }
            result += order.compactMap { byPath[$0] }
        }
        return result
    }

    /// The rows directly inside the folder `prefix` ("" for the top): folders first, a folder with one folder in
    /// it and nothing else merged into one row so a person does not tap four times, then the files.
    static func rows<File: GitTreeFile>(_ entries: [File], under prefix: String) -> [GitChangeRow<File>] {
        let start = prefix.isEmpty ? "" : prefix + "/"
        var folders: [String: [File]] = [:]
        var files: [File] = []
        for entry in entries where entry.key.hasPrefix(start) {
            let rest = entry.key.dropFirst(start.count)
            if let slash = rest.firstIndex(of: "/") {
                folders[String(rest[..<slash]), default: []].append(entry)
            } else {
                files.append(entry)
            }
        }
        let folderRows = folders.keys.sorted { $0.localizedStandardCompare($1) == .orderedAscending }.map { name in
            collapse(name: name, key: start + name, entries: folders[name] ?? [])
        }
        let fileRows = files.sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }.map(
            GitChangeRow.file)
        return folderRows + fileRows
    }

    /// A folder row's path on the machine and under its repository; nil for a repository's own row and for a folder
    /// above it.
    static func folder(key: String, in checkout: GitCheckout, named: Bool) -> (absolute: String, relative: String)? {
        let label = named ? checkout.label + "/" : ""
        guard key.hasPrefix(label) else { return nil }
        let relative = String(key.dropFirst(label.count))
        return ("\(checkout.path)/\(relative)", relative)
    }

    private static func collapse<File: GitTreeFile>(name: String, key: String, entries: [File]) -> GitChangeRow<File> {
        let inner = rows(entries, under: key)
        if inner.count == 1, case .folder(let child, let childKey, let childEntries) = inner[0] {
            return .folder(name: "\(name) \u{2215} \(child)", key: childKey, entries: childEntries)
        }
        return .folder(name: name, key: key, entries: entries)
    }
}

/// The box at the start of a row of changes, which stages what the row holds or takes it out again.
struct GitCheckbox: View {
    let check: GitCheck
    let toggle: () -> Void

    var body: some View {
        Button(action: toggle) {
            GitCheckboxMark(check: check)
                .frame(width: 32, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(
            check == .on ? Text("Staged") : check == .partial ? Text("Partly staged") : Text("Not staged")
        )
        .accessibilityHint(check == .on ? Text("Unstages it") : Text("Stages it"))
    }
}

/// The box itself, for a row that is a button as a whole.
struct GitCheckboxMark: View {
    var check: GitCheck

    init(check: GitCheck) { self.check = check }
    init(on: Bool) { check = on ? .on : .off }

    var body: some View {
        RoundedRectangle(cornerRadius: 6)
            .strokeBorder(check == .off ? MobileStyle.faint : MobileStyle.text, lineWidth: 1.5)
            .background(check == .off ? Color.clear : MobileStyle.text, in: RoundedRectangle(cornerRadius: 6))
            .overlay {
                if check != .off {
                    LucideIcon(name: check == .on ? "check" : "minus", size: 12).foregroundStyle(MobileStyle.surface)
                }
            }
            .frame(width: 20, height: 20)
    }
}

/// The rows of one folder of changes. A folder opens its own page, a file its diff.
struct GitChangeRows: View {
    let client: any MachineRequesting
    let repositories: GitRepositories
    let entries: [GitChangeEntry]
    let prefix: String
    let onDiff: (GitDiffTarget) -> Void
    let onDiscard: (GitChangeEntry) -> Void
    let openFolder: (String) -> Void
    var project: FilesProject?
    /// Opens a file or reveals a folder in Files; nil leaves those out of the menus.
    var open: ((GitOpen) -> Void)?
    @Environment(\.movedOn) private var movedOn

    var body: some View {
        ForEach(GitChangeTree.rows(entries, under: prefix)) { row in
            switch row {
            case .folder(let name, let key, let inside):
                let folder = inside.first.flatMap {
                    GitChangeTree.folder(key: key, in: $0.checkout, named: repositories.named)
                }
                HStack(spacing: 0) {
                    GitCheckbox(check: GitCheck.of(inside)) { toggle(inside) }
                        .padding(.leading, PageMetrics.margin - 6)
                    Button {
                        openFolder(key)
                    } label: {
                        PageRow(title: name) {
                            LucideIcon(name: "folder", size: 16).foregroundStyle(MobileStyle.muted)
                        } trailing: {
                            HStack(spacing: 7) {
                                Text(inside.count, format: .number).foregroundStyle(MobileStyle.muted)
                                Circle().fill(MobileStyle.text).frame(width: 6, height: 6)
                                PageChevron()
                            }
                            .font(.footnote)
                        }
                        .padding(.leading, -PageMetrics.margin + 4)
                    }
                    .buttonStyle(.plain)
                }
                .disabled(repositories.busy)
                .contextMenu {
                    let staged = GitCheck.of(inside) == .on
                    Button(
                        staged
                            ? String(localized: "Unstage everything here") : String(localized: "Stage everything here"),
                        lucideIcon: staged ? "minus" : "plus"
                    ) { toggle(inside) }
                    if let open, let folder {
                        Button(String(localized: "Reveal in Files"), lucideIcon: "folder-search") {
                            open(.reveal(folder.absolute))
                        }
                    }
                    if let folder {
                        Divider()
                        GitCopyItems(absolute: folder.absolute, relative: folder.relative, project: project)
                    }
                }
            case .file(let entry):
                HStack(spacing: 0) {
                    GitCheckbox(check: entry.check) { toggle([entry]) }
                        .padding(.leading, PageMetrics.margin - 6)
                    Button {
                        onDiff(entry.target)
                    } label: {
                        PageRow(title: entry.name) {
                            FileIcon(path: entry.path, size: 16)
                        } trailing: {
                            GitLineDelta(added: entry.added, deleted: entry.deleted, letter: entry.letter)
                        }
                        .padding(.leading, -PageMetrics.margin + 4)
                    }
                    .buttonStyle(.plain)
                }
                .markedBeside(entry.target)
                .disabled(repositories.busy)
                .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                    Button(entry.check == .on ? String(localized: "Unstage") : String(localized: "Stage")) {
                        toggle([entry])
                    }
                    .tint(MobileStyle.swipeAction)
                    Button(String(localized: "Discard"), role: .destructive) { onDiscard(entry) }
                        .tint(MobileStyle.swipeDestructive)
                }
                .contextMenu {
                    Button(String(localized: "Open changes"), lucideIcon: "file-diff") { onDiff(entry.target) }
                    if let open {
                        Button(String(localized: "Open file"), lucideIcon: "file") { open(.file(entry.absolute)) }
                    }
                    Button(
                        entry.check == .on ? String(localized: "Unstage") : String(localized: "Stage"),
                        lucideIcon: entry.check == .on ? "minus" : "plus"
                    ) { toggle([entry]) }
                    Divider()
                    if let project {
                        Button(String(localized: "Open as view"), lucideIcon: "app-window") {
                            movedOn()
                            Task { await project.openAsView(entry.absolute) }
                        }
                    }
                    if let open {
                        Button(String(localized: "Reveal in Files"), lucideIcon: "folder-search") {
                            open(.reveal((entry.absolute as NSString).deletingLastPathComponent))
                        }
                    }
                    Divider()
                    GitCopyItems(absolute: entry.absolute, relative: entry.path, project: project)
                    Divider()
                    Button(String(localized: "Discard changes…"), lucideIcon: "undo-2", role: .destructive) {
                        onDiscard(entry)
                    }
                }
            }
        }
    }

    private func toggle(_ entries: [GitChangeEntry]) {
        Task { await repositories.toggleStaged(client: client, entries: entries) }
    }
}

/// The commit box floating at the bottom of Git as the composer floats under a chat: the summary, the machine's agent
/// writing it, and Commit with Commit and push beside it. More opens the commit with its description.
struct GitCommitDock: View {
    let client: any MachineRequesting
    @Bindable var model: GitCommitModel
    @Binding var note: String?
    let more: () -> Void
    @FocusState private var focused: Bool

    private var repositories: GitRepositories { model.repositories }
    private var repos: String? {
        let targets = model.plan.targets
        guard targets.count > 1 else { return nil }
        return targets.map(\.label).formatted(.list(type: .and))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let repos {
                Text("Commit in \(repos)").font(.footnote).foregroundStyle(MobileStyle.muted)
            }
            TextField(
                String(localized: "Summary, then a blank line and the details"), text: $model.subject, axis: .vertical
            )
            .lineLimit(1...4)
            .focused($focused)
            ViewThatFits(in: .horizontal) {
                HStack(spacing: MobileSpacing.small) {
                    writeButton
                    amendToggle
                    Button(String(localized: "Details"), action: more)
                        .buttonStyle(MobileCapsuleButtonStyle(size: .small))
                    Spacer(minLength: 0)
                    commitMenu
                }
                HStack(spacing: MobileSpacing.small) {
                    writeButton
                    choices
                    Spacer(minLength: 0)
                    commitMenu
                }
            }
        }
        .padding(.leading, MobileSpacing.large)
        .padding([.trailing, .vertical], MobileSpacing.medium)
        .glassEffect(.regular, in: .rect(cornerRadius: 24))
        .padding(.horizontal, 14)
        .padding(.bottom, MobileSpacing.small)
        .task { await model.loadProvider(client: client) }
    }

    @ViewBuilder private var writeButton: some View {
        if model.provider != nil {
            Button {
                Task { await model.write(client: client) }
            } label: {
                Group {
                    if model.writing {
                        Spinner(size: 14, label: String(localized: "Writing"))
                    } else {
                        LucideIcon(name: "sparkles", size: 16)
                    }
                }
                .frame(width: 36, height: 36)
                .background(MobileStyle.fill, in: .circle)
            }
            .buttonStyle(.plain)
            .disabled(!model.canWrite)
            .accessibilityLabel(Text("Write the message with \(model.providerName)"))
        }
    }

    @ViewBuilder private var amendToggle: some View {
        if model.amendTarget != nil {
            Button {
                Task { await model.setAmending(!model.amending, client: client) }
            } label: {
                HStack(spacing: 8) {
                    GitCheckboxMark(on: model.amending)
                    Text("Amend").font(.subheadline).fixedSize()
                }
                .frame(minHeight: 44).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(model.amending ? .isSelected : [])
            .accessibilityHint(Text("Change the last commit instead of making a new one"))
        }
    }

    /// Amend and Details behind one button, for a sidebar too narrow for both beside Commit. An amend that is on
    /// says so in place of the dots, since Commit then does something else.
    private var choices: some View {
        Menu {
            if model.amendTarget != nil {
                Toggle(
                    String(localized: "Amend"),
                    isOn: Binding(
                        get: { model.amending },
                        set: { amending in Task { await model.setAmending(amending, client: client) } }))
            }
            Button(String(localized: "Details"), action: more)
        } label: {
            if model.amendsNow { Text("Amend") } else { Image(lucide: "ellipsis", size: 16) }
        }
        .buttonStyle(MobileCapsuleButtonStyle(size: .small))
        .accessibilityLabel(model.amendsNow ? Text("Amend") : Text("More"))
    }

    private var commitMenu: some View {
        Menu {
            Button(String(localized: "Commit and push"), lucideIcon: "arrow-up") { commit(push: true) }
                .disabled(!model.canPush)
        } label: {
            Text("Commit").fixedSize()
        } primaryAction: {
            commit(push: false)
        }
        .buttonStyle(MobileCapsuleButtonStyle(prominent: true))
        .disabled(!model.ready || repositories.busy)
        .accessibilityIdentifier("git.commit")
    }

    private func commit(push: Bool) {
        focused = false
        Task {
            if let line = await model.commit(client: client, push: push) { note = line }
        }
    }
}

/// What a page of changes has opened on top of itself.
struct GitPlaces {
    var diff: GitDiffTarget?
    var opened: GitOpen?
    var committing = false
}

/// Pushes what a page of changes opens. Every page carries its own: pushed by a page further down the stack, a diff
/// would replace the folders above that page and going back would skip them.
struct GitPlaceDestinations: ViewModifier {
    let client: any MachineRequesting
    let repositories: GitRepositories
    let project: FilesProject?
    let commit: GitCommitModel?
    @Binding var places: GitPlaces
    @Binding var note: String?

    /// Every changed file of the project, which the diff steps through with its arrows.
    private var allTargets: [GitDiffTarget] {
        [false, true].flatMap { untracked in
            GitChangeTree.entries(repositories.checkouts, named: repositories.named, untracked: untracked)
        }.map(\.target)
    }

    func body(content: Content) -> some View {
        content
            .contentDestination(item: $places.opened, beside: \.isFile) { place in
                Group {
                    switch place {
                    case .file(let path):
                        FileContentPage(client: client, path: path, project: project)
                    case .reveal(let path):
                        MachineFilesPage(client: client, path: path, project: project, marks: repositories)
                            .environment(\.filesTrail, FilesTrail())
                    }
                }
            }
            .contentDestination(item: $places.diff) { target in
                GitDiffPage(
                    client: client, target: target, siblings: target.commit == nil ? allTargets : [],
                    repositories: repositories, project: project)
            }
            .navigationDestination(isPresented: $places.committing) {
                if let commit {
                    GitCommitPage(client: client, model: commit) { note = $0 }
                }
            }
    }
}

/// One folder of the changes: the path back up, a box for the whole folder, and what is in it.
struct GitChangeFolderPage: View {
    let client: any MachineRequesting
    let repositories: GitRepositories
    let untracked: Bool
    let prefix: String
    let onDiscard: (GitChangeEntry) -> Void
    let jump: (String?) -> Void
    var project: FilesProject?
    /// The commit box of the page below, which floats here too.
    var commit: GitCommitModel?
    @State private var deeper: String?
    @State private var places = GitPlaces()
    @State private var note: String?

    /// The group of changes the folder stands in, under its name.
    private var group: String {
        untracked ? String(localized: "Unversioned files") : String(localized: "Changes")
    }

    private var entries: [GitChangeEntry] {
        GitChangeTree.entries(repositories.checkouts, named: repositories.named, untracked: untracked)
            .filter { $0.key.hasPrefix(prefix + "/") }
    }

    var body: some View {
        let entries = entries
        let steps = prefix.split(separator: "/").map(String.init)
        let stagedCount = entries.filter { $0.check == .on }.count
        PageList {
            PageCrumbs(steps: [String(localized: "Changes")] + steps) { index in
                jump(index == 0 ? nil : steps.prefix(index).joined(separator: "/"))
            }
            let all = GitCheck.of(entries) == .on
            HStack(spacing: 0) {
                GitCheckbox(check: GitCheck.of(entries)) { toggleAll(entries) }
                    .padding(.leading, PageMetrics.margin - 6)
                PageRow(title: String(localized: "\(stagedCount) of \(entries.count) staged")) {
                    EmptyView()
                } trailing: {
                    Button(all ? String(localized: "Unstage all") : String(localized: "Stage all")) {
                        toggleAll(entries)
                    }
                    .buttonStyle(MobileCapsuleButtonStyle(size: .small))
                    .disabled(repositories.busy || entries.isEmpty)
                }
                .padding(.leading, -PageMetrics.margin + 4)
            }
            if let note {
                PageNote(text: note)
            }
            GitChangeRows(
                client: client, repositories: repositories, entries: entries, prefix: prefix,
                onDiff: { places.diff = $0 }, onDiscard: onDiscard, openFolder: { deeper = $0 }, project: project,
                open: { places.opened = $0 })
            if entries.isEmpty {
                PageNote(text: String(localized: "Nothing changed here anymore."))
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if let commit {
                GitCommitDock(client: client, model: commit, note: $note) { places.committing = true }
            }
        }
        .navigationTitle(steps.last ?? String(localized: "Changes"))
        .navigationSubtitle(Text(verbatim: "Git · \(group)"))
        .navigationBarTitleDisplayMode(.inline)
        .navigationDestination(item: $deeper) { key in
            GitChangeFolderPage(
                client: client, repositories: repositories, untracked: untracked, prefix: key,
                onDiscard: onDiscard,
                jump: { target in
                    if target == prefix { deeper = nil } else { jump(target) }
                }, project: project, commit: commit
            )
            .toolbar { NeedsYouToolbarItem() }
        }
        .modifier(
            GitPlaceDestinations(
                client: client, repositories: repositories, project: project, commit: commit, places: $places,
                note: $note))
    }

    private func toggleAll(_ entries: [GitChangeEntry]) {
        Task { await repositories.toggleStaged(client: client, entries: entries) }
    }
}
