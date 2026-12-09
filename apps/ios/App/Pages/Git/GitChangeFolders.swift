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
}

/// A row of a folder of changes: a folder, with every file below it, or a file.
enum GitChangeRow: Identifiable {
    case folder(name: String, key: String, entries: [GitChangeEntry])
    case file(GitChangeEntry)

    var id: String {
        switch self {
        case .folder(_, let key, _): "folder:\(key)"
        case .file(let entry): "file:\(entry.id)"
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
    static func rows(_ entries: [GitChangeEntry], under prefix: String) -> [GitChangeRow] {
        let start = prefix.isEmpty ? "" : prefix + "/"
        var folders: [String: [GitChangeEntry]] = [:]
        var files: [GitChangeEntry] = []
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

    private static func collapse(name: String, key: String, entries: [GitChangeEntry]) -> GitChangeRow {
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

    var body: some View {
        ForEach(GitChangeTree.rows(entries, under: prefix)) { row in
            switch row {
            case .folder(let name, let key, let inside):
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
                                Text(inside.count, format: .number).foregroundStyle(MobileStyle.faint)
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
            case .file(let entry):
                HStack(spacing: 0) {
                    GitCheckbox(check: entry.check) { toggle([entry]) }
                        .padding(.leading, PageMetrics.margin - 6)
                    Button {
                        onDiff(
                            GitDiffTarget(
                                cwd: entry.checkout.path, path: entry.path, staged: entry.check == .on, commit: nil))
                    } label: {
                        PageRow(title: entry.name) {
                            FileIcon(path: entry.path, size: 16)
                        } trailing: {
                            HStack(spacing: 7) {
                                if entry.added > 0 {
                                    Text(verbatim: "+\(entry.added)").foregroundStyle(MobileStyle.statusIdle)
                                }
                                if entry.deleted > 0 {
                                    Text(verbatim: "\u{2212}\(entry.deleted)").foregroundStyle(MobileStyle.statusError)
                                }
                                Text(verbatim: entry.letter).font(.footnote.monospaced().weight(.semibold))
                                    .foregroundStyle(gitStatusColor(entry.letter == "U" ? "?" : entry.letter))
                            }
                            .font(.footnote.monospacedDigit())
                        }
                        .padding(.leading, -PageMetrics.margin + 4)
                    }
                    .buttonStyle(.plain)
                }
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
                    Button(String(localized: "Open changes"), lucideIcon: "file-diff") {
                        onDiff(
                            GitDiffTarget(
                                cwd: entry.checkout.path, path: entry.path, staged: entry.check == .on, commit: nil))
                    }
                    Button(
                        entry.check == .on ? String(localized: "Unstage") : String(localized: "Stage"),
                        lucideIcon: entry.check == .on ? "minus" : "plus"
                    ) { toggle([entry]) }
                    Button(String(localized: "Copy path"), lucideIcon: "copy") {
                        UIPasteboard.general.string = entry.path
                    }
                    Divider()
                    Button(String(localized: "Discard changes…"), lucideIcon: "undo-2", role: .destructive) {
                        onDiscard(entry)
                    }
                }
            }
        }
    }

    /// A box that is not wholly checked stages everything it holds; a checked one takes it all out.
    private func toggle(_ entries: [GitChangeEntry]) {
        let stage = GitCheck.of(entries) != .on
        let byCheckout = Dictionary(grouping: entries, by: \.checkout.path)
        Task {
            for (cwd, files) in byCheckout {
                await repositories.stage(client: client, cwd: cwd, paths: files.map(\.path), staged: stage)
            }
        }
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
            HStack(spacing: MobileSpacing.small) {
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
                    .accessibilityLabel(Text("Write the message with \(model.providerName)"))
                }
                if model.amendTarget != nil {
                    Button {
                        Task { await model.setAmending(!model.amending, client: client) }
                    } label: {
                        HStack(spacing: 8) {
                            GitCheckboxMark(on: model.amending)
                            Text("Amend").font(.subheadline)
                        }
                        .frame(minHeight: 44).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(model.amending ? .isSelected : [])
                    .accessibilityHint(Text("Change the last commit instead of making a new one"))
                }
                Button(String(localized: "Details"), action: more)
                    .buttonStyle(MobileCapsuleButtonStyle(size: .small))
                Spacer(minLength: 0)
                Menu {
                    Button(String(localized: "Commit and push"), lucideIcon: "arrow-up") { commit(push: true) }
                        .disabled(model.amending)
                } label: {
                    Text("Commit")
                } primaryAction: {
                    commit(push: false)
                }
                .buttonStyle(MobileCapsuleButtonStyle(prominent: true))
                .disabled(!model.ready || repositories.busy)
                .accessibilityIdentifier("git.commit")
            }
        }
        .padding(.leading, MobileSpacing.large)
        .padding([.trailing, .vertical], MobileSpacing.medium)
        .glassEffect(.regular, in: .rect(cornerRadius: 24))
        .padding(.horizontal, 14)
        .padding(.bottom, MobileSpacing.small)
        .task { await model.loadProvider(client: client) }
    }

    private func commit(push: Bool) {
        focused = false
        Task {
            if let line = await model.commit(client: client, push: push) { note = line }
        }
    }
}

/// One folder of the changes: the path back up, a box for the whole folder, and what is in it.
struct GitChangeFolderPage: View {
    let client: any MachineRequesting
    let repositories: GitRepositories
    let untracked: Bool
    let prefix: String
    let onDiff: (GitDiffTarget) -> Void
    let onDiscard: (GitChangeEntry) -> Void
    let jump: (String?) -> Void
    @State private var deeper: String?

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
            HStack(spacing: 0) {
                GitCheckbox(check: GitCheck.of(entries)) {
                    let stage = GitCheck.of(entries) != .on
                    Task {
                        for (cwd, files) in Dictionary(grouping: entries, by: \.checkout.path) {
                            await repositories.stage(client: client, cwd: cwd, paths: files.map(\.path), staged: stage)
                        }
                    }
                }
                .padding(.leading, PageMetrics.margin - 6)
                PageRow(title: String(localized: "\(stagedCount) of \(entries.count) staged")) {
                    EmptyView()
                }
                .padding(.leading, -PageMetrics.margin + 4)
            }
            GitChangeRows(
                client: client, repositories: repositories, entries: entries, prefix: prefix, onDiff: onDiff,
                onDiscard: onDiscard, openFolder: { deeper = $0 })
            if entries.isEmpty {
                PageNote(text: String(localized: "Nothing changed here anymore."))
            }
        }
        .navigationTitle(steps.last ?? String(localized: "Changes"))
        .navigationSubtitle(Text(verbatim: "Git · \(group)"))
        .navigationBarTitleDisplayMode(.inline)
        .navigationDestination(item: $deeper) { key in
            GitChangeFolderPage(
                client: client, repositories: repositories, untracked: untracked, prefix: key, onDiff: onDiff,
                onDiscard: onDiscard,
                jump: { target in
                    if target == prefix { deeper = nil } else { jump(target) }
                }
            )
            .toolbar { NeedsYouToolbarItem() }
        }
    }
}
