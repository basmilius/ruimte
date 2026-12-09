import RuimtePulsar
import RuimteTransport
import SwiftUI

/// A row of the files of a commit: a folder, with every file below it, or a file.
enum GitCommitRow: Identifiable {
    case folder(name: String, key: String, files: [GitDiffFile])
    case file(GitDiffFile)

    var id: String {
        switch self {
        case .folder(_, let key, _): "folder:\(key)"
        case .file(let file): "file:\(file.path)"
        }
    }

    /// The rows directly inside the folder `prefix` ("" for the top), folded as the changes fold theirs: folders
    /// first, a folder holding one folder and nothing else merged into one row, then the files.
    static func rows(_ files: [GitDiffFile], under prefix: String) -> [GitCommitRow] {
        let start = prefix.isEmpty ? "" : prefix + "/"
        var folders: [String: [GitDiffFile]] = [:]
        var loose: [GitDiffFile] = []
        for file in files where file.path.hasPrefix(start) {
            let rest = file.path.dropFirst(start.count)
            if let slash = rest.firstIndex(of: "/") {
                folders[String(rest[..<slash]), default: []].append(file)
            } else {
                loose.append(file)
            }
        }
        let folderRows = folders.keys.sorted { $0.localizedStandardCompare($1) == .orderedAscending }.map { name in
            collapse(name: name, key: start + name, files: folders[name] ?? [])
        }
        let fileRows = loose.sorted {
            ($0.path as NSString).lastPathComponent.localizedStandardCompare(($1.path as NSString).lastPathComponent)
                == .orderedAscending
        }.map(GitCommitRow.file)
        return folderRows + fileRows
    }

    private static func collapse(name: String, key: String, files: [GitDiffFile]) -> GitCommitRow {
        let inner = rows(files, under: key)
        if inner.count == 1, case .folder(let child, let childKey, let childFiles) = inner[0] {
            return .folder(name: "\(name) \u{2215} \(child)", key: childKey, files: childFiles)
        }
        return .folder(name: name, key: key, files: files)
    }

    static func letter(_ file: GitDiffFile) -> String {
        switch file.kind {
        case .add: "A"
        case .delete: "D"
        default: "M"
        }
    }
}

/// One commit of the history: its subject, who made it and when, its hash, and the folders and files it changed,
/// each opening its diff. Compare measures the working tree against it.
struct GitCommitDetailPage: View {
    let client: any MachineRequesting
    let target: GitDiffTarget
    var project: FilesProject?
    @State private var state = RemotePageState()
    @State private var result: GitDiffResult?
    @State private var open: GitDiffTarget?
    @State private var folder: String?
    @State private var comparing = false
    @State private var copied = false

    private var hash: String { result?.commit?.hash ?? target.commit ?? "" }
    private var shortHash: String { result?.commit?.shortHash ?? String(hash.prefix(7)) }

    var body: some View {
        let files = result?.files ?? []
        PageList {
            RemotePageStatus(state: state) { Task { await load() } }
            if let commit = result?.commit {
                VStack(alignment: .leading, spacing: 6) {
                    Text(verbatim: commit.subject).font(.title3.weight(.semibold))
                        .fixedSize(horizontal: false, vertical: true)
                    HStack(spacing: 0) {
                        Text(verbatim: "\(commit.author) · ")
                        Text(
                            Date(timeIntervalSince1970: Double(commit.at)),
                            format: .relative(presentation: .numeric, unitsStyle: .abbreviated))
                        Text(verbatim: " · ")
                        Text(verbatim: commit.shortHash).monospaced()
                    }
                    .font(.footnote).foregroundStyle(MobileStyle.muted)
                }
                .padding(.horizontal, PageMetrics.margin)
                .padding(.vertical, MobileSpacing.small)
                .pageListLoose()
            }
            if result != nil {
                PageGroup(String(localized: "Files"), value: files.count.formatted()) {
                    GitCommitRows(
                        files: files, prefix: "", openFolder: { folder = $0 }, openFile: { open = fileTarget($0) })
                }
                if result?.truncated == true {
                    PageNote(text: String(localized: "Some files of this commit were left out."))
                }
            }
        }
        .navigationTitle(result?.commit?.subject ?? target.title)
        .navigationSubtitle(Text("Commit \(shortHash)"))
        .navigationBarTitleDisplayMode(.inline)
        .pageBottomBar {
            Button {
                UIPasteboard.general.string = hash
                copied = true
            } label: {
                Label(copied ? String(localized: "Copied") : String(localized: "Copy hash"), lucideIcon: "copy")
            }
            Spacer(minLength: 0)
            Button {
                comparing = true
            } label: {
                Label(String(localized: "Compare"), lucideIcon: "git-compare")
            }
            .disabled(hash.isEmpty)
        }
        .navigationDestination(item: $open) { file in
            GitDiffPage(client: client, target: file, siblings: files.map(fileTarget), project: project)
                .toolbar { NeedsYouToolbarItem() }
        }
        .navigationDestination(item: $folder) { key in
            GitCommitFolderPage(
                files: files, prefix: key, shortHash: shortHash,
                openFile: { open = fileTarget($0) }
            )
            .toolbar { NeedsYouToolbarItem() }
        }
        .navigationDestination(isPresented: $comparing) {
            GitDiffPage(
                client: client,
                target: GitDiffTarget(cwd: target.cwd, path: nil, staged: false, commit: nil, base: hash),
                project: project
            )
            .toolbar { NeedsYouToolbarItem() }
        }
        .task(id: target.id) { await load() }
    }

