import CryptoKit
import Foundation
import OSLog
import RuimteTransport
import UIKit

/// What a person changed on this phone that their machine does not hold yet, one file per entry in a folder per
/// machine. Reads and writes run in the order they were asked for, off the main actor.
final class UnsavedWork: Sendable {
    enum Area: String, Sendable { case project, file, note }

    struct Place: Hashable, Sendable {
        let machineID: String
        let area: Area
        let key: String
        /// Tells the entries under one key apart, as two open copies of a project each keep their own.
        var part = ""
    }

    struct Entry<Value: Sendable>: Sendable {
        let part: String
        let value: Value
    }

    static let shared = UnsavedWork()
    private static let log = Logger(subsystem: "app.ruimte.mobile", category: "unsaved-work")

    private let root: URL
    private let queue = DispatchQueue(label: "app.ruimte.mobile.unsaved-work", qos: .userInitiated)
    /// Machines that left this phone. A page still closing, or a save the leaving cut off, writes nothing for one; a page
    /// that opens on it again reads first, which takes it back.
    @MainActor private var forgotten: Set<String> = []

    init(root: URL = URL.applicationSupportDirectory.appending(path: "UnsavedWork", directoryHint: .isDirectory)) {
        self.root = root
    }

    @MainActor func write(_ value: some Encodable & Sendable, to place: Place) {
        guard !forgotten.contains(place.machineID) else { return }
        let file = file(place)
        enqueue {
            do {
                try FileManager.default.createDirectory(
                    at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
                try JSONEncoder().encode(value).write(to: file, options: .atomic)
            } catch {
                Self.log.error("Could not keep unsaved work: \(error.localizedDescription, privacy: .public)")
            }
        }
    }

    @MainActor func remove(_ place: Place) {
        let file = file(place)
        enqueue { try? FileManager.default.removeItem(at: file) }
    }

    /// Everything kept for a machine that left this phone.
    @MainActor func forget(machineID: String) {
        forgotten.insert(machineID)
        let folder = folder(machineID)
        enqueue { try? FileManager.default.removeItem(at: folder) }
    }

    @MainActor func read<Value: Decodable & Sendable>(
        _ place: Place, as type: Value.Type = Value.self
    ) async -> Value? {
        forgotten.remove(place.machineID)
        let file = file(place)
        return await withCheckedContinuation { continuation in
            queue.async { continuation.resume(returning: Self.decode(file)) }
        }
    }

    /// Every entry of one key, whichever part it was kept under.
    @MainActor func entries<Value: Decodable & Sendable>(
        machineID: String, area: Area, key: String, as type: Value.Type = Value.self
    ) async -> [Entry<Value>] {
        forgotten.remove(machineID)
        let folder = folder(machineID)
        let prefix = Self.name(area, key) + "."
        return await withCheckedContinuation { continuation in
            queue.async {
                let names = ((try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? []).sorted()
                continuation.resume(
                    returning: names.filter { $0.hasPrefix(prefix) && $0.hasSuffix(".json") }.compactMap { name in
                        Self.decode(folder.appending(path: name)).map {
                            Entry(part: String(name.dropFirst(prefix.count).dropLast(".json".count)), value: $0)
                        }
                    })
            }
        }
    }

    /// The app may be on its way to the background, so iOS is asked to let the write finish.
    @MainActor private func enqueue(_ work: @escaping @Sendable () -> Void) {
        let background = BackgroundTaskLease(name: "Ruimte unsaved work")
        queue.async {
            work()
            Task { @MainActor in background.end() }
        }
    }

    private static func decode<Value: Decodable>(_ file: URL) -> Value? {
        guard let data = try? Data(contentsOf: file) else { return nil }
        do {
            return try JSONDecoder().decode(Value.self, from: data)
        } catch {
            log.error("Could not read unsaved work: \(error.localizedDescription, privacy: .public)")
            return nil
        }
    }

    private func folder(_ machineID: String) -> URL {
        root.appending(path: Self.hash(machineID), directoryHint: .isDirectory)
    }

    private func file(_ place: Place) -> URL {
        folder(place.machineID).appending(path: "\(Self.name(place.area, place.key)).\(place.part).json")
    }

    private static func name(_ area: Area, _ key: String) -> String { "\(area.rawValue)-\(hash(key))" }

    private static func hash(_ text: String) -> String {
        SHA256.hash(data: Data(text.utf8)).map { String(format: "%02x", $0) }.joined()
    }
}

/// Time iOS gives the app to finish something on its way to the background, until `end`.
@MainActor final class BackgroundTaskLease {
    private var identifier = UIBackgroundTaskIdentifier.invalid

    var isGranted: Bool { identifier != .invalid }

    init(name: String, expired: @escaping @MainActor () -> Void = {}) {
        identifier = UIApplication.shared.beginBackgroundTask(withName: name) { [weak self] in
            // iOS may end an app whose task still runs once this handler returned.
            MainActor.assumeIsolated {
                expired()
                self?.end()
            }
        }
    }

    func end() {
        guard identifier != .invalid else { return }
        UIApplication.shared.endBackgroundTask(identifier)
        identifier = .invalid
    }
}

/// Text a person is editing and what it started from. `mtime` is the version of a file that was read.
struct TextDraft: Codable, Equatable, Sendable {
    var text: String
    var original: String
    var mtime: Double?
}

/// Keeps the text of one editor on disk while it is not saved, so it is there again when the page comes back.
@MainActor final class TextDraftKeeper {
    private let store: UnsavedWork
    private let scheduler: any TransportScheduling
    private var place: UnsavedWork.Place?
    private var waiting: TextDraft?
    private var cancelWrite: (() -> Void)?

    init(store: UnsavedWork = .shared, scheduler: any TransportScheduling = TaskTransportScheduler()) {
        self.store = store
        self.scheduler = scheduler
    }

    /// Reads what was kept for this place. Nothing is written before that, so a page that goes at once leaves it alone.
    func restore(_ place: UnsavedWork.Place) async -> TextDraft? {
        let draft = await store.read(place, as: TextDraft.self)
        self.place = place
        return draft
    }

    /// Keeps the draft a moment later, so a burst of typing is one write; nil forgets it.
    func changed(_ draft: TextDraft?) {
        waiting = draft
        guard cancelWrite == nil else { return }
        cancelWrite = scheduler.after(milliseconds: 400) { [weak self] in
            guard let self else { return }
            keep(waiting)
        }
    }

    func keep(_ draft: TextDraft?) {
        cancelWrite?()
        cancelWrite = nil
        waiting = nil
        guard let place else { return }
        if let draft {
            store.write(draft, to: place)
        } else {
            store.remove(place)
        }
    }
}
