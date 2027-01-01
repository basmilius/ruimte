import CoreTransferable
import Foundation
import RuimtePulsar
import UniformTypeIdentifiers

/// Every file of a version as one zip for the share sheet, made only once the person picks where it goes.
struct OutputArchive: Transferable {
    let name: String
    let file: @Sendable @MainActor () async throws -> URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .zip) { SentTransferredFile(try await $0.file()) }
            .suggestedFileName { $0.name }
    }

    private static let home = FileManager.default.temporaryDirectory
        .appending(path: "ruimte-output-zip", directoryHint: .isDirectory)

    /// Reads the files one by one into a folder and lets the system zip that folder. The zip stays until the next one,
    /// since nothing says when the app it went to is done with it.
    @MainActor static func write(
        _ version: OutputVersion, name: String, read: @MainActor (Int) async throws -> Data
    ) async throws -> URL {
        let files = FileManager.default
        try? files.removeItem(at: home)
        let work = home.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        let folder = work.appending(path: (name as NSString).deletingPathExtension, directoryHint: .isDirectory)
        try files.createDirectory(at: folder, withIntermediateDirectories: true)
        for (index, place) in OutputFiles.places(version.files).enumerated() {
            let url = folder.appending(path: place)
            try files.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try await read(index).write(to: url, options: .completeFileProtection)
            try Task.checkCancellation()
        }
        let target = work.appending(path: name)
        try await Task.detached(priority: .userInitiated) { try zip(folder, to: target) }.value
        try? files.removeItem(at: folder)
        return target
    }

    /// The system zips a folder a reader asks to upload, and drops its copy when the reader returns.
    private nonisolated static func zip(_ folder: URL, to target: URL) throws {
        var refused: NSError?
        var moved: Result<Void, any Error> = .success(())
        NSFileCoordinator().coordinate(readingItemAt: folder, options: .forUploading, error: &refused) { zipped in
            moved = Result { try FileManager.default.copyItem(at: zipped, to: target) }
        }
        if let refused { throw refused }
        try moved.get()
    }
}