    private func fileTarget(_ file: GitDiffFile) -> GitDiffTarget {
        GitDiffTarget(cwd: target.cwd, path: file.path, staged: false, commit: hash.isEmpty ? target.commit : hash)
    }

    private func load() async {
        await state.read(loaded: result != nil) { stillTheLatest in
            var fields: [String: JSONValue] = ["cwd": .string(target.cwd), "scope": .string("commit")]
            if let commit = target.commit { fields["commit"] = .string(commit) }
            let answer = try await client.request(.gitDiff, payload: .object(fields)).decoded(as: GitDiffResult.self)
            try stillTheLatest()
            result = answer
        }
    }
}

/// A folder of a commit's files, on a page of its own as a folder of the changes is.
private struct GitCommitFolderPage: View {
    let files: [GitDiffFile]
    let prefix: String
    let shortHash: String
    let openFile: (GitDiffFile) -> Void
    @State private var deeper: String?

    var body: some View {
        PageList {
            GitCommitRows(files: files, prefix: prefix, openFolder: { deeper = $0 }, openFile: openFile)
        }
        .navigationTitle((prefix as NSString).lastPathComponent)
        .navigationSubtitle(Text("Commit \(shortHash)"))
        .navigationBarTitleDisplayMode(.inline)
        .navigationDestination(item: $deeper) { key in
            GitCommitFolderPage(files: files, prefix: key, shortHash: shortHash, openFile: openFile)
                .toolbar { NeedsYouToolbarItem() }
        }
    }
}

private struct GitCommitRows: View {
    let files: [GitDiffFile]
    let prefix: String
    let openFolder: (String) -> Void
    let openFile: (GitDiffFile) -> Void

    var body: some View {
        ForEach(GitCommitRow.rows(files, under: prefix)) { row in
            switch row {
            case .folder(let name, let key, let inside):
                Button {
                    openFolder(key)
                } label: {
                    PageRow(title: name) {
                        LucideIcon(name: "folder", size: 16).foregroundStyle(MobileStyle.muted)
                    } trailing: {
                        HStack(spacing: 7) {
                            Text(inside.count, format: .number).foregroundStyle(MobileStyle.faint)
                            PageChevron()
                        }
                        .font(.footnote)
                    }
                }
                .buttonStyle(.plain)
            case .file(let file):
                Button {
                    openFile(file)
                } label: {
                    PageRow(title: (file.path as NSString).lastPathComponent) {
                        FileIcon(path: file.path, size: 16)
                    } trailing: {
                        GitLineDelta(
                            added: Int(file.added), deleted: Int(file.deleted), letter: GitCommitRow.letter(file))
                    }
                }
                .buttonStyle(.plain)
                .contextMenu {
                    Button(String(localized: "Copy path"), lucideIcon: "copy") {
                        UIPasteboard.general.string = file.path
                    }
                }
            }
        }
    }
}

/// The lines a file gained and lost and its git letter, at the end of a row of changes.
struct GitLineDelta: View {
    let added: Int
    let deleted: Int
    let letter: String

    var body: some View {
        HStack(spacing: 7) {
            if added > 0 {
                Text(verbatim: "+\(added)").foregroundStyle(MobileStyle.statusIdle)
            }
            if deleted > 0 {
                Text(verbatim: "\u{2212}\(deleted)").foregroundStyle(MobileStyle.statusError)
            }
            Text(verbatim: letter).font(.footnote.monospaced().weight(.semibold))
                .foregroundStyle(gitStatusColor(letter == "U" ? "?" : letter))
        }
        .font(.footnote.monospacedDigit())
    }
}
