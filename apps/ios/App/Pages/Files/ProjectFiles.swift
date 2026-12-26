import Foundation
import Observation
import RuimtePulsar
import RuimteTransport

/// The project the files belong to, for what only a project gives a file: a mention in one of its chats, a view
/// of its own, and the way to open that view.
@MainActor struct FilesProject {
    let workspace: MobileWorkspace
    /// Opens a view of the project, closing whatever the files were shown in; nil where nothing can open one.
    var openView: ((String) -> Void)?
    /// Opens a file, at a line when one is given, outside the pages the files are browsed in; nil pushes it there.
    var openFile: ((String, Int?) -> Void)?
    /// The file `openFile` shows, whose row is marked.
    var shownFile: String?

    var folder: String { workspace.folder }
    var client: any MachineRequesting { workspace.client }
    var chats: [FilesChat] { FilesMention.chats(in: workspace.storedViews, current: workspace.selectedID) }

    /// Adds the file to the chat's draft. The line it returns says where it went.
    func mention(_ path: String, in chat: FilesChat) async -> String? {
        guard let relative = FilesMention.relative(folder: folder, path: path) else { return nil }
        await ChatDraftInbox.mention(relative, machineID: workspace.session.machine.id, chatID: chat.id)
        return String(
            localized: "Added @\(relative) to the message in \(chat.title).",
            comment: "%1$@ is a file path, %2$@ the chat title")
    }

    func openAsView(_ path: String) async {
        let stored = FilesMention.relative(folder: folder, path: path) ?? path
        if let existing = workspace.views.first(where: { $0.text("kind") == "file" && $0.text("path") == stored }) {
            openView?(existing.stableID)
            return
        }
        let id = "file-" + UUID().uuidString
        let view = JSONValue.object([
            "id": .string(id), "kind": .string("file"), "name": .string(MachinePath(inferring: path).name(path)),
            "path": .string(stored),
        ])
        let outcome = await workspace.edit { $0.setting("views", .array($0.list("views") + [view])) }
        if outcome.isKept { openView?(id) }
    }
}

/// A chat of the project a file can be mentioned in: a chat view, or a chat on a canvas.
struct FilesChat: Identifiable, Equatable {
    let id: String
    let title: String
    /// Whether this is the chat a person last opened in the project, which a mention goes to first.
    let current: Bool
}

enum FilesMention {
    /// What a mention names: the path under the project folder. Nil for the folder itself and anything outside it,
    /// where a mention would name nothing.
    static func relative(folder: String, path: String) -> String? {
        MachinePath(inferring: folder).relative(path, to: folder)
    }

    /// Every chat of the project, the current one first and the rest in the order the project lists them.
    static func chats(in views: [StoredView], current: String?) -> [FilesChat] {
        var chats: [FilesChat] = []
        for view in views {
            if case .chat(let chat) = view {
                chats.append(FilesChat(id: chat.id, title: chat.name, current: chat.id == current))
            }
            for node in view.nodes where node.kind == .chat {
                chats.append(FilesChat(id: node.id, title: node.title, current: false))
            }
        }
        return chats.filter(\.current) + chats.filter { !$0.current }
    }
}

/// What git says about the files of a folder, as the letter a row in the files list carries. A folder carries a
/// mark when something under it changed.
struct GitFileMarks: Equatable {
    private(set) var files: [String: String] = [:]
    private(set) var directories: Set<String> = []
    /// Folders git has never seen, whose every file is new.
    private(set) var newDirectories: [String] = []

    init(_ checkouts: [GitCheckout] = []) {
        for checkout in checkouts {
            let root = Self.slashed(checkout.status?.root ?? checkout.path)
            let rootLength = root.utf8.count
            for file in checkout.files {
                let relative = file.path
                let letter = Self.letter(state: file.state.rawValue, status: file.status)
                if relative.hasSuffix("/") {
                    newDirectories.append(root + "/" + relative.dropLast())
                } else {
                    let path = root + "/" + relative
                    files[path] = Self.stronger(files[path], letter)
                }
                let full = root + "/" + relative
                var parent = Self.parent(full[...])
                while parent.utf8.count > rootLength, parent.hasPrefix(root) {
                    directories.insert(String(parent))
                    parent = Self.parent(parent)
                }
            }
        }
    }

