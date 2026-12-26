import RuimtePulsar
import RuimteTransport
import SwiftUI

/// The files of a project: its folder with what git says about each row, Find in files, and what a project gives
/// a file. The git status is read once here for every folder below it.
struct ProjectFilesPage: View {
    let workspace: MobileWorkspace
    var openView: ((String) -> Void)?
    var openFile: ((String, Int?) -> Void)?
    var shownFile: String?
    @State private var repositories = GitRepositories()
    @State private var detent = PresentationDetent.large
    @State private var trail = FilesTrail()

    var body: some View {
        MachineFilesPage(
            client: workspace.client, path: workspace.folder,
            project: FilesProject(workspace: workspace, openView: openView, openFile: openFile, shownFile: shownFile),
            marks: repositories
        )
        .environment(\.filesTrail, trail)
        .task(id: workspace.folder) { await repositories.run(client: workspace.client, folder: workspace.folder) }
        .presentationDetents([.medium, .large], selection: $detent)
    }
}

/// A text file a line at a time, numbered, each changed line marked in the gutter as the desktop's editor marks
/// it, and one line lit when the page opened at it.
struct FileLinesView: View {
    let text: String
    var language: String?
    var changes: FileChangeMarksModel?
    var highlight: Int?
    @Environment(\.colorScheme) private var colorScheme
    @State private var colored: [AttributedString]?

    /// Past this the file stays plain, since coloring it line by line costs more than it gives on a phone.
    private static let colorLimit = 200_000

    var body: some View {
        let lines = Self.lines(text)
        LazyVStack(alignment: .leading, spacing: 3) {
            ForEach(Array(lines.enumerated()), id: \.offset) { index, line in
                let number = index + 1
                let change = changes?.change(at: number)
                HStack(alignment: .top, spacing: 8) {
                    FileChangeBar(change: change)
                    Text("\(number)").foregroundStyle(MobileStyle.muted).frame(width: 40, alignment: .trailing)
                    Text(
                        colored.flatMap { index < $0.count ? $0[index] : nil }
                            ?? AttributedString(line.isEmpty ? " " : line)
                    )
                    .textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
                }
                .font(.system(.caption, design: .monospaced)).monospacedDigit()
                .background(number == highlight ? MobileStyle.active : .clear)
                .accessibilityElement(children: .combine)
                .accessibilityValue(change.map(Self.spoken) ?? "")
                .id(number)
            }
        }
        .task(id: "\(colorScheme == .dark):\(language ?? ""):\(text.hashValue)") {
            guard text.utf8.count <= Self.colorLimit else {
                colored = nil
                return
            }
            let highlighted = await CodeHighlighter.shared.highlight(
                text, language: FileKinds.highlightLanguage(language), dark: colorScheme == .dark)
            guard !Task.isCancelled, let highlighted else { return }
            colored = Self.split(highlighted)
        }
    }

    static func spoken(_ change: FileLineChange) -> String {
        switch change {
        case .added: String(localized: "Added", comment: "A line of a file that git sees as new")
        case .modified: String(localized: "Changed", comment: "A line of a file that git sees as changed")
        case .deleted: String(localized: "Lines removed above")
        }
    }

    static func lines(_ text: String) -> [String] {
        text.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
    }

    /// Breaks where `lines` does. A Windows line ending is one `Character`, which equals neither of its halves.
    static func split(_ text: AttributedString) -> [AttributedString] {
        var lines: [AttributedString] = []
        var start = text.startIndex
        var index = text.startIndex
        while index < text.endIndex {
            let character = text.characters[index]
            if character == "\n" || character == "\r\n" {
                lines.append(AttributedString(text[start..<index]))
                start = text.characters.index(after: index)
            }
            index = text.characters.index(after: index)
        }
        lines.append(AttributedString(text[start..<text.endIndex]))
        return lines
    }
}

struct FileChangeBar: View {
    let change: FileLineChange?

    var body: some View {
        Group {
            switch change {
            case .added: Rectangle().fill(MobileStyle.positive)
            case .modified: Rectangle().fill(MobileStyle.statusRunning)
            case .deleted:
                VStack(spacing: 0) {
                    Rectangle().fill(MobileStyle.statusError).frame(height: 4)
                    Spacer(minLength: 0)
                }
            case nil: Color.clear
            }
        }
        .frame(width: 3)
        .accessibilityHidden(true)
    }
}

struct FileMentionMenu<Label: View>: View {
    let project: FilesProject
    let path: String
    let onMentioned: (String) -> Void
    @ViewBuilder let label: () -> Label

    var body: some View {
        let chats = project.chats
        Menu {
            if chats.isEmpty {
                Text("This project has no chats yet")
            }
            ForEach(chats) { chat in
                Button(
                    chat.current ? String(localized: "\(chat.title) (last opened)") : chat.title,
                    lucideIcon: "message-square"
                ) {
                    Task {
                        if let line = await project.mention(path, in: chat) { onMentioned(line) }
                    }
                }
            }
        } label: {
            label()
        }
        .disabled(FilesMention.relative(folder: project.folder, path: path) == nil)
    }
}

/// The git letter of a file, in the color of its state and spoken as a word.
struct GitMarkText: View {
    let mark: String

    var body: some View {
        Text(verbatim: mark).font(.footnote.monospaced().weight(.semibold))
            .foregroundStyle(mark == "!" ? MobileStyle.statusNeedsYou : gitStatusColor(mark))
            .accessibilityLabel(GitFileMarks.spoken(mark))
    }
}

