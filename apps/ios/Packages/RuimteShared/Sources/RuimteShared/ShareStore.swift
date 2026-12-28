import Foundation
import RuimtePulsar

public struct SharedFile: Codable, Sendable, Equatable, Identifiable {
    public let id: UUID
    public let name: String
    public let mime: String
    public let size: Int
}

/// What a person shared into a chat, waiting for the app to put it in that chat's draft.
public struct SharedContent: Codable, Sendable, Equatable, Identifiable {
    public let id: UUID
    public let machineID: String
    public let chatID: String
    public let text: String
    public let files: [SharedFile]
    public let createdAt: Date

    public init(
        id: UUID, machineID: String, chatID: String, text: String, files: [SharedFile] = [], createdAt: Date = .now
    ) {
        self.id = id
        self.machineID = machineID
        self.chatID = chatID
        self.text = text
        self.files = files
        self.createdAt = createdAt
    }
}

public enum ShareStoreError: Error, Equatable {
    case notAFile
    case empty
    case tooLarge
}

/// The shared content between the share extension, which writes it, and the app, which takes it out. Each share has a
/// folder of its own, written under a name the app skips and renamed once it is whole.
public struct ShareStore: Sendable {
    public static let keptFor: TimeInterval = 7 * 24 * 60 * 60
    /// A share still being written after this was left by an extension the system ended.
    static let writtenWithin: TimeInterval = 60 * 60
    private static let writing = "writing-"
    private static let manifest = "share.json"

    private let directory: URL

    public init(directory: URL) { self.directory = directory }

    /// Nil in a build without the app group.
    public init?() {
        guard
            let group = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: SharedPushStore.group)
        else { return nil }
        self.init(directory: group.appendingPathComponent("Shares", isDirectory: true))
    }

    /// Copies a file into a share that is being written. A copy on the same volume shares its blocks, so even a large
    /// file never passes through the memory of the extension.
    public func add(_ source: URL, name: String, mime: String, to share: UUID) throws -> SharedFile {
        let values = try source.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
        guard values.isRegularFile == true, let size = values.fileSize else { throw ShareStoreError.notAFile }
        guard size > 0 else { throw ShareStoreError.empty }
        guard size <= MessageLimits.bytes else { throw ShareStoreError.tooLarge }
        let file = SharedFile(id: UUID(), name: name, mime: mime, size: size)
        let folder = try open(share)
        let copy = folder.appendingPathComponent(file.id.uuidString)
        try FileManager.default.copyItem(at: source, to: copy)
        try protect(copy)
        return file
    }

    public func discard(_ file: SharedFile, of share: UUID) {
        try? FileManager.default.removeItem(
            at: folder(writing: share).appendingPathComponent(file.id.uuidString))
    }

    public func commit(_ content: SharedContent) throws {
        let folder = try open(content.id)
        let manifest = folder.appendingPathComponent(Self.manifest)
        try JSONEncoder().encode(content).write(to: manifest, options: .atomic)
        try protect(manifest)
        try FileManager.default.moveItem(at: folder, to: self.folder(content.id))
    }

    /// What waits, the oldest first. A share that cannot be read, as on a locked phone, is left where it is.
    public func waiting() -> [SharedContent] {
        folders().compactMap { folder in
            guard UUID(uuidString: folder.lastPathComponent) != nil,
                let data = try? Data(contentsOf: folder.appendingPathComponent(Self.manifest))
            else { return nil }
            return try? JSONDecoder().decode(SharedContent.self, from: data)
        }.sorted { $0.createdAt < $1.createdAt }
    }

    public func url(of file: SharedFile, in share: UUID) -> URL {
        folder(share).appendingPathComponent(file.id.uuidString)
    }

    public func remove(_ share: UUID) throws {
        let folder = folder(share)
        guard FileManager.default.fileExists(atPath: folder.path) else { return }
        try FileManager.default.removeItem(at: folder)
    }

    public func cancel(_ share: UUID) { try? FileManager.default.removeItem(at: folder(writing: share)) }

    /// Removes what no one came back for.
    public func sweep(now: Date = .now) {
        for folder in folders() {
            guard let created = try? folder.resourceValues(forKeys: [.creationDateKey]).creationDate else { continue }
            let limit = folder.lastPathComponent.hasPrefix(Self.writing) ? Self.writtenWithin : Self.keptFor
            if now.timeIntervalSince(created) > limit { try? FileManager.default.removeItem(at: folder) }
        }
    }

    /// Leaves out the machines that are gone. Without any, as after a sign-out, everything goes, also what cannot be
    /// read now.
    public func keep(machineIDs: Set<String>) {
        guard !machineIDs.isEmpty else {
            try? FileManager.default.removeItem(at: directory)
            return
        }
        for share in waiting() where !machineIDs.contains(share.machineID) { try? remove(share.id) }
    }

    private func folders() -> [URL] {
        (try? FileManager.default.contentsOfDirectory(
            at: directory, includingPropertiesForKeys: [.creationDateKey])) ?? []
    }

    private func folder(_ share: UUID) -> URL {
        directory.appendingPathComponent(share.uuidString, isDirectory: true)
    }

    private func folder(writing share: UUID) -> URL {
        directory.appendingPathComponent(Self.writing + share.uuidString, isDirectory: true)
    }

    private func open(_ share: UUID) throws -> URL {
        let folder = folder(writing: share)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        var root = directory
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try root.setResourceValues(values)
        return folder
    }

    /// Unreadable while the phone is locked, yet a copy that started before the lock can finish.
    private func protect(_ file: URL) throws {
        #if os(iOS)
            try FileManager.default.setAttributes(
                [.protectionKey: FileProtectionType.completeUnlessOpen], ofItemAtPath: file.path)
        #endif
    }
}