    /// A path as the marks are kept: a Windows machine lists its files with backslashes and git names them with slashes.
    private static func slashed(_ path: String) -> String {
        MachinePath(inferring: path).style == .windows ? path.replacingOccurrences(of: "\\", with: "/") : path
    }

    /// The folder a path is in, as `NSString.deletingLastPathComponent` reads it, without bridging every step.
    private static func parent(_ path: Substring) -> Substring {
        var trimmed = path
        while trimmed.utf8.count > 1, trimmed.hasSuffix("/") { trimmed = trimmed.dropLast() }
        guard let slash = trimmed.lastIndex(of: "/") else { return "" }
        return slash == trimmed.startIndex ? "/" : trimmed[..<slash]
    }

    func mark(path: String, directory: Bool) -> String? {
        let path = Self.slashed(path)
        if let letter = files[path] { return letter }
        if newDirectories.contains(where: { path == $0 || path.hasPrefix($0 + "/") }) { return "A" }
        return directory && directories.contains(path) ? "M" : nil
    }

    static func letter(state: String, status: String) -> String {
        if state == "conflicted" { return "!" }
        switch status.first {
        case "?", "A": return "A"
        case "D": return "D"
        case "R": return "R"
        default: return "M"
        }
    }

    static func spoken(_ mark: String) -> String {
        switch mark {
        case "!": String(localized: "Conflicted", comment: "Git state of a file")
        case "A": String(localized: "New", comment: "Git state of a file")
        case "D": String(localized: "Deleted", comment: "Git state of a file")
        case "R": String(localized: "Renamed", comment: "Git state of a file")
        default: String(localized: "Changed", comment: "Git state of a file")
        }
    }

    /// A file staged one way and changed another shows the mark that says more.
    private static func stronger(_ old: String?, _ new: String) -> String {
        let order = ["!", "A", "D", "R", "M"]
        guard let old else { return new }
        return (order.firstIndex(of: new) ?? 4) < (order.firstIndex(of: old) ?? 4) ? new : old
    }
}

enum FileLineChange: Equatable {
    case added, modified
    /// Lines were taken away just above this one.
    case deleted
}

enum FileLineChanges {
    /// The changed lines of a unified diff of one file, by their number in the new file.
    static func parse(_ diff: String) -> [Int: FileLineChange] {
        var marks: [Int: FileLineChange] = [:]
        var line = 0
        var removed = 0
        var inHunk = false
        let flush = { (at: Int) in
            if removed > 0 && at > 0 && marks[at] == nil { marks[at] = .deleted }
            removed = 0
        }
        // Swift reads a Windows line ending as one `Character`, which is not "\n".
        var lines = diff.split(omittingEmptySubsequences: false) { $0 == "\n" || $0 == "\r\n" }
        if lines.last?.isEmpty == true { lines.removeLast() }
        for raw in lines {
            if raw.hasPrefix("@@") {
                flush(line)
                line = newStart(raw) ?? line
                inHunk = true
                continue
            }
            guard inHunk else { continue }
            if raw.hasPrefix("+") {
                marks[line] = removed > 0 ? .modified : .added
                if removed > 0 { removed -= 1 }
                line += 1
            } else if raw.hasPrefix("-") {
                removed += 1
            } else if raw.hasPrefix("\\") {
                continue
            } else {
                // A context line, which some tools write without the space when the line itself is empty.
                flush(line)
                line += 1
            }
        }
        flush(max(1, line - 1))
        return marks
    }

