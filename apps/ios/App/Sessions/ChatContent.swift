import Foundation
import RuimteIntelligentUI
import RuimtePulsar
import RuimteTransport
import SwiftUI
import UniformTypeIdentifiers

struct ChatContentContext {
    let client: any MachineRequesting
    let chatID: String
    let cwd: String
    var workspace: MobileWorkspace? = nil
    var connected = false
    /// Whether the blocks may ask the machine something while it is connected.
    var blocksReady = true
    var scopeID: String? = nil
    /// What a person pointed at with `#` in the thread, oldest first.
    var referenced: [ChatThreadReference] = []
    /// The project's Output, which a chip may name.
    var output: ProjectOutput? = nil
    var home: ChatHome? = nil
    var commits: ChatCommitLinks? = nil

    /// The project folder, whose other repositories the machine searches for a commit too.
    @MainActor var folder: String? { workspace?.summary?.folder }
}

/// What the conversation behind Home takes from Home, since its chat stands in no project the app opens. Each is asked
/// when it is needed, so a page that stays up follows the Home of now.
@MainActor struct ChatHome {
    /// The project the chat stands in, by which the machine reads its links.
    let projectID: () -> String?
    /// Opens a node in whichever project it stands.
    let openNode: (_ projectID: String, _ viewID: String, _ nodeID: String) -> Void
    /// Has the machine know this device and load the chat. Until then it does not know whose Home a message is about.
    let prepare: () async throws -> Void
    let send: (ChatModel, ChatDelivery?) async -> Void
    /// Why the last of those did not work.
    let trouble: () -> String?
}

/// A `#` of a person in a thread, with the time of its message.
struct ChatThreadReference: Equatable {
    let id: String
    let at: Double
}

/// What the views, nodes and chats of a thread stand for now, for the rows that draw them as chips.
struct ChatReferenceLookup {
    var items: [ChatReferable] = []
    var referenced: [ChatThreadReference] = []
    /// False outside a project, where a reference cannot be told apart from one that left it.
    var known = false
    /// Whether the machine listed the project's Output. Until then an artifact is not known to be gone.
    var knowsOutput = false

    /// An artifact is offered at its latest version, so a chip of an earlier one is found by its artifact.
    func item(_ id: String) -> ChatReferable? {
        if let item = items.first(where: { $0.id == id }) { return item }
        guard let named = ChatReferables.artifact(id) else { return nil }
        return items.first { ChatReferables.artifact($0.id)?.artifactID == named.artifactID }
    }
}

/// The references a run of text draws as chips: picked ones a user message spells, or, in a reply, every `#Name` of
/// the project.
struct ChatInlineReferences {
    var picked: [ChatDraftReference] = []
    var named = false
    var lookup = ChatReferenceLookup()
}

struct ChatUiModels {
    let scopeID: String
    let chatID: String
    let cache: UiBlockModelCache
    let imageSave: ImageSaveCoordinator

    /// `sent` hears the machine's answer to a choice, which goes out as a message. Without `rereads` the chat is one
    /// this device cannot attach to, whose blocks keep the readings of the reply.
    @MainActor init(
        scopeID: String, chatID: String, client: any MachineRequesting, rereads: Bool = true,
        sent: @escaping @MainActor (JSONValue) -> Void = { _ in }
    ) {
        self.scopeID = scopeID
        self.chatID = chatID
        cache = UiBlockModelCache { itemID, block in
            UiBlockModel(
                chatID: chatID, itemID: itemID, block: block, rereads: rereads,
                refuses: { if case .server? = $0 as? MachineClientError { true } else { false } }
            ) { type, payload in
                let answer = try await client.request(type, payload: payload)
                if type == .chatUiChoice { sent(answer) }
                return answer
            }
        }
        imageSave = ImageSaveCoordinator(chatID: chatID) { type, payload in
            try await client.request(type, payload: payload)
        }
    }
}

struct ChatImageSaveRouting: ViewModifier {
    let coordinator: ImageSaveCoordinator
    func body(content: Content) -> some View {
        content.mobileSheet(
            isPresented: Binding(
                get: { coordinator.current != nil },
                set: { if !$0 { coordinator.close() } })
        ) {
            if let model = coordinator.current {
                GeneratedImageSaveDialog(model: model)
            }
        }
    }
}

