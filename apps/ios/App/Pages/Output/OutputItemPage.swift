import QuickLook
import RuimtePulsar
import RuimteShared
import RuimteTransport
import SwiftUI

/// One item of Output: the version on screen as its kind draws it, a button with its versions, and where it came from.
/// One file draws as what it is, pictures stand together, and any other set is a list of files that each open.
struct OutputItemPage: View {
    @State private var model: OutputItemModel
    @State private var showingOrigin = false
    @State private var openedFile: OutputFilePlace?
    /// The version whose files stand on a page of their own, at the file it opened on.
    @State private var listing: OutputFilePlace?
    private let context: OutputContext
    private let title: String

    init(context: OutputContext, artifactID: String, title: String, pinned: String? = nil) {
        _model = State(initialValue: OutputItemModel(client: context.client, artifactID: artifactID, pinned: pinned))
        self.context = context
        self.title = title
    }

    var body: some View {
        VStack(spacing: 0) {
            if model.reachable, !model.gone, model.version != nil {
                if let problem = model.problem { MachineProblemRow(problem: problem) }
                topRow
            }
            content
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .modifier(MobilePageSurface())
        .pageBottomBar { shareButton }
        .navigationTitle(Text(verbatim: model.title ?? title))
        .navigationSubtitle(subtitle)
        .navigationBarTitleDisplayMode(.inline)
        .mobileSheet(isPresented: $showingOrigin) {
            if let version = model.version {
                NavigationStack {
                    OutputOriginPage(model: model, version: version, context: context)
                        .toolbar {
                            ToolbarItem(placement: .topBarTrailing) {
                                CloseButton { showingOrigin = false }
                            }
                        }
                }
            }
        }
        .navigationDestination(item: $openedFile) { OutputFilePage(model: model, place: $0) }
        .navigationDestination(item: $listing) { OutputFilesPage(model: model, version: $0.version) }
        .onAppear {
            OutputExport.sweep()
            model.start()
        }
        .onDisappear { model.stop() }
    }

    @ViewBuilder private var content: some View {
        if !model.reachable {
            OutputUnreachableView(machineName: context.machineName) {
                context.reconnect()
                Task { await model.load() }
            }
        } else if model.gone {
            ContentUnavailableView(String(localized: "No longer in Output."), lucideIcon: "package")
        } else if let version = model.version {
            OutputVersionBody(model: model, version: version, title: model.title ?? title) { file in
                openedFile = OutputFilePlace(version: version, file: file)
            }
            .id(version.id)
        } else if model.loaded {
            ContentUnavailableView {
                Label(String(localized: "This version was removed."), lucideIcon: "package", iconSize: 48)
            } actions: {
                Button("Show the latest") { model.selectedID = nil }
            }
        } else if let problem = model.problem {
            ContentUnavailableView {
                Label(String(localized: "Could not show this"), lucideIcon: "triangle-alert", iconSize: 48)
            } description: {
                Text(problem)
            } actions: {
                Button("Try again") { Task { await model.load() } }
            }
        } else {
            MobileLoadingRow(String(localized: "Loading"))
        }
    }

    /// Its kind and who made the version on screen.
    private var subtitle: String {
        [OutputKind.label(model.kind), model.version.map { model.maker($0.provenance) }].compactMap { $0 }
            .joined(separator: " · ")
    }

    /// The version on screen, which opens the others, and where it came from.
    private var topRow: some View {
        HStack(spacing: MobileSpacing.small) {
            versionsButton
            if let version = model.version, version.files.count > 1,
                OutputLayout(version, kind: model.kind) != .list
            {
                Button {
                    listing = OutputFilePlace(version: version, file: 0)
                } label: {
                    Text("\(version.files.count) files")
                }
                .buttonStyle(MobileCapsuleButtonStyle())
            }
            Spacer(minLength: 0)
            Button {
                showingOrigin = true
            } label: {
                Label(String(localized: "Origin"), lucideIcon: "info").labelStyle(.iconOnly)
                    .frame(width: 36, height: 36)
            }
            .buttonStyle(.plain)
            .foregroundStyle(MobileStyle.muted)
        }
        .padding(.horizontal, MobileSpacing.large)
        .padding(.vertical, MobileSpacing.small)
    }

    /// Share for the version on screen: its one file, or every file in a zip. The machine reads it only once a person
    /// picks where it goes.
    @ViewBuilder private var shareButton: some View {
        if let version = model.version {
            if version.files.count == 1 {
                OutputFileShare(model: model, version: version, file: 0)
            } else {
                let name = OutputFiles.zipName(title: model.title ?? title, version: version)
                ShareLink(
                    item: OutputArchive(name: name) { [model, version] in
                        try await OutputArchive.write(version, name: name) {
                            try await model.download(version, file: $0, to: $1)
                        }
                    },
                    preview: SharePreview(name)
                ) {
                    Label(String(localized: "Share all as zip"), lucideIcon: "share")
                }
            }
            Spacer(minLength: 0)
        }
    }

    /// Every version, newest first. Picking the newest follows the latest again, as the desktop does.
    private var versionsButton: some View {
        Menu {
            ForEach(model.versions) { version in
                Button {
                    model.selectedID = version.id == model.latest?.id ? nil : version.id
                } label: {
                    if version.id == model.version?.id {
                        Label(version.label, lucideIcon: "check")
                    } else {
                        Text(verbatim: version.label)
                    }
                    if version.id == model.latest?.id { Text("Latest") }
                }
            }
        } label: {
            MenuPillLabel { Text(verbatim: model.version?.label ?? "") }
        }
        .buttonStyle(MobileCapsuleButtonStyle())
        .disabled(model.versions.count < 2)
        .accessibilityLabel(Text("\(model.versions.count) versions"))
        .accessibilityIdentifier("output.versions")
    }
}

/// What an item opens on, by what its files are. The kind only says whether a set is read from one of its files, as
/// a report with its data or a page with its images is.
enum OutputLayout: Equatable {
    case file(Int)
    case images, list

