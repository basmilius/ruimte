import Foundation
import RuimteShared
import UniformTypeIdentifiers

enum ShareProblem: Error, Equatable {
    case unreadable
    case folder
    case empty
    case tooLarge

    init(_ error: any Error) {
        switch error as? ShareStoreError {
        case .notAFile: self = .folder
        case .empty: self = .empty
        case .tooLarge: self = .tooLarge
        case nil: self = error as? ShareProblem ?? .unreadable
        }
    }

    var message: String {
        switch self {
        case .unreadable: String(localized: "This item cannot be shared.")
        case .folder: String(localized: "Folders cannot be shared.")
        case .empty: String(localized: "This file is empty.")
        case .tooLarge: String(localized: "Files must be at most 10 MiB.")
        }
    }
}

/// Reads one shared item. A file goes from disk to disk while the system still holds it, never through memory.
struct ShareReader {
    enum Item: Sendable {
        case file(SharedFile)
        case text(String)
    }

    let store: ShareStore
    let share: UUID

    @MainActor func read(_ provider: NSItemProvider) async throws -> Item {
        guard let type = SharedItemType(offering: provider.registeredTypeIdentifiers) else {
            throw ShareProblem.unreadable
        }
        let name = provider.suggestedName
        switch type {
        case .link: return .text(try await address(provider).absoluteString)
        case .fileAddress:
            let url = try await address(provider)
            let access = url.startAccessingSecurityScopedResource()
            defer { if access { url.stopAccessingSecurityScopedResource() } }
            return .file(try copy(url, name: name, type: UTType(filenameExtension: url.pathExtension)))
        case .file(let identifier):
            return try await representation(provider, identifier) { url in
                .file(try copy(url, name: name, type: UTType(identifier)))
            }
        case .text(let identifier):
            return try await representation(provider, identifier) { url in
                let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
                guard size <= MessageLimits.inlineTextBytes else {
                    return .file(try copy(url, name: String(localized: "Shared text"), type: .utf8PlainText))
                }
                var encoding = String.Encoding.utf8
                return .text(
                    try (try? String(contentsOf: url, encoding: .utf8))
                        ?? String(contentsOf: url, usedEncoding: &encoding))
            }
        }
    }

    private func copy(_ url: URL, name: String?, type: UTType?) throws -> SharedFile {
        var name = name ?? url.lastPathComponent
        if (name as NSString).pathExtension.isEmpty {
            let suffix = url.pathExtension.isEmpty ? type?.preferredFilenameExtension : url.pathExtension
            if let suffix { name += "." + suffix }
        }
        return try store.add(
            url, name: name, mime: type?.preferredMIMEType ?? "application/octet-stream", to: share)
    }

    @MainActor private func address(_ provider: NSItemProvider) async throws -> URL {
        try await withCheckedThrowingContinuation { continuation in
            _ = provider.loadObject(ofClass: URL.self) { url, error in
                if let url {
                    continuation.resume(returning: url)
                } else {
                    continuation.resume(throwing: error ?? ShareProblem.unreadable)
                }
            }
        }
    }

    /// The system removes its file once the callback returns, so `take` does all its work in there.
    @MainActor private func representation(
        _ provider: NSItemProvider, _ identifier: String, _ take: @escaping @Sendable (URL) throws -> Item
    ) async throws -> Item {
        try await withCheckedThrowingContinuation { continuation in
            _ = provider.loadFileRepresentation(forTypeIdentifier: identifier) { url, error in
                continuation.resume(
                    with: Result {
                        guard let url else { throw error ?? ShareProblem.unreadable }
                        return try take(url)
                    })
            }
        }
    }
}