extension EnvironmentValues {
    @Entry var chatContent: ChatContentContext?
    @Entry var chatUiModels: ChatUiModels?
    /// Set while the cell of a row that scrolled away keeps its view, which then never disappears.
    @Entry var chatRowIsAway = false
    /// The timeline a row stands in.
    @Entry var chatTimelineID: UUID?
    @Entry var chatMentions: [String] = []
    @Entry var chatSkills: [String] = []
    /// Set by a user message that carries files, whose labels `[Image #N]` and `[File #N]` become pills.
    @Entry var chatAttachmentLabels: ChatAttachmentLabels? = nil
    @Entry var markdownReferences = ""
    @Entry var chatReferenceLookup = ChatReferenceLookup()
    /// Set by a user message: the references it picked, under the names they have now.
    @Entry var chatPickedReferences: [ChatDraftReference]? = nil
    /// Set by a reply, whose `#Name` for a view, node or chat of the project becomes a chip.
    @Entry var chatNamesReferences = false
    /// How far a table may scroll past the text column: the inset to the screen edge, where nothing clips it sooner.
    @Entry var markdownTableBleed: CGFloat = 0
}

struct ChatFileReference: Equatable {
    let path: String
    let line: Int?

    static func parse(_ text: String, cwd: String, explicit: Bool = false) -> Self? {
        var path = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let internalLink = path.hasPrefix("ruimte-file:")
        let encodedLink = explicit || path.hasPrefix("file://")
        if internalLink {
            guard let components = URLComponents(string: path),
                let value = components.queryItems?.first(where: { $0.name == "path" })?.value
            else { return nil }
            path = value
        }
        if path.hasPrefix("file://") { path = String(path.dropFirst(7)) }
        guard !path.isEmpty, !path.hasPrefix("~"), !path.hasPrefix("//"), !path.hasPrefix("#"),
            path.range(of: #"^[a-zA-Z][a-zA-Z0-9+.-]*://"#, options: .regularExpression) == nil
        else { return nil }
        if encodedLink && !internalLink { path = path.removingPercentEncoding ?? path }
        var line: Int?
        if let range = path.range(of: #"(?::\d+(?::\d+)?|#L\d+(?:-L?\d+)?)$"#, options: .regularExpression) {
            let suffix = String(path[range])
            line = Int(suffix.drop(while: { !$0.isNumber }).prefix(while: \.isNumber))
            path = String(path[..<range.lowerBound])
        }
        guard !path.isEmpty, path != ".", path != "..", !path.contains("\n") else { return nil }
        let name = (path as NSString).lastPathComponent
        let ext = (name as NSString).pathExtension.lowercased()
        let extensions = [
            "swift", "ts", "tsx", "js", "jsx", "json", "md", "txt", "py", "rs", "go", "css", "html", "vue", "yml",
            "yaml", "toml", "sh", "sql", "xml", "png", "jpg", "jpeg", "gif", "webp", "heic", "heif", "svg", "pdf", "c",
            "h", "cpp",
            "kt", "java",
        ]
        guard
            explicit || path.hasPrefix("/") || extensions.contains(ext) || name.hasPrefix(".")
                || ["Dockerfile", "Makefile", "LICENSE", "README"].contains(name)
        else { return nil }
        guard path.hasPrefix("/") || !cwd.isEmpty else { return nil }
        let absolute = path.hasPrefix("/") ? path : (cwd as NSString).appendingPathComponent(path)
        return Self(path: (absolute as NSString).standardizingPath, line: line.flatMap { $0 > 0 ? $0 : nil })
    }

    /// The file a tapped link names, or nil for any other address. `Makefile:3` reads as a URL whose scheme is
    /// `Makefile`, so an unknown scheme counts as a file when a line follows it and it looks like a file's name.
    static func link(_ url: URL, cwd: String) -> Self? {
        let text = url.absoluteString
        if let scheme = url.scheme, !["file", "ruimte-file"].contains(scheme) {
            guard text.wholeMatch(of: #/[^:/]+(?::\d+){1,2}/#) != nil,
                scheme.contains(".") || parse(text, cwd: cwd) != nil
            else { return nil }
        }
        return parse(text, cwd: cwd, explicit: true)
    }

    static func url(_ text: String) -> URL? {
        var components = URLComponents()
        components.scheme = "ruimte-file"
        components.host = "open"
        components.queryItems = [URLQueryItem(name: "path", value: text)]
        return components.url
    }
}

struct ChatLinkRouting: ViewModifier {
    let context: ChatContentContext
    @State private var target: ChatFileReference?
    @State private var uiTarget: UiLinkDestination?
    @State private var artifact: ChatOutputOpen?
    /// The later chat of a design a reference named, which the design in `uiTarget` opens on.
    @State private var designChat: String?
    @State private var conflictSession: GitConflictSession?
    func body(content: Content) -> some View {
        content
            .environment(\.chatContent, context)
            .environment(\.chatReferenceLookup, lookup)
            .environment(\.uiHost, host)
            .environment(
                \.openURL,
                OpenURLAction { url in
                    if ["http", "https", "mailto"].contains(url.scheme?.lowercased() ?? "") { return .systemAction }
                    if let id = ChatReferables.id(from: url) {
                        if context.workspace != nil,
                            let open = ChatReferables.outputDestination(id, artifacts: context.output?.items ?? [])
                        {
                            artifact = open
                            return .handled
                        }
                        guard let workspace = context.workspace,
                            let place = ChatReferables.destination(id, views: workspace.storedViews)
                        else { return .discarded }
                        designChat = id == place.nodeID ? nil : id
                        uiTarget = .node(
                            projectID: workspace.projectID, viewID: place.viewID, nodeID: place.nodeID)
                        return .handled
                    }
                    if let hash = ChatCommitLinks.hash(from: url) {
                        openCommit(hash)
                        return .handled
                    }
                    if let reference = ChatFileReference.link(url, cwd: context.cwd) {
                        target = reference
                        return .handled
                    }
                    return .discarded
                }
            )
            .mobileSheet(isPresented: $target.isPresent()) {
                if let target {
                    NavigationStack {
                        FileContentPage(client: context.client, path: target.path, initialLine: target.line)
                            .toolbar {
                                ToolbarItem(placement: .cancellationAction) {
                                    CloseButton { self.target = nil }
                                }
                            }
                    }
                }
            }
            .mobileSheet(isPresented: $artifact.isPresent()) {
                if let artifact, let workspace = context.workspace {
                    NavigationStack {
                        OutputItemPage(
                            context: OutputContext(workspace: workspace), artifactID: artifact.artifactID,
                            title: artifact.title, pinned: artifact.versionID
                        )
                        .toolbar {
                            ToolbarItem(placement: .cancellationAction) {
                                CloseButton { self.artifact = nil }
                            }
                        }
                    }
                }
            }
            .mobileSheet(isPresented: $uiTarget.isPresent()) {
                if let uiTarget {
                    NavigationStack {
                        destination(uiTarget)
                            .toolbar {
                                ToolbarItem(placement: .cancellationAction) {
                                    CloseButton { self.uiTarget = nil }
                                }
                            }
                    }
                }
            }
    }

    private func openCommit(_ hash: String) {
        guard let commits = context.commits else { return }
        Task {
            guard
                let commit = await commits.open(
                    hash, cwd: context.cwd, folder: context.folder, client: context.client)
            else { return }
            designChat = nil
            uiTarget = .commit(cwd: commit.cwd, sha: commit.sha)
        }
    }

    private var lookup: ChatReferenceLookup {
        guard let workspace = context.workspace else { return ChatReferenceLookup(referenced: context.referenced) }
        return ChatReferenceLookup(
            items: ChatReferables.project(
                views: workspace.storedViews, chatID: context.chatID, place: workspace.artworkSource.place)
                + ChatReferables.output(context.output?.items ?? []),
            referenced: context.referenced, known: true, knowsOutput: context.output?.items != nil)
    }

    private var host: UiHost {
        var host = UiHost(
            projectID: context.workspace?.projectID ?? context.home?.projectID(), nodesAnywhere: context.home != nil,
            connected: context.connected && context.blocksReady)
        host.asks = context.blocksReady
        host.readsDiffs = context.blocksReady && context.client.machineAnswers(.uiDiff)
        // The machine resolves a link again at the tap, so without an answer from it none opens.
        if context.blocksReady, context.workspace != nil || context.home != nil {
            host.open = { destination in
                if let home = context.home, case .node(let projectID, let viewID, let nodeID) = destination {
                    home.openNode(projectID, viewID, nodeID)
                    return
                }
                if case .diff(let cwd, _, _, true) = destination {
                    conflictSession = GitConflictSession(cwd: cwd)
                } else {
                    conflictSession = nil
                }
                designChat = nil
                uiTarget = destination
            }
        }
        return host
    }

    @ViewBuilder private func destination(_ target: UiLinkDestination) -> some View {
        switch target {
        case .file(let path, let line):
            FileContentPage(client: context.client, path: path, initialLine: line)
        case .diff(let cwd, let path, let staged, let conflicted):
            if conflicted, let conflictSession {
                GitConflictFilePage(client: context.client, session: conflictSession, path: path)
            } else {
                GitDiffPage(
                    client: context.client, target: GitDiffTarget(cwd: cwd, path: path, staged: staged, commit: nil))
            }
        case .commit(let cwd, let sha):
            GitDiffPage(client: context.client, target: GitDiffTarget(cwd: cwd, path: nil, staged: false, commit: sha))
        case .node(_, let viewID, let nodeID):
            if let workspace = context.workspace,
                let view = workspace.items.first(where: { $0.id == viewID }),
                let item = view.id == nodeID ? view : view.nodes.first(where: { $0.id == nodeID })
            {
                ProjectItemPage(
                    workspace: workspace, item: item, showsProject: true, projectName: workspace.title,
                    designChat: designChat)
            } else {
                ContentUnavailableView(String(localized: "This view was removed"), lucideIcon: "square-x")
            }
        }
    }
}

struct ChatInlineText: View {
    let text: String
    @Environment(\.chatContent) private var context
    @Environment(\.chatMentions) private var mentions
    @Environment(\.chatSkills) private var skills
    @Environment(\.chatAttachmentLabels) private var labels
    @Environment(\.markdownReferences) private var references
    @Environment(\.chatReferenceLookup) private var lookup
    @Environment(\.chatPickedReferences) private var picked
    @Environment(\.chatNamesReferences) private var namesReferences
    @Environment(\.font) private var font

    var body: some View {
        let parsed = MarkdownInline.parse(text, references: references)
        let hashes = context?.commits == nil ? [] : ChatCommitLinks.hashes(in: parsed)
        ChatFadingText(text: attributed(parsed, hashes: hashes))
            .task(
                id: CommitQuestion(
                    hashes: hashes, connected: context?.connected == true, cwd: context?.cwd, folder: context?.folder)
            ) {
                guard let context, context.connected, !hashes.isEmpty else { return }
                context.commits?.look(for: hashes, cwd: context.cwd, folder: context.folder, client: context.client)
            }
    }

    /// Asked anew once the machine is back or where to look is known.
    private struct CommitQuestion: Equatable {
        let hashes: [String]
        let connected: Bool
        let cwd: String?
        let folder: String?
    }

    private func attributed(_ parsed: AttributedString, hashes: [String]) -> AttributedString {
        ChatInlineMarks.marked(
            parsed, font: font, mentions: mentions, skills: skills,
            cwd: context?.cwd,
            references: ChatInlineReferences(
                picked: picked ?? [], named: picked == nil && namesReferences, lookup: lookup),
            labels: labels.map { ($0, text) },
            commits: Set(
                hashes.filter { hash in
                    guard let context else { return false }
                    return context.commits?.commit(hash, cwd: context.cwd, folder: context.folder) != nil
                }))
    }
}

/// How many pictures and other files a sent message carries. A label of its text names one of them, as the desktop
/// reads it: `[Image #N]` the N-th picture and `[File #N]` the N-th attachment that is no picture.
struct ChatAttachmentLabels: Equatable, Sendable {
    let images: Int
    let files: Int

    init(images: Int, files: Int) {
        self.images = images
        self.files = files
    }

    init(_ attachments: [ChatUserItemAttachmentsItem]) {
        let pictures = attachments.filter { Self.isPicture($0.mime) }.count
        self.init(images: pictures, files: attachments.count - pictures)
    }

    /// Every `image/*` type, whatever its case, as `isChatImage` in ADE CORE counts it.
    static func isPicture(_ mime: String) -> Bool {
        mime.trimmingCharacters(in: .whitespaces).lowercased().hasPrefix("image/")
    }

    struct Label: Equatable {
        let range: Range<Int>
        let image: Bool
        let n: Int
    }

    /// The labels of `plain`, as character offsets, that name one of these files. `source` is the Markdown `plain` was
    /// drawn from: a label whose bracket a backslash escapes there was typed as text and stays text. Labels are paired
    /// with the source in order, and when the two do not hold as many, none is a pill.
    func labels(in plain: String, source: String) -> [Label] {
        let shown = plain.matches(of: /\[(Image|File) #([1-9][0-9]{0,2})\]/)
        // Link text loses its brackets in what is drawn, so a label right before `(` is not counted.
        let written = source.matches(of: /(\\*)\[(?:Image|File) #[1-9][0-9]{0,2}\](\()?/).filter { $0.output.2 == nil }
        guard !shown.isEmpty, shown.count == written.count else { return [] }
        return zip(shown, written).compactMap { label, original in
            guard original.output.1.count % 2 == 0, let n = Int(label.output.2) else { return nil }
            let image = label.output.1 == "Image"
            guard n <= (image ? images : files) else { return nil }
            let lower = plain.distance(from: plain.startIndex, to: label.range.lowerBound)
            return Label(range: lower..<(lower + plain[label.range].count), image: image, n: n)
        }
    }
}

/// A span of a message drawn on a rounded ground of its own: inline code, or a file, skill or `#` reference.
struct ChatPill: Hashable, Sendable {
    enum Kind: Hashable, Sendable {
        case code
        case file(String)
        case skill
        /// A skill Ruimte ships, under Ruimte's mark and by its title.
        case ruimteSkill
        /// A view, node or chat, by the Lucide mark its sidebar row wears.
        case reference(String)
        /// A model or an account a message names, by `model` or `account`.
        case named(String)
        /// A file the message carries, named at its place in the sentence: a picture or any other file, and its number.
        case attachment(image: Bool, n: Int)
        /// A pull request or an issue on GitHub, and the words of its link that say more than its number.
        case repo(ChatRepoLink, words: String?)
    }

    let kind: Kind
    /// Tells two pills apart that touch, so each gets a ground of its own.
    let id: Int

    /// The Lucide mark drawn in place of the `@` or `$` the text still carries; Ruimte's skills wear Ruimte's own.
    var icon: String? {
        switch kind {
        case .code, .ruimteSkill: nil
        case .file(let path): FileKinds.icon(name: path, directory: path.hasSuffix("/"))
        case .skill: "zap"
        case .reference(let mark): mark
        case .named(let kind): kind == "model" ? "bot" : "user-round"
        case .attachment(let image, _): image ? "image" : "file"
        case .repo(let link, _): link.icon
        }
    }

    /// The words a pill reads in place of the characters it covers, such as "Image 2" for `[Image #2]`.
    var word: String? {
        switch kind {
        case .attachment(let image, let n): ChatAttachmentText.word(image: image, n: n)
        case .repo(let link, let words): (words.map { $0 + " " } ?? "") + link.label
        default: nil
        }
    }

    /// Whether a mark stands in place of the sigil.
    var hasMark: Bool { icon != nil || kind == .ruimteSkill }

    var tint: Color {
        switch kind {
        case .code, .reference, .named, .attachment: MobileStyle.text
        case .file, .repo: MobileStyle.accent
        case .skill, .ruimteSkill: MobileStyle.skill
        }
    }

    var isReference: Bool {
        if case .reference = kind { return true }
        return false
    }
}

enum ChatPillAttribute: AttributedStringKey {
    typealias Value = ChatPill
    static let name = "ruimte.chatPill"
}

enum ChatInlineMarks {
    /// Pads a pill on both sides. It never breaks, so the padding stays on the line of the text it pads.
    static let padding: Character = "\u{202F}"

    private typealias Mark = (range: Range<Int>, kind: ChatPill.Kind, font: Font, link: URL?, trail: String)

    private static func reference(
        _ id: String, at range: Range<Int>, font: Font, lookup: ChatReferenceLookup
    ) -> Mark {
        let item = lookup.item(id)
        let trail = item?.trail.map { "\($0.name) › " }.joined() ?? ""
        return (range, .reference(item?.mark ?? ChatReferables.icon("text")), font, ChatReferables.url(id), trail)
    }

    /// `source` with its inline code and the picked files and skills marked as pills, each padded on both sides.
    /// Inline code overrules a pick: `@a.ts` between backticks is code.
    static func marked(
        _ source: AttributedString, font: Font?, mentions: [String], skills: [String], cwd: String?,
        references: ChatInlineReferences = ChatInlineReferences(),
        labels: (files: ChatAttachmentLabels, markdown: String)? = nil, commits: Set<String> = []
    ) -> AttributedString {
        var value = references.named ? linked(source, lookup: references.lookup) : source
        let chipFont = ChatInlineFonts.chip(around: font)
        var pills: [Mark] = []
        for (link, range) in value.runs[\.link] {
            guard let link, let repo = ChatRepoLink(link.absoluteString) else { continue }
            let words = repo.words(String(value[range].characters))
            pills.append((offsets(range, in: value), .repo(repo, words: words), chipFont, link, ""))
        }
        let repos = pills.map(\.range)
        let codeFont = ChatInlineFonts.code(around: font)
        // By link as well, or two linked names side by side would read as one without a link.
        let codeRuns = value.runs[\.inlinePresentationIntent, \.link].filter { $0.0?.contains(.code) == true }
        for (_, link, range) in codeRuns {
            let span = offsets(range, in: value)
            guard !repos.contains(where: { $0.overlaps(span) }) else { continue }
            value[range].swiftUI.font = codeFont
            let token = String(value[range].characters)
            if link != nil {
                // It already leads where the writer pointed it.
            } else if commits.contains(token) {
                value[range].link = ChatCommitLinks.url(token)
            } else if let cwd, ChatFileReference.parse(token, cwd: cwd) != nil {
                value[range].link = ChatFileReference.url(token)
            }
            pills.append((span, .code, codeFont, nil, ""))
        }
        let plain = String(value.characters)
        // A link already leads somewhere of its own, so a reply's `#Name` inside one stays text.
        let links = value.runs[\.link].filter { $0.0 != nil }.map { offsets($0.1, in: value) }
        let lookup = references.lookup
        if references.named {
            for (link, range) in value.runs[\.link] {
                guard let id = link.flatMap(ChatReferables.id(from:)) else { continue }
                pills.append(reference(id, at: offsets(range, in: value), font: chipFont, lookup: lookup))
            }
        }
        // Before the models, since the name of a view may spell one.
        let named =
            references.named
            ? ChatReferables.namedRanges(in: plain, items: lookup.items, referenced: lookup.referenced.map(\.id)) : []
        let tokens =
            named
            + ChatDraftSyntax.allTokens(
                in: plain,
                picked: ChatDraftSyntax.tokens(
                    in: plain, mentions: mentions, skills: skills, references: references.picked, skillsByName: true))
        for token in tokens {
            guard let range = Range(token.range, in: plain) else { continue }
            let lower = plain.distance(from: plain.startIndex, to: range.lowerBound)
            let span = lower..<(lower + plain[range].count)
            guard !pills.contains(where: { $0.range.overlaps(span) }) else { continue }
            switch token.kind {
            case "#":
                guard !references.named || !links.contains(where: { $0.overlaps(span) }) else { continue }
                pills.append(reference(token.value, at: span, font: chipFont, lookup: lookup))
            case "$":
                let kind: ChatPill.Kind = RuimteSkillNames.title(of: token.value) == nil ? .skill : .ruimteSkill
                pills.append((span, kind, chipFont, nil, ""))
            case "model", "account": pills.append((span, .named(token.kind), chipFont, nil, ""))
            default: pills.append((span, .file(token.value), chipFont, nil, ""))
            }
        }
        // A label in code or a link is text, as on the desktop; a quote hands its text no labels.
        let taken = links + pills.map(\.range)
        for label in labels.map({ $0.files.labels(in: plain, source: $0.markdown) }) ?? [] {
            guard !taken.contains(where: { $0.overlaps(label.range) }) else { continue }
            pills.append((label.range, .attachment(image: label.image, n: label.n), chipFont, nil, ""))
        }
        for (id, pill) in pills.sorted(by: { $0.range.lowerBound < $1.range.lowerBound }).enumerated().reversed() {
            let mark = ChatPill(kind: pill.kind, id: id)
            var upper = pill.range.upperBound
            if mark.kind == .ruimteSkill {
                // Read by its title, as the desktop's chip reads; the text sent keeps the name.
                let name = pill.range.lowerBound + 1
                value.removeSubrange(
                    index(name, in: value)..<index(name + RuimteSkillNames.prefix.count, in: value))
                upper -= RuimteSkillNames.prefix.count
            }
            if let word = mark.word {
                // Read as words, as the desktop's pill reads.
                let covered = index(pill.range.lowerBound, in: value)..<index(upper, in: value)
                var attributes = value[covered].runs.first?.attributes ?? .init()
                attributes.inlinePresentationIntent = nil
                value.replaceSubrange(covered, with: AttributedString(word, attributes: attributes))
                upper = pill.range.lowerBound + word.count
            }
            let range = index(pill.range.lowerBound, in: value)..<index(upper, in: value)
            value[range][ChatPillAttribute.self] = mark
            if mark.kind != .code {
                value[range].swiftUI.font = pill.font
                value[range].swiftUI.foregroundColor = mark.tint
            }
            if let link = pill.link { value[range].link = link }
            if !pill.trail.isEmpty {
                // Behind the sigil, which the mark of the kind replaces wherever the pill starts.
                let attributes = value[range].runs.first?.attributes ?? .init()
                value.insert(
                    AttributedString(pill.trail, attributes: attributes),
                    at: index(pill.range.lowerBound + 1, in: value))
            }
            // In the proportional font, since a monospaced space is as wide as a letter.
            var pad = AttributedString(String(padding))
            pad.swiftUI.font = chipFont
            pad.swiftUI.kern = mark.kind == .code ? 2.5 : 3
            pad[ChatPillAttribute.self] = mark
            value.insert(pad, at: index(upper, in: value))
            if mark.word != nil { pad.swiftUI.kern = ChatInlineFonts.markKern(around: font) }
            value.insert(pad, at: index(pill.range.lowerBound, in: value))
        }
        return value
    }

    /// A reply with every `[Name](#id)` of a known id spelled `#Name`, under the name it has now, and linked to what it
    /// opens. One whose id is not in the project keeps its words alone, since the link leads nowhere.
    private static func linked(_ source: AttributedString, lookup: ChatReferenceLookup) -> AttributedString {
        var value = source
        for (link, sourceRange) in source.runs[\.link].reversed() {
            guard let target = link?.absoluteString, target.hasPrefix("#"), target.count > 1 else { continue }
            let id = target.dropFirst().removingPercentEncoding ?? String(target.dropFirst())
            let span = offsets(sourceRange, in: source)
            let range = index(span.lowerBound, in: value)..<index(span.upperBound, in: value)
            var attributes = source[sourceRange].runs.first?.attributes ?? .init()
            attributes.link = nil
            guard let item = lookup.item(id), !item.name.isEmpty else {
                value[range].link = nil
                continue
            }
            attributes.link = ChatReferables.url(id)
            attributes.inlinePresentationIntent = nil
            value.replaceSubrange(range, with: AttributedString("#" + item.name, attributes: attributes))
        }
        return value
    }

    private static func offsets(_ range: Range<AttributedString.Index>, in value: AttributedString) -> Range<Int> {
        let lower = value.characters.distance(from: value.startIndex, to: range.lowerBound)
        return lower..<(lower + value.characters.distance(from: range.lowerBound, to: range.upperBound))
    }

    private static func index(_ offset: Int, in value: AttributedString) -> AttributedString.Index {
        value.characters.index(value.startIndex, offsetBy: offset)
    }
}

/// The smaller text the desktop sets inline code and pills in, as the nearest Dynamic Type style: code at 13 against
/// text of 15, a pill at 12.
enum ChatInlineFonts {
    private static let sizes: [(style: Font.TextStyle, size: CGFloat)] = [
        (.caption2, 11), (.caption, 12), (.footnote, 13), (.subheadline, 15), (.callout, 16), (.body, 17),
        (.title3, 20), (.title2, 22), (.title, 28), (.largeTitle, 34),
    ]

    private static let known: [(font: Font, style: Font.TextStyle)] =
        [
            (.caption2, .caption2), (.caption, .caption), (.footnote, .footnote), (.subheadline, .subheadline),
            (.callout, .callout), (.body, .body), (.headline, .body), (.title3, .title3), (.title2, .title2),
            (.title, .title), (.largeTitle, .largeTitle),
        ] + (1...6).map { (MarkdownHeading.font($0), MarkdownHeading.style($0)) }

    /// The text style `font` is set in, or nil for a font of a fixed size.
    static func style(of font: Font?) -> Font.TextStyle? {
        guard let font else { return .body }
        return known.first { $0.font == font }?.style
    }

    static func smaller(_ style: Font.TextStyle, ratio: CGFloat) -> Font.TextStyle {
        let size = (sizes.first { $0.style == style }?.size ?? 17) * ratio
        return sizes.min { abs($0.size - size) < abs($1.size - size) }?.style ?? style
    }

    static func code(around font: Font?) -> Font {
        guard let style = style(of: font) else { return (font ?? .body).monospaced() }
        return .system(smaller(style, ratio: 13 / 15), design: .monospaced)
    }

    static func chip(around font: Font?) -> Font {
        guard let style = style(of: font) else { return (font ?? .body).weight(.medium) }
        return .system(smaller(style, ratio: 12 / 15), weight: .medium)
    }

    /// The kern of the padding before the 12-point mark of an attached file, so the mark stands as far from the
    /// pill's left edge as from its top and bottom, as on the desktop: half of what the pill's line and the 2 points
    /// its ground adds on either side leave around the mark.
    static func markKern(around font: Font?) -> CGFloat {
        guard let style = style(of: font) else { return 3 }
        let size = UIFont.preferredFont(forTextStyle: uiStyle(smaller(style, ratio: 12 / 15))).pointSize
        let chip = UIFont.systemFont(ofSize: size, weight: .medium)
        let inset = (chip.ascender - chip.descender + 4 - 12) / 2
        let padding = (String(ChatInlineMarks.padding) as NSString).size(withAttributes: [.font: chip]).width
        return max(0, inset - padding)
    }

    private static func uiStyle(_ style: Font.TextStyle) -> UIFont.TextStyle {
        switch style {
        case .largeTitle: .largeTitle
        case .title: .title1
        case .title2: .title2
        case .title3: .title3
        case .headline: .headline
        case .subheadline: .subheadline
        case .callout: .callout
        case .footnote: .footnote
        case .caption: .caption1
        case .caption2: .caption2
        default: .body
        }
    }
}

/// The thumbnails drawn so far. A row scrolled out of view and back is built anew, and without them it would
/// show its loading row again and grow once the picture came, which moves the thread under the reader.
@MainActor private enum ChatInlineThumbnails {
    private static let cache: NSCache<NSString, UIImage> = {
        let cache = NSCache<NSString, UIImage>()
        cache.countLimit = 200
        return cache
    }()
    private static let encoder: JSONEncoder = {
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        return encoder
    }()

    static func image(for resource: JSONValue) -> UIImage? {
        key(resource).flatMap { cache.object(forKey: $0) }
    }

    static func remember(_ image: UIImage, for resource: JSONValue) {
        if let key = key(resource) { cache.setObject(image, forKey: key) }
    }

    private static func key(_ resource: JSONValue) -> NSString? {
        (try? encoder.encode(resource)).map { String(decoding: $0, as: UTF8.self) as NSString }
    }
}

struct ChatInlineImage: View {
    let resource: JSONValue
    let name: String
    /// A cell of a grid: a square the picture fills, rather than the picture at its own shape.
    var square = false
    @Environment(\.chatContent) private var context
    @Environment(\.chatImageGroup) private var group
    @Environment(\.chatPictureWillDraw) private var pictureWillDraw
    @State private var top: CGFloat = 0
    @State private var ownSources = ChatLightboxSources()
    @State private var image: UIImage?

    init(resource: JSONValue, name: String, square: Bool = false) {
        self.resource = resource
        self.name = name
        self.square = square
        _image = State(initialValue: ChatInlineThumbnails.image(for: resource))
    }
    @State private var failure = false
    @State private var lightbox: ChatLightboxStart?

    private var lightboxImage: ChatLightboxImage { ChatLightboxImage(resource: resource, name: name) }

    /// The group this thumbnail stands in, when its picture is one of the group's.
    private var joined: ChatImageGroup? {
        let id = lightboxImage.id
        return group?.images.contains { $0.id == id } == true ? group : nil
    }

    var body: some View {
        Group {
            if let image {
                Button {
                    open(placeholder: image)
                } label: {
                    picture(image)
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                        .overlay {
                            RoundedRectangle(cornerRadius: 10).strokeBorder(MobileStyle.hairline)
                        }
                        .chatLightboxSource(lightboxImage.id, image: image, in: joined?.sources ?? ownSources)
                }.buttonStyle(.plain).accessibilityLabel("Preview \(name)")
            } else if failure {
                if square {
                    UiQuietSquare(text: name)
                } else {
                    Label(String(localized: "Image preview unavailable"), lucideIcon: "image", iconSize: 14)
                        .font(.caption).foregroundStyle(MobileStyle.muted)
                }
            } else if square {
                UiQuietSquare(text: nil).accessibilityLabel(String(localized: "Loading image"))
            } else {
                MobileLoadingRow(String(localized: "Loading image")).frame(width: 120, height: 80)
            }
        }
        .onGeometryChange(for: CGFloat.self) {
            $0.frame(in: .named("chat.row")).minY
        } action: {
            top = $0
        }
        .task(id: resource) {
            if let cached = ChatInlineThumbnails.image(for: resource) {
                image = cached
                failure = false
                return
            }
            guard let context else {
                failure = true
                return
            }
            do {
                let bytes = try await context.client.readResource(resource)
                try Task.checkCancellation()
                let thumbnail = await Task.detached(priority: .utility) {
                    ChatThumbnail.image(bytes.data, maxPixel: 640)
                }.value
                try Task.checkCancellation()
                if !square { pictureWillDraw(top: top) }
                image = thumbnail.map { UIImage(cgImage: $0) }
                if let image { ChatInlineThumbnails.remember(image, for: resource) }
                failure = image == nil
            } catch is CancellationError {} catch { failure = true }
        }
        .chatLightbox($lightbox, client: context?.client)
    }

    /// Opens the group this thumbnail stands in when it has one, at this picture, or this picture alone.
    private func open(placeholder: UIImage) {
        let own = lightboxImage
        let images = joined?.images ?? [own]
        let start = ChatLightboxStart(
            images: images, index: images.firstIndex { $0.id == own.id } ?? 0, placeholder: placeholder,
            sources: joined?.sources ?? ownSources)
        ChatLightboxStart.open(start, into: $lightbox)
    }

    @ViewBuilder private func picture(_ image: UIImage) -> some View {
        if square {
            Color.clear.aspectRatio(1, contentMode: .fit)
                .overlay { Image(uiImage: image).resizable().scaledToFill() }
        } else {
            // Exactly the picture's shape within 320 × 200, so the border and the flight to the lightbox hug the
            // picture instead of the box it would otherwise fit into.
            let aspect = image.size.width / max(image.size.height, 1)
            let width = min(320, 200 * aspect)
            Image(uiImage: image).resizable().frame(width: width, height: width / aspect)
        }
    }
}