    init(_ version: OutputVersion, kind: String) {
        if version.files.count == 1, let file = version.files.first {
            // An image opens in Quick Look from there, at its full size. An SVG has no thumbnail to open it by.
            let pictured = OutputFileView(file) == .image && file.mime != "image/svg+xml" && file.readable
            self = pictured ? .images : .file(0)
        } else if !version.files.isEmpty, version.files.allSatisfy({ OutputFileView($0) == .image }) {
            self = .images
        } else if let read = Self.read(version, kind: kind) {
            self = .file(read)
        } else {
            self = .list
        }
    }

    /// A folder comes in by name, so the page may stand behind its data or its images.
    private static func read(_ version: OutputVersion, kind: String) -> Int? {
        guard ["report", "page"].contains(kind) else { return nil }
        let readable = version.files.indices.filter { [.page, .markdown].contains(OutputFileView(version.files[$0])) }
        let pages = readable.filter { OutputFileView(version.files[$0]) == .page }
        let files = kind == "page" && !pages.isEmpty ? pages : readable
        return files.first { ["index", "report"].contains(stem(version.files[$0])) } ?? files.first
    }

    private static func stem(_ file: OutputFile) -> String {
        (file.shortName as NSString).deletingPathExtension.lowercased()
    }
}

private struct OutputVersionBody: View {
    let model: OutputItemModel
    let version: OutputVersion
    let title: String
    let open: (Int) -> Void

    var body: some View {
        switch OutputLayout(version, kind: model.kind) {
        case .file(let index): OutputFileBody(model: model, version: version, index: index, title: title)
        case .images: OutputImagesBody(model: model, version: version)
        case .list: OutputFileList(model: model, version: version, open: open)
        }
    }
}

/// The images of a version, each opening Quick Look with every image of that version beside it. The files live in a
/// folder of their own while the page shows and go with it.
private struct OutputImagesBody: View {
    let model: OutputItemModel
    let version: OutputVersion
    @State private var files: [URL] = []
    @State private var folder: URL?
    @State private var preview: URL?
    @State private var failed = false

