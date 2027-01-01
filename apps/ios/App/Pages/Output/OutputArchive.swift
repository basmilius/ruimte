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

    /// Has `download` write the files one by one into a folder and lets the system zip that folder.
    @MainActor static func write(
        _ version: OutputVersion, name: String, download: @escaping @MainActor (Int, URL) async throws -> Void
    ) async throws -> URL {
        try await OutputExport.make("\(version.id)/\(name)") { work in
            let files = FileManager.default
            let folder = work.appending(path: (name as NSString).deletingPathExtension, directoryHint: .isDirectory)
            try files.createDirectory(at: folder, withIntermediateDirectories: true)
            for (index, place) in OutputFiles.places(version.files).enumerated() {
                let url = folder.appending(path: place)
                try files.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
                try await download(index, url)
                try Task.checkCancellation()
            }
            let target = work.appending(path: name)
            try await Task.detached(priority: .userInitiated) { try zip(folder, to: target) }.value
            try? files.removeItem(at: folder)
            return target
        }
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

/// One file too large to hold in memory, for the share sheet.
struct OutputLargeFile: Transferable {
    let name: String
    let file: @Sendable @MainActor () async throws -> URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .data) { SentTransferredFile(try await $0.file()) }
            .suggestedFileName { $0.name }
    }

    @MainActor static func write(
        _ version: OutputVersion, file: Int, name: String, download: @escaping @MainActor (URL) async throws -> Void
    ) async throws -> URL {
        try await OutputExport.make("\(version.id)/\(file)") { work in
            let target = work.appending(path: name)
            try await download(target)
            return target
        }
    }
}

/// The files a share makes on the phone. The share sheet asks for one several times, so what it makes is made once and
/// handed to everyone who asks.
@MainActor enum OutputExport {
    static let home = FileManager.default.temporaryDirectory
        .appending(path: "ruimte-output-share", directoryHint: .isDirectory)
    /// Nothing says when the app a file went to is done with it, so a finished one stays this long.
    private static let kept: TimeInterval = 3_600
    private static var making: [String: Making] = [:]
    private static var made: [String: URL] = [:]
    /// The folders of what is being made now, maybe for another window of the iPad.
    private static var busy = Set<String>()

    @MainActor private final class Making {
        let task: Task<URL, any Error>
        var waiting = 0

        init(task: Task<URL, any Error>) { self.task = task }
    }

    /// `key` says what is made. It stops once everyone who asked for it is gone.
    static func make(
        _ key: String, now: Date = .now, _ build: @escaping @MainActor (URL) async throws -> URL
    ) async throws -> URL {
        sweep(now: now)
        if let url = made[key], FileManager.default.fileExists(atPath: url.path(percentEncoded: false)) { return url }
        let current = making[key] ?? start(key, build)
        current.waiting += 1
        return try await withTaskCancellationHandler {
            let url = try await current.task.value
            try Task.checkCancellation()
            return url
        } onCancel: {
            Task { @MainActor in
                current.waiting -= 1
                guard current.waiting == 0 else { return }
                current.task.cancel()
                if making[key] === current { making[key] = nil }
            }
        }
    }

    private static func start(_ key: String, _ build: @escaping @MainActor (URL) async throws -> URL) -> Making {
        let id = UUID().uuidString
        let work = home.appending(path: id, directoryHint: .isDirectory)
        busy.insert(id)
        let current = Making(
            task: Task {
                defer { busy.remove(id) }
                do {
                    try FileManager.default.createDirectory(at: work, withIntermediateDirectories: true)
                    let url = try await build(work)
                    try Task.checkCancellation()
                    made[key] = url
                    making[key] = nil
                    return url
                } catch {
                    try? FileManager.default.removeItem(at: work)
                    // One that was cancelled left already, and its place may be another's.
                    if !Task.isCancelled { making[key] = nil }
                    throw error
                }
            })
        making[key] = current
        return current
    }

    private static func sweep(now: Date) {
        let files = FileManager.default
        let folders =
            (try? files.contentsOfDirectory(at: home, includingPropertiesForKeys: [.contentModificationDateKey])) ?? []
        for folder in folders where !busy.contains(folder.lastPathComponent) {
            let changed = try? folder.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate
            if now.timeIntervalSince(changed ?? .distantPast) > kept { try? files.removeItem(at: folder) }
        }
        made = made.filter { files.fileExists(atPath: $0.value.path(percentEncoded: false)) }
    }
}