/// A file the filter found: its name with what was typed lit, the folder it is in under it, and its git letter.
struct FileMatchRow: View {
    let path: String
    let query: String
    var mark: String?
    @ScaledMetric(relativeTo: .callout) private var height = PageMetrics.row

    var body: some View {
        HStack(spacing: MobileSpacing.medium) {
            FileIcon(path: path, size: 16).frame(width: PageMetrics.glyph)
            VStack(alignment: .leading, spacing: 2) {
                Text(Self.lit((path as NSString).lastPathComponent, query: query)).font(.callout).lineLimit(1)
                Text(verbatim: (path as NSString).deletingLastPathComponent).font(.footnote)
                    .foregroundStyle(MobileStyle.muted).lineLimit(1).truncationMode(.head)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .alignmentGuide(.listRowSeparatorLeading) { $0[.leading] }
            if let mark { GitMarkText(mark: mark) }
        }
        .padding(.horizontal, PageMetrics.margin)
        .frame(minHeight: height)
        .contentShape(Rectangle())
    }

    /// The name with the first stretch that matches what was typed on an amber ground; a fuzzy match lights nothing.
    static func lit(_ name: String, query: String) -> AttributedString {
        var text = AttributedString(name)
        let needle = query.trimmingCharacters(in: .whitespaces)
        if !needle.isEmpty, let range = text.range(of: needle, options: .caseInsensitive) {
            text[range].backgroundColor = MobileStyle.statusNeedsYou.opacity(0.3)
        }
        return text
    }
}

/// What the machine's search by name found under a folder, relative to it, best match first.
struct FilesFound: Equatable {
    let paths: [String]
    let truncated: Bool
}

/// A name a person types for a file or folder: a new name for one, or a new one in a folder.
enum FilesNaming: Equatable {
    case rename(String)
    case newFile(in: String)
    case newFolder(in: String)

    var title: String {
        switch self {
        case .rename(let path): String(localized: "Rename \(MachinePath(inferring: path).name(path))")
        case .newFile: String(localized: "New file")
        case .newFolder: String(localized: "New folder")
        }
    }

    var initial: String {
        if case .rename(let path) = self { return MachinePath(inferring: path).name(path) }
        return ""
    }
}

/// The prompt behind Rename, New file and New folder, which goes to the machine once a person confirms a name.
struct FileNamingPrompt: ViewModifier {
    let client: any MachineRequesting
    @Binding var naming: FilesNaming?
    var projectID: String?
    let onDone: () -> Void
    @State private var name = ""
    @State private var problem: String?

    func body(content: Content) -> some View {
        content
            .alert(naming?.title ?? "", isPresented: $naming.isPresent(), presenting: naming) { pending in
                TextField(String(localized: "Name"), text: $name)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                Button(String(localized: "Cancel"), role: .cancel) {}
                Button(
                    {
                        if case .rename = pending { return String(localized: "Rename") }
                        return String(localized: "Create")
                    }()
                ) {
                    Task { await apply(pending) }
                }
            }
            .onChange(of: naming) { _, pending in name = pending?.initial ?? "" }
            .alert(String(localized: "Could not do that"), isPresented: $problem.isPresent()) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(problem ?? "")
            }
    }

    private func apply(_ pending: FilesNaming) async {
        let trimmed = name.trimmingCharacters(in: .whitespaces)
        guard !trimmed.isEmpty else { return }
        guard !trimmed.contains("/") else {
            problem = String(localized: "Enter a name without a slash")
            return
        }
        var payload: [String: JSONValue] = [:]
        if let projectID { payload["projectId"] = .string(projectID) }
        let type: WireRequest
        switch pending {
        case .rename(let path):
            type = .fsRename
            let style = MachinePath(inferring: path)
            payload["path"] = .string(path)
            payload["to"] = .string(style.child(trimmed, in: style.parent(path)))
        case .newFile(let folder):
            type = .fsCreate
            payload["path"] = .string(MachinePath(inferring: folder).child(trimmed, in: folder))
            payload["kind"] = .string("file")
        case .newFolder(let folder):
            type = .fsCreate
            payload["path"] = .string(MachinePath(inferring: folder).child(trimmed, in: folder))
            payload["kind"] = .string("directory")
        }
        do {
            _ = try await client.request(type, payload: .object(payload))
            onDone()
        } catch {
            problem = error.localizedDescription
        }
    }
}

struct FileDeleteConfirmation: ViewModifier {
    let client: any MachineRequesting
    @Binding var path: String?
    /// Lets the project's language servers update the files that import the deleted one.
    var projectID: String?
    let onDeleted: () -> Void
    @State private var problem: String?

    func body(content: Content) -> some View {
        content
            .alert(
                path.map { String(localized: "Delete \(MachinePath(inferring: $0).name($0))?") } ?? "",
                isPresented: $path.isPresent(),
                presenting: path
            ) { pending in
                Button("Move to Trash", role: .destructive) {
                    Task {
                        var payload: [String: JSONValue] = ["path": .string(pending)]
                        if let projectID { payload["projectId"] = .string(projectID) }
                        do {
                            _ = try await client.request(.fsDelete, payload: .object(payload))
                            onDeleted()
                        } catch {
                            problem = error.localizedDescription
                        }
                    }
                }
                Button("Cancel", role: .cancel) {}
            } message: { _ in
                Text("It goes to the Trash on the machine, where it can be put back.")
            }
            .alert(
                "Could not delete", isPresented: $problem.isPresent()
            ) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(problem ?? "")
            }
    }
}