    var body: some View {
        Group {
            if !files.isEmpty {
                ScrollView {
                    LazyVStack(spacing: 16) {
                        ForEach(files, id: \.self) { url in
                            Button {
                                preview = url
                            } label: {
                                OutputImageThumbnail(url: url)
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel(Text(verbatim: url.lastPathComponent))
                        }
                    }
                    .padding(.horizontal, 20).padding(.top, 12).padding(.bottom, 72)
                }
            } else if failed {
                ContentUnavailableView(String(localized: "Could not read this file"), lucideIcon: "circle-alert")
            } else {
                MobileLoadingRow(String(localized: "Loading"))
            }
        }
        .quickLookPreview($preview, in: files)
        .task { await download() }
        // A full-screen Quick Look takes the page off screen too, and still reads the files.
        .onDisappear { if preview == nil { remove() } }
    }

    private func download() async {
        guard files.isEmpty else { return }
        do {
            let folder = FileManager.default.temporaryDirectory.appending(
                path: "ruimte-output-\(UUID().uuidString)", directoryHint: .isDirectory)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            self.folder = folder
            var urls: [URL] = []
            for (index, file) in version.files.enumerated() where file.isImage && file.readable {
                let data = try await model.read(version, file: index)
                try Task.checkCancellation()
                // Every file gets a folder of its own, so two of one name never meet.
                let place = folder.appending(path: "\(index)", directoryHint: .isDirectory)
                try FileManager.default.createDirectory(at: place, withIntermediateDirectories: true)
                let url = place.appending(path: OutputFiles.safeName(file.shortName))
                try data.write(to: url, options: [.atomic, .completeFileProtection])
                urls.append(url)
            }
            files = urls
            failed = urls.isEmpty
        } catch is CancellationError {
        } catch {
            failed = true
        }
    }

    private func remove() {
        if let folder { try? FileManager.default.removeItem(at: folder) }
        folder = nil
        files = []
    }
}

private struct OutputImageThumbnail: View {
    let url: URL

    var body: some View {
        if let image = UIImage(contentsOfFile: url.path(percentEncoded: false)) {
            Image(uiImage: image).resizable().scaledToFit()
                .frame(maxWidth: .infinity)
                .clipShape(RoundedRectangle(cornerRadius: 12))
        } else {
            Label(url.lastPathComponent, lucideIcon: "image-off", iconSize: 14)
                .font(.caption).foregroundStyle(MobileStyle.muted)
                .frame(maxWidth: .infinity, minHeight: 120)
        }
    }
}

enum OutputFiles {
    /// A name a file on the phone can take: the label's last part, never empty, `.` or `..`.
    static func safeName(_ name: String) -> String {
        let last = URL(fileURLWithPath: name).lastPathComponent
        return last.isEmpty || last == "." || last == ".." || last == "/" ? String(localized: "File") : last
    }

    /// What a whole version is shared as.
    static func zipName(title: String, version: OutputVersion) -> String {
        let plain = title.components(separatedBy: CharacterSet(charactersIn: "/\\:*?\"<>|").union(.controlCharacters))
            .joined(separator: " ").split(separator: " ").joined(separator: " ")
            .trimmingCharacters(in: CharacterSet(charactersIn: ". "))
        // A file system takes 255 bytes for a name, and a title of 200 characters can be far more.
        var short = plain
        while short.utf8.count > 200 { short.removeLast() }
        return "\(short.isEmpty ? String(localized: "Output") : short) v\(version.number).zip"
    }

