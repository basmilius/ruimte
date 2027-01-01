import AVFoundation
import PDFKit
import RuimtePulsar
import RuimteShared
import RuimteTransport
import RuimteVoice
import SwiftUI
import UIKit

/// One file of one version, which a page pushes.
struct OutputFilePlace: Hashable {
    let version: OutputVersion
    let file: Int

    static func == (left: Self, right: Self) -> Bool {
        left.version.id == right.version.id && left.file == right.file
    }

    func hash(into hasher: inout Hasher) {
        hasher.combine(version.id)
        hasher.combine(file)
    }
}

/// The files of a version in the folders they stand in, each opening on a page of its own.
struct OutputFileList: View {
    let model: OutputItemModel
    let version: OutputVersion
    let open: (Int) -> Void

    var body: some View {
        PageList {
            ForEach(OutputFolder.folders(version.files)) { folder in
                PageGroup(folder.path.isEmpty ? nil : folder.path) {
                    ForEach(folder.files, id: \.self) { index in row(version.files[index], index: index) }
                }
            }
        }
    }

    private func row(_ file: OutputFile, index: Int) -> some View {
        Button {
            open(index)
        } label: {
            PageRow(title: file.shortName) {
                FileIcon(path: file.name, size: 16).frame(width: PageMetrics.glyph)
            } trailing: {
                HStack(spacing: MobileSpacing.small) {
                    Text(Format.bytes(file.bytes)).font(.footnote).monospacedDigit()
                    PageChevron()
                }
            }
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("output.file.\(index)")
        .contextMenu {
            Button(String(localized: "Open"), lucideIcon: "eye") { open(index) }
            OutputFileShare(model: model, version: version, file: index)
        }
    }
}

/// A folder of a version with the places of its files. The files at the top come first, then each folder by name.
struct OutputFolder: Equatable, Identifiable {
    let path: String
    let files: [Int]
    var id: String { path }

    static func folders(_ files: [OutputFile]) -> [OutputFolder] {
        let places = Dictionary(grouping: files.indices) { index in
            files[index].name.split(separator: "/").dropLast().joined(separator: "/")
        }
        return places.map { OutputFolder(path: $0.key, files: $0.value) }
            .sorted {
                $0.path.isEmpty != $1.path.isEmpty
                    ? $0.path.isEmpty : $0.path.localizedStandardCompare($1.path) == .orderedAscending
            }
    }
}

/// The files of a version that opens on its first one.
struct OutputFilesPage: View {
    let model: OutputItemModel
    let version: OutputVersion
    @State private var opened: OutputFilePlace?

    var body: some View {
        OutputFileList(model: model, version: version) { opened = OutputFilePlace(version: version, file: $0) }
            .navigationTitle(String(localized: "Files"))
            .navigationSubtitle(Text(verbatim: model.title ?? ""))
            .navigationBarTitleDisplayMode(.inline)
            .navigationDestination(item: $opened) { OutputFilePage(model: model, place: $0) }
    }
}

struct OutputFilePage: View {
    let model: OutputItemModel
    let place: OutputFilePlace

    var body: some View {
        let file = place.version.files[place.file]
        OutputFileBody(model: model, version: place.version, index: place.file, title: file.shortName)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .modifier(MobilePageSurface())
            .pageBottomBar {
                OutputFileShare(model: model, version: place.version, file: place.file)
                Spacer(minLength: 0)
            }
            .navigationTitle(Text(verbatim: file.shortName))
            .navigationSubtitle(Text(verbatim: model.title ?? ""))
            .navigationBarTitleDisplayMode(.inline)
    }
}

/// Share for one file, which has Save to Files. Nothing for one the machine does not hand over whole.
struct OutputFileShare: View {
    let model: OutputItemModel
    let version: OutputVersion
    let file: Int

    var body: some View {
        let entry = version.files[file]
        if entry.readable {
            FileShareLink(name: OutputFiles.safeName(entry.shortName), mime: entry.mime) { [model, version, file] in
                try await model.read(version, file: file)
            }
        }
    }
}

/// One file of a version, drawn by what it is with the views of a project's files.
struct OutputFileBody: View {
    let model: OutputItemModel
    let version: OutputVersion
    let index: Int
    let title: String

    private var file: OutputFile { version.files[index] }

    var body: some View {
        switch OutputFileView(file) {
        case .page: OutputPageBody(model: model, version: version, index: index, title: title)
        case .video, .audio: OutputMediaBody(model: model, version: version, index: index)
        case .code where file.bytes > largeTextMaxBytes: OutputNoPreview(file: file)
        case .none: OutputNoPreview(file: file)
        case let view where file.readable: OutputReadBody(model: model, version: version, index: index, view: view)
        default: OutputNoPreview(file: file)
        }
    }
}

private struct OutputNoPreview: View {
    let file: OutputFile
    var reason: String?

