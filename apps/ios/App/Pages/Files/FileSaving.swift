import CoreTransferable
import Observation
import Photos
import RuimtePulsar
import RuimteTransport
import SwiftUI
import UniformTypeIdentifiers

/// Where a picture or video of the machine goes on the phone. A port, so a test needs no photo library.
protocol PhotoLibraryAdding: Sendable {
    /// Whether the app may add to the library, asking the person the first time.
    func mayAdd() async -> Bool
    func add(_ data: Data, name: String, video: Bool) async throws
}

/// The photo library of the phone. It only adds, so iOS never asks to let the app see what is in it.
struct SystemPhotoLibrary: PhotoLibraryAdding {
    func mayAdd() async -> Bool {
        let status = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
        return status == .authorized || status == .limited
    }

    /// The file's own bytes, so the library gets the whole picture with its metadata and not the one on screen, which
    /// may be smaller.
    func add(_ data: Data, name: String, video: Bool) async throws {
        guard video else {
            return try await create(name: name) { $0.addResource(with: .photo, data: data, options: $1) }
        }
        // Photos refuses a video handed over as bytes (PHPhotosError 3300) and takes the same one from a file.
        let file = FileManager.default.temporaryDirectory
            .appending(path: UUID().uuidString)
            .appendingPathExtension((name as NSString).pathExtension)
        defer { try? FileManager.default.removeItem(at: file) }
        try data.write(to: file)
        try await create(name: name) { $0.addResource(with: .video, fileURL: file, options: $1) }
    }

    private func create(
        name: String, resource: @escaping @Sendable (PHAssetCreationRequest, PHAssetResourceCreationOptions) -> Void
    ) async throws {
        // Photos runs the block on a queue of its own, so it must not inherit an actor.
        try await PHPhotoLibrary.shared().performChanges { @Sendable in
            let options = PHAssetResourceCreationOptions()
            options.originalFilename = name
            resource(PHAssetCreationRequest.forAsset(), options)
        }
    }
}

/// Saves one file of the machine to the phone's photo library.
@MainActor @Observable final class FilePhotosModel {
    private(set) var saving = false
    private let library: any PhotoLibraryAdding

    init(library: any PhotoLibraryAdding = SystemPhotoLibrary()) { self.library = library }

    struct Outcome: Equatable {
        let saved: Bool
        let note: String
    }

    /// Nil while an earlier save still runs. Permission goes first, so a refusal costs no download.
    func save(client: any MachineRequesting, path: String, mime: String) async -> Outcome? {
        guard !saving else { return nil }
        saving = true
        defer { saving = false }
        guard await library.mayAdd() else {
            return Outcome(
                saved: false,
                note: String(localized: "Ruimte may not add to Photos. Allow it in Settings to save this file."))
        }
        let data: Data
        do {
            data = try await client.readResource(.object(["kind": .string("file"), "path": .string(path)])).data
        } catch {
            return Outcome(saved: false, note: error.localizedDescription)
        }
        do {
            try await library.add(
                data, name: MachinePath(inferring: path).name(path), video: mime.hasPrefix("video/"))
            return Outcome(saved: true, note: String(localized: "Saved to Photos."))
        } catch {
            // What Photos throws is a bare error code.
            return Outcome(saved: false, note: String(localized: "Photos could not save this file. Try Share instead."))
        }
    }
}

/// A file of the machine for the share sheet, read only once the person picks where it goes.
struct MachineSharedFile: Transferable {
    let name: String
    let data: @Sendable @MainActor () async throws -> Data

    static var transferRepresentation: some TransferRepresentation {
        DataRepresentation(exportedContentType: .data) { try await $0.data() }
            .suggestedFileName { $0.name }
    }
}

/// Share for a file of the machine. A picture goes as a picture, so the apps that take one are in the sheet.
struct FileShareLink: View {
    let name: String
    let mime: String
    let data: @Sendable @MainActor () async throws -> Data

    var body: some View {
        if FileKinds.photosTakes(mime: mime), mime.hasPrefix("image/") {
            ShareLink(
                item: ChatImageFile(name: name, type: UTType(mimeType: mime), data: data), preview: SharePreview(name)
            ) { label }
        } else {
            ShareLink(item: MachineSharedFile(name: name, data: data), preview: SharePreview(name)) { label }
        }
    }

    private var label: some View { Label(String(localized: "Share"), lucideIcon: "share") }
}