    /// Where each file of a version stands in a folder of it, by its place, as the desktop names them in a zip. A name
    /// that leaves the folder is cut to its last part. The later of two that share a path gets a number, and so does a
    /// file that has the name of a folder. A file whose name had to change never takes the name another one really has.
    static func places(_ files: [OutputFile]) -> [String] {
        let paths = files.map { path($0.name) }
        let given = Set(paths.map(key))
        let unchanged = Set(zip(paths, files).filter { $0 == $1.name }.map { key($0.0) })
        let folders = Set(
            paths.flatMap { path in
                let parts = path.split(separator: "/")
                return parts.indices.dropFirst().map { key(parts[..<$0].joined(separator: "/")) }
            })
        var taken = Set<String>()
        return zip(paths, files).map { path, file in
            let reserved = path == file.name ? folders : folders.union(unchanged)
            let folder = path.split(separator: "/").dropLast().map { $0 + "/" }.joined()
            let name = String(path.dropFirst(folder.count))
            let stem = (name as NSString).deletingPathExtension
            let ending = (name as NSString).pathExtension
            var place = path
            var count = 2
            while taken.contains(key(place)) || reserved.contains(key(place))
                || (place != path && given.contains(key(place)))
            {
                place = "\(folder)\(stem) (\(count))" + (ending.isEmpty ? "" : ".\(ending)")
                count += 1
            }
            taken.insert(key(place))
            return place
        }
    }

    /// The phone, a Mac and Windows take two names that differ only in case, or in how an accent is written, for one.
    private static func key(_ path: String) -> String { path.precomposedStringWithCanonicalMapping.lowercased() }

    private static func path(_ name: String) -> String {
        let parts = name.components(separatedBy: CharacterSet(charactersIn: "/\\"))
        let drive = name.prefix(2).wholeMatch(of: /[A-Za-z]:/) != nil
        let inside = !drive && !parts.contains { $0.isEmpty || $0 == "." || $0 == ".." }
        return (inside ? parts : parts.suffix(1)).map(segment).joined(separator: "/")
    }

    /// A part of a path without what Windows refuses in one.
    private static func segment(_ part: String) -> String {
        var safe = part.replacing(/[\u{0}-\u{1F}\u{7F}:*?"<>|]+/, with: "_")
        while safe.hasSuffix(".") || safe.hasSuffix(" ") { safe.removeLast() }
        // Windows takes these for a device, whatever extension follows.
        if safe.prefixMatch(of: /(?i)(con|prn|aux|nul|com\d|lpt\d)(\.|$)/) != nil { safe = "_" + safe }
        return safe.isEmpty ? String(localized: "File") : safe
    }
}

private struct OutputOriginPage: View {
    let model: OutputItemModel
    let version: OutputVersion
    let context: OutputContext

    var body: some View {
        MobileList {
            MobileSection("Origin") {
                LabeledContent(String(localized: "Made by")) {
                    HStack(spacing: 6) {
                        if version.provenance.maker == .agent, let agent = version.provenance.agent {
                            ProviderMark(provider: agent, size: 14).accessibilityHidden(true)
                        }
                        Text(verbatim: model.maker(version.provenance)).lineLimit(1)
                    }
                }
                if let chatID = version.provenance.chatId {
                    LabeledContent(String(localized: "Chat")) {
                        chat(chatID)
                    }
                }
                if version.files.count == 1, let file = version.files.first {
                    LabeledContent(String(localized: "File")) {
                        Text(verbatim: "\(file.shortName), \(Format.bytes(file.bytes))").lineLimit(1)
                            .truncationMode(.middle)
                    }
                }
                LabeledContent(String(localized: "Machine")) {
                    Text(verbatim: context.machineName).lineLimit(1)
                }
                Label(
                    String(localized: "Recorded by Ruimte. Agents cannot change it."), lucideIcon: "lock", iconSize: 14
                )
                .font(.caption).foregroundStyle(MobileStyle.muted)
            }
        }
        .navigationTitle(Text(verbatim: version.label))
        .navigationBarTitleDisplayMode(.inline)
    }

    @ViewBuilder private func chat(_ chatID: String) -> some View {
        if let name = context.chatName(chatID) {
            Text(verbatim: name.isEmpty ? String(localized: "Another chat") : name).lineLimit(1)
        } else if model.chatPresent && chatID == model.latest?.provenance.chatId {
            Text("Another chat")
        } else {
            Text("Chat removed").foregroundStyle(MobileStyle.muted)
        }
    }
}