    var body: some View {
        ContentUnavailableView {
            Label {
                Text(verbatim: file.shortName)
            } icon: {
                Image(lucide: FileKinds.icon(name: file.shortName), size: 48)
            }
        } description: {
            Text(verbatim: "\(reason ?? String(localized: "No preview."))\n\(Format.bytes(file.bytes))")
            if !file.readable { Text("Too large for this phone") }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

/// A page in the same sandboxed web view a chat draws a visual in, never as a file the system opens.
private struct OutputPageBody: View {
    let model: OutputItemModel
    let version: OutputVersion
    let index: Int
    let title: String
    @State private var failed = false

    var body: some View {
        ChatVisualContent(
            visual: ChatVisual(id: "output-\(version.id)-\(index)", title: title, at: version.created), failed: $failed,
            read: { [model, version, index] in try await model.read(version, file: index) }, fill: true)
    }
}

/// A file read whole before it draws.
private struct OutputReadBody: View {
    private enum Shown {
        case text(String)
        case svg(Data)
        case image(FileImage)
        case pdf(PDFDocument)
        case model(FileModel)
        case unreadable
    }

    let model: OutputItemModel
    let version: OutputVersion
    let index: Int
    let view: OutputFileView
    @State private var shown: Shown?
    @State private var failed = false
    @State private var page = 1

    private var file: OutputFile { version.files[index] }

    var body: some View {
        Group {
            switch shown {
            case .text(let text): textBody(text)
            case .svg(let data): SafeSVGPreview(data: data).padding(PageMetrics.margin)
            case .image(let image): FileImageView(image: image.image, name: file.shortName)
            case .pdf(let document): FilePDFView(document: document, page: $page)
            case .model(let scene):
                FileModelView(model: scene, name: file.shortName) { shown = .unreadable }
            case .unreadable: OutputNoPreview(file: file)
            case nil where failed:
                ContentUnavailableView {
                    Label(String(localized: "Could not read this file"), lucideIcon: "circle-alert", iconSize: 48)
                } actions: {
                    Button("Try again") { Task { await read() } }
                }
            case nil: MobileLoadingRow(String(localized: "Loading"))
            }
        }
        .task { await read() }
    }

    private func textBody(_ text: String) -> some View {
        ScrollView {
            Group {
                if view == .markdown {
                    MarkdownMessage(text: text)
                } else {
                    CodeMessage(text: text, language: FileKinds.codeLanguage(name: file.shortName))
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, PageMetrics.margin).padding(.vertical, 12)
        }
    }

    private func read() async {
        guard shown == nil else { return }
        failed = false
        do {
            let data = try await model.read(version, file: index)
            let next = await open(data)
            try Task.checkCancellation()
            shown = next
        } catch is CancellationError {
        } catch {
            failed = true
        }
    }

    private func open(_ data: Data) async -> Shown {
        switch view {
        case .image where file.mime == "image/svg+xml":
            return .svg(data)
        case .image:
            let image = await Task.detached(priority: .userInitiated) { FileImage.decode(data) }.value
            return image.map(Shown.image) ?? .unreadable
        case .pdf:
            return PDFDocument(data: data).map(Shown.pdf) ?? .unreadable
        case .model:
            return await FileModel.open(data, mime: file.mime).map(Shown.model) ?? .unreadable
        default:
            return .text(String(decoding: data, as: UTF8.self))
        }
    }
}

/// Video and sound in the ranges the player asks for, so a recording of any size starts at once.
private struct OutputMediaBody: View {
    let model: OutputItemModel
    let version: OutputVersion
    let index: Int
    // The player's asset holds its loader weakly, so the page keeps it.
    @State private var loader: MachineMediaLoader?
    @State private var player: AVPlayer?
    @State private var audio: FileAudioInfo?
    @State private var problem: String?
    @State private var fullScreen = false

    private var file: OutputFile { version.files[index] }

    var body: some View {
        Group {
            if let player {
                if let audio {
                    FileAudioPlayer(player: player, name: file.shortName, info: audio)
                } else {
                    FilePlayerView(player: player, fullScreen: $fullScreen)
                }
            } else if let problem {
                OutputNoPreview(file: file, reason: problem)
            } else {
                MobileLoadingRow(String(localized: "Loading"))
            }
        }
        .task { await start() }
        .onDisappear { if !fullScreen { player?.pause() } }
    }

    private func start() async {
        guard player == nil else { return }
        problem = nil
        let sound = OutputFileView(file) == .audio
        let loader = MachineMediaLoader(
            client: model.client, resource: version.resource(of: model.artifactID, file: index), name: file.shortName)
        self.loader = loader
        let asset = loader.asset()
        do {
            let (playable, duration) = try await asset.load(.isPlayable, .duration)
            guard playable else {
                problem = String(localized: "This device cannot play this file.")
                return
            }
            if sound { audio = await FileAudioInfo.load(from: asset, duration: duration) }
            try Task.checkCancellation()
            // Sound through the silent switch, except while Voice holds the audio, whose microphone this would turn off.
            if AudioSessionController.shared.owner == nil {
                try? AVAudioSession.sharedInstance().setCategory(.playback, mode: sound ? .default : .moviePlayback)
            }
            player = AVPlayer(playerItem: AVPlayerItem(asset: asset))
        } catch {
            loader.cancel()
            if !Task.isCancelled { problem = (loader.failure ?? error).localizedDescription }
        }
    }
}