    /// Where a hunk starts in the new file, from `@@ -a,b +c,d @@`.
    private static func newStart(_ header: Substring) -> Int? {
        guard let plus = header.firstIndex(of: "+") else { return nil }
        let digits = header[header.index(after: plus)...].prefix { $0.isNumber }
        guard let start = Int(digits) else { return nil }
        // A hunk that adds to an empty file starts at line 0 in the header and at line 1 in the file.
        return max(start, 1)
    }
}

@MainActor @Observable final class FileChangeMarksModel {
    private(set) var marks: [Int: FileLineChange] = [:]
    /// A file git has never seen, whose every line is new.
    private(set) var untracked = false
    private(set) var diff: GitDiffTarget?

    var isEmpty: Bool { marks.isEmpty && !untracked }

    func change(at line: Int) -> FileLineChange? { untracked ? .added : marks[line] }

    func load(client: any MachineRequesting, path: String) async {
        let parent = MachinePath(inferring: path).parent(path)
        guard
            let answer = try? await client.request(.gitStatus, payload: .object(["cwd": .string(parent)])),
            let status = try? answer.decoded(as: GitStatus.self), status.repo, let root = status.root,
            let relative = FilesMention.relative(folder: root, path: path)
        else {
            clear()
            return
        }
        let entries = status.files.filter { $0.path == relative }
        guard !entries.isEmpty else {
            clear()
            return
        }
        if entries.contains(where: { $0.state == .untracked }) {
            untracked = true
            marks = [:]
            diff = GitDiffTarget(cwd: root, path: relative, staged: false, commit: nil)
            return
        }
        untracked = false
        let target = GitDiffTarget(cwd: root, path: relative, staged: false, commit: nil, base: "HEAD")
        diff = target
        let payload: JSONValue = .object([
            "cwd": .string(root), "scope": .string("base"), "staged": .bool(false), "path": .string(relative),
            "base": .string("HEAD"),
        ])
        guard let answer = try? await client.request(.gitDiff, payload: payload).decoded(as: GitDiffResult.self)
        else { return }
        marks = FileLineChanges.parse(answer.diff)
    }

    private func clear() {
        marks = [:]
        untracked = false
        diff = nil
    }
}

/// A text file being edited on the phone. The write goes over the version it was read at, so a file that moved on
/// the machine in between refuses instead of losing what moved it.
@MainActor @Observable final class FileEditModel {
    private(set) var editing = false
    var text = ""
    private(set) var original = ""
    /// The version the edit started from, as `fs.read` answered it.
    private(set) var mtime: Double = 0
    private(set) var saving = false
    /// The machine refused because the file changed since it was read.
    var stale = false
    var problem: String?

    var changed: Bool { text != original }

    func begin(text: String, mtime: Double) {
        self.text = text
        original = text
        self.mtime = mtime
        problem = nil
        stale = false
        editing = true
    }

    func cancel() {
        editing = false
        stale = false
        problem = nil
    }

    /// True once the machine holds the edit. `overwrite` writes over a change made on the machine since the file was
    /// read, which a person chose after being told.
    func save(client: any MachineRequesting, path: String, overwrite: Bool = false) async -> Bool {
        guard editing, !saving else { return false }
        saving = true
        defer { saving = false }
        let sent = text
        do {
            if overwrite {
                // The machine takes a write over a moved file as a new write at its fresh mtime.
                let fresh = try await client.request(.fsRead, payload: .object(["path": .string(path)]))
                    .decoded(as: FsReadResult.self)
                mtime = fresh.mtime ?? mtime
            }
            let result = try await client.request(
                .fsWrite,
                payload: .object(["path": .string(path), "text": .string(sent), "expectedMtime": .number(mtime)])
            ).decoded(as: FsWriteResult.self)
            mtime = result.mtime
            // Only what went out is saved; text typed while the write was under way stays an open edit.
            original = sent
            editing = text != sent
            stale = false
            problem = nil
            return true
        } catch {
            switch error.machineCode {
            case .stale:
                stale = true
                problem = String(
                    localized: "This file changed on the machine since you opened it. Your edits are still here.")
            default:
                problem = error.localizedDescription
            }
            return false
        }
    }
}
