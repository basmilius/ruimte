import CryptoKit
import Foundation
import Observation
import RuimtePulsar
import RuimteShared
import Synchronization

/// A view, node or chat picked with `#`, under the name the text spells it by, which a rename leaves alone.
struct ChatDraftReference: Codable, Equatable, Identifiable, Sendable {
    let id: String
    let title: String
}

struct ChatUploadDescriptor: Codable, Equatable, Identifiable, Sendable {
    let id: UUID
    let name: String
    let mime: String
    let size: Int
}

struct ChatUpload: Identifiable, Equatable, Sendable {
    let descriptor: ChatUploadDescriptor
    let url: URL
    var id: UUID { descriptor.id }
    var name: String { descriptor.name }
    var mime: String { descriptor.mime }
    var size: Int { descriptor.size }
}

struct ChatDraftRecord: Codable, Equatable, Sendable {
    var version = 1
    var text = ""
    var mentions: [String] = []
    var skills: [String] = []
    var chats: [ChatDraftReference] = []
    var uploads: [ChatUploadDescriptor] = []
    var caret = 0
    var selectedLength = 0
    var deliveryUncertain = false
    /// Views and nodes picked with `#`, apart from `chats` since every machine takes a chat. Optional, so a draft
    /// saved before it still reads.
    var references: [ChatDraftReference]?
    /// Saved with the draft, so what the composer held before an edit outlives the app.
    var editing: ChatQueueEditing?
    /// Where the text names an attached file. Optional, so a draft saved before it still reads.
    var imageRefs: [ChatDraftImageRef]?
    /// The shares this draft took in, saved with what they added, so one the app could not clear away in time is not
    /// added again. Optional, so a draft saved before it still reads.
    var shares: [UUID]?
    /// The message on its way to the machine, kept apart from what is typed after it, so an app that ends meanwhile
    /// loses neither. A list, since a record cannot hold a record by value; it holds one at most.
    var leaving: [ChatDraftRecord]?
    /// The one question the whole text answers, which stands apart from it and only another device puts there.
    var quote: String?
    /// The reply the quote was taken from.
    var quoteSource: String?
    /// What the machine keeps of this draft, as this composer last read or saved it.
    var base: ChatDraftBase?
    /// The questions that stand in the text, each with its answer under it. In a queued message they are places in its
    /// Markdown. Optional, so a draft saved before it still reads.
    var quotes: [ChatQuote]?

    /// Whether it holds a message that did not go out, also one an app that ended was still sending.
    var holdsMessage: Bool {
        !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !uploads.isEmpty || leaving?.isEmpty == false
            || quote?.isEmpty == false
    }
}

/// The save of the machine a composer was last the same as. A draft that differs from it was changed here since.
struct ChatDraftBase: Codable, Equatable, Sendable {
    let rev: Int64
    let draft: DraftContent?
}

/// A queued message the composer holds while a person edits it where it stands, and what the composer held before,
/// which comes back once the edit is saved or canceled. A class, since a record cannot hold a record by value.
final class ChatQueueEditing: Codable, Equatable, Sendable {
    let messageID: String
    let before: ChatDraftRecord

    init(messageID: String, before: ChatDraftRecord) {
        self.messageID = messageID
        self.before = before
    }

    static func == (lhs: ChatQueueEditing, rhs: ChatQueueEditing) -> Bool {
        lhs.messageID == rhs.messageID && lhs.before == rhs.before
    }
}

actor ChatDraftFiles {
    nonisolated let directory: URL
    private var savedRevision = -1
    /// Files on disk that no saved draft holds yet, which a save leaves alone.
    private nonisolated let staged = Mutex<Set<UUID>>([])
    private var held: Set<UUID> = []

    init(machineID: String, chatID: String, root: URL? = nil) {
        let base =
            root
            ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("ChatDrafts", isDirectory: true)
        let key = SHA256.hash(data: Data("\(machineID)\u{0}\(chatID)".utf8))
            .map { String(format: "%02x", $0) }.joined()
        directory = base.appendingPathComponent(key, isDirectory: true)
    }

    nonisolated func read() throws -> ChatDraftRecord? {
        let file = directory.appendingPathComponent("draft.json")
        guard FileManager.default.fileExists(atPath: file.path) else { return nil }
        let record = try JSONDecoder().decode(ChatDraftRecord.self, from: Data(contentsOf: file))
        guard record.version == 1 else {
            throw DraftFailure(String(localized: "A newer version of Ruimte saved this draft."))
        }
        return record.live
    }

    nonisolated func upload(_ descriptor: ChatUploadDescriptor) -> ChatUpload {
        let name = Self.safeName(descriptor.name)
        let url = directory.appendingPathComponent(descriptor.id.uuidString, isDirectory: true)
            .appendingPathComponent(name)
        return ChatUpload(descriptor: descriptor, url: url)
    }

    func stage(data: Data, name: String, mime: String) throws -> ChatUpload {
        guard !data.isEmpty else { throw DraftFailure(String(localized: "This file is empty.")) }
        guard data.count <= MessageLimits.bytes else {
            throw DraftFailure(String(localized: "Files must be at most 10 MiB."))
        }
        let descriptor = ChatUploadDescriptor(id: UUID(), name: Self.safeName(name), mime: mime, size: data.count)
        let file = upload(descriptor)
        try FileManager.default.createDirectory(
            at: file.url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try data.write(to: file.url, options: .atomic)
        staged.withLock { _ = $0.insert(file.id) }
        return file
    }

    /// Copies a file a person shared, which stays where it waits until the draft that holds it is saved.
    func stage(_ shared: SharedFile, at source: URL) throws -> ChatUpload {
        let file = upload(
            ChatUploadDescriptor(id: UUID(), name: Self.safeName(shared.name), mime: shared.mime, size: shared.size))
        try FileManager.default.createDirectory(
            at: file.url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try FileManager.default.copyItem(at: source, to: file.url)
        // A copy may keep the stricter class of a waiting share, and a draft is read on a locked phone too.
        try FileManager.default.setAttributes(
            [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: file.url.path)
        staged.withLock { _ = $0.insert(file.id) }
        return file
    }

    /// Copies a file of another draft at once, which the file system does without copying its bytes.
    nonisolated func copy(_ other: ChatUpload) throws -> ChatUpload {
        let file = upload(
            ChatUploadDescriptor(id: UUID(), name: other.name, mime: other.mime, size: other.size))
        // Before it is there, so a save on its way does not clear it away.
        staged.withLock { _ = $0.insert(file.id) }
        do {
            try FileManager.default.createDirectory(
                at: file.url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try FileManager.default.copyItem(at: other.url, to: file.url)
        } catch {
            staged.withLock { _ = $0.remove(file.id) }
            throw error
        }
        return file
    }

    /// `keeping` names files the draft no longer holds that stay on disk, since an undo may bring them back.
    func save(_ record: ChatDraftRecord, revision: Int, keeping: [UUID] = []) throws {
        guard revision >= savedRevision else { return }
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try JSONEncoder().encode(record.stored).write(
            to: directory.appendingPathComponent("draft.json"), options: .atomic)
        savedRevision = revision
        let leaving = record.leaving?.flatMap(\.uploads) ?? []
        held = Set((record.uploads + (record.editing?.before.uploads ?? []) + leaving).map(\.id) + keeping)
        staged.withLock { $0.subtract(held) }
        for entry in (try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil))
            ?? []
        {
            // Asked per file, since `copy` stages one at any moment, always before its folder is there.
            guard let id = UUID(uuidString: entry.lastPathComponent), !held.contains(id),
                !staged.withLock({ $0.contains(id) })
            else { continue }
            try? FileManager.default.removeItem(at: entry)
        }
    }

    func discard(_ upload: ChatUpload) {
        staged.withLock { _ = $0.remove(upload.id) }
        if !held.contains(upload.id) { try? FileManager.default.removeItem(at: upload.url.deletingLastPathComponent()) }
    }

    func preserveUnreadableDraft() throws {
        guard FileManager.default.fileExists(atPath: directory.path) else { return }
        let backup = directory.deletingLastPathComponent().appendingPathComponent(
            directory.lastPathComponent + "-recovered-" + UUID().uuidString)
        try FileManager.default.moveItem(at: directory, to: backup)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        for id in staged.withLock({ $0 }) {
            let source = backup.appendingPathComponent(id.uuidString, isDirectory: true)
            if FileManager.default.fileExists(atPath: source.path) {
                try FileManager.default.moveItem(
                    at: source, to: directory.appendingPathComponent(id.uuidString, isDirectory: true))
            }
        }
    }

    private nonisolated static func safeName(_ raw: String) -> String {
        let name = String((raw as NSString).lastPathComponent.prefix(200))
        return name.isEmpty || name == "." || name == ".." ? String(localized: "Attachment") : name
    }
}

struct DraftFailure: LocalizedError, Sendable {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}

/// The drafts of the chats open now, so a file mentioned from the files lands in the composer on screen instead of
/// under it on disk, where that composer would write over it.
@MainActor enum ChatDraftInbox {
    private final class Entry {
        weak var composition: ChatComposition?

        init(_ composition: ChatComposition) {
            self.composition = composition
        }
    }

    private static var open: [String: Entry] = [:]

    private static func key(machineID: String, chatID: String) -> String { machineID + "\u{0}" + chatID }

    static func register(_ composition: ChatComposition, machineID: String, chatID: String) {
        open = open.filter { $0.value.composition != nil }
        open[key(machineID: machineID, chatID: chatID)] = Entry(composition)
    }

    /// The chat's draft: the one on screen, or the saved one when the chat is not open. A saved one first takes what
    /// another device made of it, so what is added here goes under that.
    static func draft(machineID: String, chatID: String, root: URL? = nil) -> ChatComposition {
        let sync = DraftSync.of(machineID)
        if let shown = sync?.composition(chatID) ?? opened(machineID: machineID, chatID: chatID) { return shown }
        let saved = ChatComposition(machineID: machineID, chatID: chatID, root: root)
        sync?.show(saved)
        return saved
    }

    /// The composition of a chat that has one now.
    static func opened(machineID: String, chatID: String) -> ChatComposition? {
        open[key(machineID: machineID, chatID: chatID)]?.composition
    }

    /// The one composition of a chat, which every model of it shares. Two would each write their own version of the draft
    /// over the other, and drop its files.
    static func shared(machineID: String, chatID: String, root: URL?) -> ChatComposition {
        if let open = opened(machineID: machineID, chatID: chatID),
            open.files.directory == ChatDraftFiles(machineID: machineID, chatID: chatID, root: root).directory
        {
            return open
        }
        return ChatComposition(machineID: machineID, chatID: chatID, root: root)
    }

    static func isOpen(_ composition: ChatComposition, machineID: String, chatID: String) -> Bool {
        open[key(machineID: machineID, chatID: chatID)]?.composition === composition
    }

    /// Adds `@path` to the chat's draft.
    static func mention(_ path: String, machineID: String, chatID: String, root: URL? = nil) async {
        let composition = draft(machineID: machineID, chatID: chatID, root: root)
        composition.addMention(path)
        await composition.flush()
    }

    /// Puts a block of text in the chat's draft and returns only once it is saved. It is never sent.
    static func add(block: String, machineID: String, chatID: String, root: URL? = nil) async throws {
        try await draft(machineID: machineID, chatID: chatID, root: root).add(block: block)
    }
}

struct ChatDraftImport: Identifiable {
    let id: UUID
    let name: String
    var error: String?
    /// Where its pill goes once it is read, moved along with what is typed meanwhile.
    var place = 0
    /// It was on its way when two messages became one, so it is taken in also where that makes too many files.
    var merged = false
}

@MainActor @Observable
final class ChatComposition {
    var text: String {
        didSet {
            let hint = nextEdit
            nextEdit = nil
            if text != oldValue && (!pills.isEmpty || !quotes.isEmpty || !imports.isEmpty || removal != nil) {
                follow(ChatAttachmentText.change(from: oldValue, to: text, hint: hint))
            }
            changed()
        }
    }
    var mentions: [String] { didSet { changed() } }
    var skills: [String] { didSet { changed() } }
    var chats: [ChatDraftReference] { didSet { changed() } }
    var references: [ChatDraftReference] { didSet { changed() } }
    var uploads: [ChatUpload] {
        didSet {
            let held = Set(uploads.map(\.id))
            if pills.contains(where: { !held.contains($0.upload) }) { pills.removeAll { !held.contains($0.upload) } }
            changed()
        }
    }
    /// Where the text names its files, in reading order.
    private(set) var pills: [ChatDraftPill] { didSet { changed() } }
    var selection: NSRange { didSet { if selection != oldValue { changed() } } }
    var deliveryUncertain: Bool { didSet { changed() } }
    private(set) var editing: ChatQueueEditing? { didSet { changed() } }
    /// The message on its way to the machine, no longer in the field.
    @ObservationIgnored private var leaving: ChatDraftRecord? { didSet { changed() } }
    /// The question the whole text answers, taken over from another device and sent above the text.
    private(set) var quote: String { didSet { changed() } }
    @ObservationIgnored private(set) var quoteSource: String?
    /// The questions in the text itself, for a draft that is more than one question and its answer.
    private(set) var quotes: [ChatQuote] { didSet { if quotes != oldValue { changed() } } }
    @ObservationIgnored var base: ChatDraftBase? { didSet { if base != oldValue { changed() } } }
    var imports: [ChatDraftImport] = []
    /// Where an import went that began here and moved on with its message, for the read that still ends here.
    @ObservationIgnored private var handedOver: [UUID: ChatComposition] = [:]
    var problem: String?
    /// The files a person took out last, which an undo brings back.
    private(set) var removal: ChatDraftRemoval?
    private(set) var storageProblem: String?
    @ObservationIgnored private(set) var shares: [UUID]
    @ObservationIgnored let files: ChatDraftFiles
    @ObservationIgnored let machineID: String
    @ObservationIgnored let chatID: String
    /// The name a view, node or chat has now, for a pick another device sent without the name it was spelled with.
    @ObservationIgnored var referenceName: (String) -> String? = { _ in nil }
    /// What the machine was last told of, so a moved caret is no change. Nil until the saved draft is read.
    @ObservationIgnored private var noted: Noted?
    @ObservationIgnored private var saveTask: Task<Void, Never>?
    @ObservationIgnored private var lastPhoto: Task<Void, Never>?
    @ObservationIgnored private var revision = 0
    /// The span the next change of `text` replaces, as the text view reports it.
    @ObservationIgnored private var nextEdit: ChatTextEdit?
    @ObservationIgnored private var analyzed: (key: AnalysisKey, wire: ChatAttachmentText.Wire)?
    @ObservationIgnored private let legacyKey: String
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private var canSave = true

    init(machineID: String, chatID: String, root: URL? = nil, defaults: UserDefaults = .standard) {
        files = ChatDraftFiles(machineID: machineID, chatID: chatID, root: root)
        self.machineID = machineID
        self.chatID = chatID
        self.defaults = defaults
        legacyKey = "ruimte.chat.draft.\(chatID)"
        var record = ChatDraftRecord()
        do {
            record = try files.read() ?? ChatDraftRecord(text: defaults.string(forKey: legacyKey) ?? "")
        } catch {
            storageProblem = String(localized: "Could not restore the draft. \(error.localizedDescription)")
            canSave = false
        }
        text = record.text
        mentions = record.mentions
        skills = record.skills
        chats = record.chats
        references = record.references ?? []
        deliveryUncertain = record.deliveryUncertain
        editing = record.editing
        shares = record.shares ?? []
        uploads = record.uploads.map(files.upload)
        pills = ChatAttachmentText.valid(record.pills, in: record.text, uploads: Set(record.uploads.map(\.id)))
        selection = Self.selection(of: record)
        leaving = record.leaving?.first
        quote = record.quote ?? ""
        quoteSource = record.quoteSource
        quotes = ChatQuote.valid(record.quotes ?? [], in: record.text)
        base = record.base
        putBack()
        // A second model of an open chat reads the draft too, and may not write over the one on screen.
        saveTask?.cancel()
        if uploads.contains(where: { !FileManager.default.fileExists(atPath: $0.url.path) }) {
            problem = String(localized: "An attachment is missing. Remove it and add it again.")
        }
        noted = Noted(self)
        ChatDraftInbox.register(self, machineID: machineID, chatID: chatID)
    }

    /// A file mentioned from outside the composer, at the end of what is written so far.
    func addMention(_ path: String) {
        let token = "@\(path) "
        if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            text = token
        } else if text.hasSuffix(" ") || text.hasSuffix("\n") {
            text += token
        } else {
            text += " " + token
        }
        if !mentions.contains(path) { mentions = (mentions + [path]).sorted() }
        selection = NSRange(location: (text as NSString).length, length: 0)
    }

    /// Whether the composer holds a message nothing may be added to: a queued one being edited, or one that may have
    /// gone out already.
    var isHeld: Bool { editing != nil || deliveryUncertain }

    /// Adds a block under what is written so far, with a blank line under it to type on.
    func add(block: String) async throws {
        guard canSave else { throw DraftFailure(storageProblem ?? "") }
        guard !isHeld else {
            throw DraftFailure(String(localized: "Finish the message that is open in this chat first."))
        }
        if quotes.isEmpty {
            var written = text
            while written.last?.isWhitespace == true { written.removeLast() }
            text = (written.isEmpty ? "" : written + "\n\n") + block + "\n\n"
        } else {
            put(body.above(ChatDraftBody(text: block + "\n\n")))
        }
        selection = NSRange(location: (text as NSString).length, length: 0)
        await flush()
        if let storageProblem { throw DraftFailure(storageProblem) }
    }

    /// Adds what a person shared under what is written so far, once per share, and returns only once it is saved.
    func add(_ share: SharedContent, file location: (SharedFile) -> URL) async throws {
        guard canSave else { throw DraftFailure(storageProblem ?? "") }
        if !shares.contains(share.id) {
            var added: [ChatUpload] = []
            do {
                try checkRoom(for: share.files)
                for file in share.files { added.append(try await files.stage(file, at: location(file))) }
                // The draft may have changed while the files were copied.
                try checkRoom(for: share.files)
            } catch {
                for upload in added { await files.discard(upload) }
                throw error
            }
            if !share.text.isEmpty {
                let empty = text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                if quotes.isEmpty {
                    text = empty ? share.text : text + "\n\n" + share.text
                } else {
                    put(body.above(ChatDraftBody(text: share.text)))
                }
            }
            for upload in added {
                uploads.append(upload)
                insertPill(upload.id, at: (text as NSString).length)
                AppUsage.count(.attachmentAdded)
            }
            selection = NSRange(location: (text as NSString).length, length: 0)
            shares = (shares + [share.id]).suffix(20)
        }
        await flush()
        if let storageProblem { throw DraftFailure(storageProblem) }
    }

    private func checkRoom(for added: [SharedFile]) throws {
        guard !added.isEmpty else { return }
        if let problem = MessageLimits.attachmentProblem(
            count: uploads.count + imports.count + added.count,
            bytes: uploads.reduce(added.reduce(0) { $0 + $1.size }) { $0 + $1.size })
        {
            throw DraftFailure(problem)
        }
    }

    var record: ChatDraftRecord {
        ChatDraftRecord(
            text: text, mentions: mentions, skills: skills, chats: chats,
            uploads: uploads.map(\.descriptor), caret: selection.location, selectedLength: selection.length,
            deliveryUncertain: deliveryUncertain, references: references, editing: editing,
            imageRefs: Self.refs(pills, uploads: uploads), shares: shares.isEmpty ? nil : shares,
            leaving: leaving.map { [$0] }, quote: quote.isEmpty ? nil : quote, quoteSource: quoteSource, base: base,
            quotes: quotes.isEmpty ? nil : quotes)
    }

    /// The draft with every question in the text, also the one that stands apart from it.
    private var body: ChatDraftBody {
        quote.isEmpty
            ? ChatDraftBody(text: text, pills: pills, quotes: quotes)
            : ChatDraftBody(quote: quote, source: quoteSource, text: text, pills: pills)
    }

    /// The text as it leaves, each question a blockquote.
    var outgoingText: String { body.markdown().text }

    /// Holds `body` in place of what stands here, a single answered question apart from its answer.
    private func put(_ body: ChatDraftBody) {
        let single = body.single
        let held = single?.answer ?? body
        text = held.text
        pills = ChatAttachmentText.valid(held.pills, in: held.text, uploads: Set(uploads.map(\.id)))
        quotes = held.quotes
        quoteSource = single?.source
        quote = single?.quote ?? ""
    }

    private static func refs(_ pills: [ChatDraftPill], uploads: [ChatUpload]) -> [ChatDraftImageRef]? {
        let refs = pills.compactMap { pill in
            uploads.firstIndex { $0.id == pill.upload }.map {
                ChatDraftImageRef(from: pill.location, to: pill.location + 1, at: $0)
            }
        }
        return refs.isEmpty ? nil : refs
    }

    private struct AnalysisKey: Equatable {
        let text: String
        let pills: [ChatDraftPill]
        let uploads: [ChatUploadDescriptor]
        let quotes: [ChatQuote]
    }

    /// The files of the draft as it would leave now, read once per version of it.
    var wire: ChatAttachmentText.Wire {
        let key = AnalysisKey(text: text, pills: pills, uploads: uploads.map(\.descriptor), quotes: quotes)
        if let analyzed, analyzed.key == key { return analyzed.wire }
        let wire = ChatAttachmentText.wire(
            ChatDraftBody(text: text, quotes: quotes).quoted, slots: ChatAttachmentText.slots(text, pills: pills),
            uploads: key.uploads)
        analyzed = (key, wire)
        return wire
    }

    /// What the field draws for each pill.
    var pillLooks: [ChatComposerPillLook] {
        guard !pills.isEmpty else { return [] }
        let wire = wire
        let slots = Dictionary(
            ChatAttachmentText.objectLocations(text).enumerated().map { ($1, $0) },
            uniquingKeysWith: { first, _ in first })
        return pills.compactMap { pill in
            guard let upload = uploads.first(where: { $0.id == pill.upload }), let n = wire.numbers[upload.id],
                let slot = slots[pill.location]
            else { return nil }
            return ChatComposerPillLook(
                location: pill.location, upload: upload, image: ChatAttachmentText.isImage(upload.descriptor), n: n,
                named: wire.named[slot])
        }
    }

    /// A person's own edit in the field. One that takes away the last pill of a file takes the file with it, which an
    /// undo brings back; a file the text never named, or named only in code or a quote, stays.
    func edit(_ newText: String, replacing hint: ChatTextEdit?) {
        guard newText != text else { return }
        let before = (text: text, pills: pills, wire: pills.isEmpty ? nil : wire)
        nextEdit = hint
        text = newText
        guard let wire = before.wire else { return }
        let slots = ChatAttachmentText.objectLocations(before.text)
        let named = Set(
            before.pills.filter { pill in slots.firstIndex(of: pill.location).map { wire.named[$0] } ?? false }.map(
                \.upload))
        let left = Set(pills.map(\.upload))
        let gone = uploads.filter { named.contains($0.id) && !left.contains($0.id) }
        guard !gone.isEmpty else { return }
        let edit = ChatAttachmentText.change(from: before.text, to: newText, hint: hint)
        let places = before.pills.filter { pill in gone.contains { $0.id == pill.upload } }.map {
            ChatDraftPill(location: ChatAttachmentText.moved($0.location, by: edit), upload: $0.upload)
        }
        takeOut(gone, places: places, numbers: wire.numbers)
    }

    /// Takes a file out of the draft by its own control, with every pill that names it.
    func remove(_ upload: ChatUpload) {
        let numbers = wire.numbers
        let named = pills.filter { $0.upload == upload.id }
        for pill in named.reversed() {
            nextEdit = ChatTextEdit(range: NSRange(location: pill.location, length: 1), length: 0)
            text = (text as NSString).replacingCharacters(in: NSRange(location: pill.location, length: 1), with: "")
        }
        let places = named.enumerated().map { ChatDraftPill(location: $1.location - $0, upload: upload.id) }
        takeOut([upload], places: places, numbers: numbers)
    }

    private func takeOut(_ gone: [ChatUpload], places: [ChatDraftPill], numbers: [UUID: Int]) {
        let entries = gone.compactMap { upload in
            uploads.firstIndex(of: upload).map { ChatDraftRemoval.Entry(upload: upload, index: $0) }
        }
        uploads.removeAll { gone.contains($0) }
        let message: String
        if let only = gone.first, gone.count == 1 {
            let n = numbers[only.id] ?? 1
            message =
                ChatAttachmentText.isImage(only.descriptor)
                ? String(localized: "Removed image \(n)") : String(localized: "Removed file \(n)")
        } else if gone.allSatisfy({ ChatAttachmentText.isImage($0.descriptor) }) {
            message = String(localized: "Removed \(gone.count) images")
        } else {
            message = String(localized: "Removed \(gone.count) files")
        }
        removal = ChatDraftRemoval(entries: entries, places: places, message: message)
    }

    /// Brings back the files taken out last, each where it stood in the strip and its pills where they stood in the text.
    func undoRemoval() {
        guard let removal else { return }
        self.removal = nil
        var restored = uploads
        for entry in removal.entries.sorted(by: { $0.index < $1.index }) {
            restored.insert(entry.upload, at: min(entry.index, restored.count))
        }
        uploads = restored
        for (index, place) in removal.places.enumerated() {
            let location = min(place.location + index, (text as NSString).length)
            nextEdit = ChatTextEdit(range: NSRange(location: location, length: 0), length: 1)
            text = (text as NSString).replacingCharacters(
                in: NSRange(location: location, length: 0), with: ChatAttachmentText.object)
            pills = ChatAttachmentText.valid(
                pills + [ChatDraftPill(location: location, upload: place.upload)], in: text,
                uploads: Set(uploads.map(\.id)))
        }
    }

    func dismissRemoval() { removal = nil }

    /// A pill of `upload` at `place`, a space apart from the words around it, as the desktop puts one in.
    private func insertPill(_ upload: UUID, at place: Int) {
        let source = text as NSString
        let location = min(max(0, place), source.length)
        let spaces = CharacterSet.whitespacesAndNewlines
        func isSpace(_ at: Int) -> Bool {
            UnicodeScalar(source.character(at: at)).map(spaces.contains) ?? false
        }
        let lead = location > 0 && !isSpace(location - 1) ? " " : ""
        let trail = location == source.length || !isSpace(location) ? " " : ""
        let insert = lead + ChatAttachmentText.object + trail
        let length = (insert as NSString).length
        nextEdit = ChatTextEdit(range: NSRange(location: location, length: 0), length: length)
        text = source.replacingCharacters(in: NSRange(location: location, length: 0), with: insert)
        pills = ChatAttachmentText.valid(
            pills + [ChatDraftPill(location: location + (lead as NSString).length, upload: upload)], in: text,
            uploads: Set(uploads.map(\.id)))
        // Files read from the same place follow this one, in the order they were added.
        for index in imports.indices where imports[index].place == location { imports[index].place += length }
        if selection.location >= location && selection.length == 0 {
            selection = NSRange(location: selection.location + length, length: 0)
        }
    }

    /// Moves what stands on a place in the text along with a change of the text.
    private func follow(_ edit: ChatTextEdit) {
        if !pills.isEmpty {
            pills = ChatAttachmentText.valid(
                ChatAttachmentText.moved(pills, by: edit), in: text, uploads: Set(uploads.map(\.id)))
        }
        if !quotes.isEmpty { quotes = ChatQuote.following(quotes, edit, in: text) }
        for index in imports.indices {
            imports[index].place = ChatAttachmentText.moved(imports[index].place, by: edit)
        }
        let start = ChatAttachmentText.moved(selection.location, by: edit)
        let end = ChatAttachmentText.moved(NSMaxRange(selection), by: edit)
        selection = NSRange(location: start, length: max(0, end - start))
        if var moved = removal {
            moved.places = moved.places.map {
                ChatDraftPill(location: ChatAttachmentText.moved($0.location, by: edit), upload: $0.upload)
            }
            removal = moved
        }
    }

    /// Every pick a `#` in the text may stand for, chats first.
    var picked: [ChatDraftReference] { chats + references }

    /// The files, skills and references that stand in the text as chips.
    var tokens: [ChatDraftToken] {
        ChatDraftSyntax.tokens(in: text, mentions: mentions, skills: skills, references: picked, outside: quotes)
    }

    var hasContent: Bool {
        !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !uploads.isEmpty || !quote.isEmpty
    }
    /// Whether nothing stands here, not even a file on its way in.
    var isEmpty: Bool { !hasContent && imports.isEmpty }
    var importing: Bool { imports.contains { $0.error == nil } }
    var restoreFailed: Bool { !canSave }
    var validation: String? {
        if let problem = MessageLimits.textProblem(outgoingText) { return problem }
        let tokens = ChatDraftSyntax.tokens(in: text, mentions: mentions, skills: skills, outside: quotes)
        if Set(tokens.filter { $0.kind == "@" }.map(\.value)).count > 64 {
            return String(localized: "Choose up to 64 file mentions.")
        }
        if Set(tokens.filter { $0.kind == "$" }.map(\.value)).count > 16 {
            return String(localized: "Choose up to 16 skills.")
        }
        if chats.count > 16 { return String(localized: "Choose up to 16 conversations.") }
        if references.count > 16 { return String(localized: "Choose up to 16 views and nodes.") }
        return MessageLimits.attachmentProblem(count: uploads.count, bytes: uploads.reduce(0) { $0 + $1.size })
    }

    func reserve(_ name: String) -> UUID? {
        // The size is known only once the file is read, so finishImport checks that.
        if let problem = MessageLimits.attachmentProblem(count: uploads.count + imports.count + 1, bytes: 0) {
            self.problem = problem
            return nil
        }
        let id = UUID()
        imports.append(ChatDraftImport(id: id, name: name, place: selection.location))
        return id
    }

    /// The composition that shows an import begun here: this one, or the one its message moved to. Nil once a person took
    /// it out.
    func holder(of id: UUID) -> ChatComposition? {
        imports.contains { $0.id == id } ? self : handedOver[id]?.holder(of: id)
    }

    func finishImport(_ id: UUID, data: Data, name: String, mime: String) async {
        guard imports.contains(where: { $0.id == id }) else {
            await handedOver.removeValue(forKey: id)?.finishImport(id, data: data, name: name, mime: mime)
            return
        }
        do {
            let upload = try await files.stage(data: data, name: name, mime: mime)
            guard let item = imports.first(where: { $0.id == id }) else {
                await files.discard(upload)
                await handedOver.removeValue(forKey: id)?.finishImport(id, data: data, name: name, mime: mime)
                return
            }
            if !item.merged,
                let problem = MessageLimits.attachmentProblem(
                    count: uploads.count + 1, bytes: uploads.reduce(upload.size) { $0 + $1.size })
            {
                await files.discard(upload)
                throw DraftFailure(problem)
            }
            uploads.append(upload)
            imports.removeAll { $0.id == id }
            insertPill(upload.id, at: item.place)
            AppUsage.count(.attachmentAdded)
            await flush()
        } catch { failImport(id, error: error) }
    }

    /// Finishes the import of a picture, in a form the agent can see. One at a time, since each takes from the room
    /// that decides the format of the next.
    func finishPhoto(_ id: UUID, data: Data, name: String, mime: String) async {
        let before = lastPhoto
        let photo = Task {
            await before?.value
            await convertPhoto(id, data: data, name: name, mime: mime)
        }
        lastPhoto = photo
        await photo.value
    }

    private func convertPhoto(_ id: UUID, data: Data, name: String, mime: String) async {
        let room = MessageLimits.bytes - (holder(of: id) ?? self).uploads.reduce(0) { $0 + $1.size }
        let photo = await Task.detached { MessagePhoto(data, room: room) }.value
        await finishImport(id, data: photo?.data ?? data, name: photo?.name(name) ?? name, mime: photo?.mime ?? mime)
    }

    func failImport(_ id: UUID, error: Error) {
        guard let index = imports.firstIndex(where: { $0.id == id }) else {
            handedOver.removeValue(forKey: id)?.failImport(id, error: error)
            return
        }
        imports[index].error = error.localizedDescription
    }

    func flush() async {
        saveTask?.cancel()
        guard canSave else { return }
        let snapshot = record
        let current = revision
        let keeping = removal?.entries.map(\.upload.id) ?? []
        do {
            try await files.save(snapshot, revision: current, keeping: keeping)
            storageProblem = nil
            defaults.removeObject(forKey: legacyKey)
        } catch { storageProblem = String(localized: "Could not save the draft. \(error.localizedDescription)") }
    }

    func recoverStorage() async {
        do {
            if !canSave {
                try await files.preserveUnreadableDraft()
                canSave = true
            }
            await flush()
        } catch { storageProblem = String(localized: "Could not save the draft. \(error.localizedDescription)") }
    }

    /// Empties the field for the next message and answers with what it held, which stays saved until `sent` or
    /// `putBack`.
    func takeOut() -> (message: ChatDraftRecord, uploads: [ChatUpload]) {
        let taken = (message: record, uploads: uploads)
        leaving = taken.message
        dismissRemoval()
        text = ""
        mentions = []
        skills = []
        chats = []
        references = []
        uploads = []
        quotes = []
        removeQuote()
        selection = NSRange(location: 0, length: 0)
        return taken
    }

    /// Lets go of the message the machine took.
    func sent() { leaving = nil }

    /// Puts the message that did not go out back above what was typed since, with the caret where it was.
    func putBack() {
        guard let message = leaving else { return }
        leaving = nil
        let typed = selection
        let empty = text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let length = (text as NSString).length
        prepend(message, body: message.body, uploads: message.uploads.map(files.upload))
        selection =
            empty
            ? Self.selection(of: message)
            : NSRange(location: typed.location + (text as NSString).length - length, length: typed.length)
    }

    /// Moves everything here above what `other` holds: the message, its files, the ones still being read and whether the
    /// machine may have it already. `other` has all of it once this returns, so it can move on from there right away.
    /// More files than a message takes move too, and `other` asks to take some out before it sends. A file that cannot be
    /// copied stays here, and `other` names it. The task ends once both are saved.
    @discardableResult func move(to other: ChatComposition) -> Task<Void, Never> {
        let (moving, uncertain) = (imports, deliveryUncertain)
        imports = []
        let (message, held) = takeOut()
        var copies: [UUID: ChatUpload] = [:]
        var refused: [ChatDraftImport] = []
        for upload in held {
            do {
                copies[upload.id] = try other.files.copy(upload)
            } catch {
                refused.append(
                    ChatDraftImport(id: UUID(), name: upload.name, error: error.localizedDescription))
            }
        }
        let place = other.receive(message, copies: copies)
        for item in moving {
            handedOver[item.id] = other
            other.handedOver[item.id] = nil
        }
        other.imports +=
            refused
            + moving.map {
                ChatDraftImport(id: $0.id, name: $0.name, error: $0.error, place: place($0.place))
            }
        for index in other.imports.indices { other.imports[index].merged = true }
        if uncertain { other.deliveryUncertain = true }
        return Task {
            await other.flush()
            // Until it is saved there, the copy here is the only one that outlives the app.
            if other.storageProblem == nil {
                sent()
                uploads = held.filter { copies[$0.id] == nil } + uploads
                if uncertain { deliveryUncertain = false }
            }
            await flush()
        }
    }

    /// Puts a message above what stands here, with the files of it that have a copy. Answers with where a place in the
    /// text of the message is now.
    private func receive(_ message: ChatDraftRecord, copies: [UUID: ChatUpload]) -> (Int) -> Int {
        let body = message.body
        let left = body.pills.filter { copies[$0.upload] == nil }
        let rewrite = ChatTextRewrite(
            body.text, replacing: left.map { (NSRange(location: $0.location, length: 1), "") })
        guard !copies.isEmpty || !rewrite.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            return { _ in 0 }
        }
        let pills = body.pills.compactMap { pill in
            copies[pill.upload].map { ChatDraftPill(location: rewrite.place(pill.location), upload: $0.id) }
        }
        prepend(
            message, body: ChatDraftBody(text: rewrite.text, pills: pills, quotes: rewrite.place(body.quotes)),
            uploads: message.uploads.compactMap { copies[$0.id] })
        // A question that stood apart from the text counts in `body`, and here only where it stands in the text.
        let lead = (body.text as NSString).length - (message.text as NSString).length
        let apart = quote.isEmpty ? 0 : lead
        return { rewrite.place($0 + lead) - apart }
    }

    func takeBack(_ incoming: ChatDraftRecord, uploads added: [ChatUpload]) throws {
        if let problem = MessageLimits.attachmentProblem(
            count: uploads.count + added.count, bytes: (uploads + added).reduce(0) { $0 + $1.size })
        {
            throw DraftFailure(problem)
        }
        prepend(incoming, body: Self.taken(incoming, files: added.map(\.descriptor)), uploads: added)
    }

    /// Puts a queued message in the composer to edit where it stands. Going from one queued message to another keeps
    /// what the composer held before the first.
    func beginEdit(_ messageID: String, message incoming: ChatDraftRecord, uploads added: [ChatUpload]) {
        var current = record
        current.editing = nil
        current.deliveryUncertain = false
        let before = editing?.before ?? current
        dismissRemoval()
        uploads = added
        put(Self.taken(incoming, files: added.map(\.descriptor)))
        mentions = incoming.mentions
        skills = incoming.skills
        chats = incoming.chats
        references = incoming.references ?? []
        selection = NSRange(location: (text as NSString).length, length: 0)
        editing = ChatQueueEditing(messageID: messageID, before: before)
    }

    /// Brings back what the composer held before the edit, under the edit when that could not be saved.
    func endEdit(keepingEdit: Bool) {
        guard let before = editing?.before else { return }
        let edit = record
        let editUploads = uploads
        dismissRemoval()
        text = before.text
        mentions = before.mentions
        skills = before.skills
        chats = before.chats
        references = before.references ?? []
        uploads = before.uploads.map(files.upload)
        pills = ChatAttachmentText.valid(before.pills, in: text, uploads: Set(uploads.map(\.id)))
        quotes = ChatQuote.valid(before.quotes ?? [], in: text)
        quoteSource = before.quoteSource
        quote = before.quote ?? ""
        selection = Self.selection(of: before)
        editing = nil
        if keepingEdit { prepend(edit, body: edit.body, uploads: editUploads) }
    }

    /// A message as the machine holds it, with the chips spelled as the composer shows them, each label that names one
    /// of its files as a pill and its quotes the lines a draft holds them on.
    private static func taken(_ message: ChatDraftRecord, files: [ChatUploadDescriptor]) -> ChatDraftBody {
        let quotes = ChatQuote.standing(message.quotes ?? [], in: message.text)
        let drafted = ChatDraftSyntax.drafted(message.text, skills: message.skills, outside: quotes)
        let labeled = ChatAttachmentText.fromWire(drafted.text, uploads: files)
        return ChatDraftSyntax.spelling(
            message.chats + (message.references ?? []),
            in: ChatDraftBody(
                message: labeled.text, pills: labeled.pills, quotes: labeled.rewrite.place(drafted.place(quotes))))
    }

    private static func selection(of record: ChatDraftRecord) -> NSRange {
        let length = (record.text as NSString).length
        let location = min(max(0, record.caret), length)
        return NSRange(location: location, length: min(max(0, record.selectedLength), length - location))
    }

    private func prepend(_ incoming: ChatDraftRecord, body above: ChatDraftBody, uploads added: [ChatUpload]) {
        let below = body
        let (upper, lower) = (above.single, below.single)
        uploads = added + uploads
        if above.quotes.isEmpty || upper != nil, below.quotes.isEmpty || lower != nil, upper == nil || lower == nil {
            // One question at most, which stays apart above everything typed under it.
            let (first, second) = (upper?.answer ?? above, lower?.answer ?? below)
            let alone = second.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            let shift = (first.text as NSString).length + 2
            let single = upper ?? lower
            put(
                ChatDraftBody(
                    text: alone ? first.text : first.text + "\n\n" + second.text,
                    pills: first.pills
                        + (alone
                            ? []
                            : second.pills.map { ChatDraftPill(location: $0.location + shift, upload: $0.upload) })))
            quoteSource = single?.source
            quote = single?.quote ?? ""
        } else {
            put(above.above(below))
        }
        mentions = Array(Set(incoming.mentions + mentions)).sorted()
        skills = Array(Set(incoming.skills + skills)).sorted()
        chats = Self.merged(incoming.chats, before: chats)
        references = Self.merged(incoming.references ?? [], before: references)
        selection = NSRange(location: (text as NSString).length, length: 0)
    }

    private static func merged(_ first: [ChatDraftReference], before rest: [ChatDraftReference]) -> [ChatDraftReference]
    {
        first + rest.filter { existing in !first.contains { $0.id == existing.id } }
    }

    func removeQuote() {
        quoteSource = nil
        quote = ""
    }

    /// Whether what the composer holds is not a draft of its own: a queued message being edited, or one that is on its
    /// way or may have arrived.
    var isBusy: Bool { isHeld || leaving != nil }

    /// The draft as another device gets it. Its files stay here, so their places in the text become the labels a
    /// person can read. Nil when nothing but files is left.
    var content: DraftContent? {
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !quote.isEmpty else { return nil }
        let body = body
        let sent = ChatDraftSyntax.sent(
            body.text,
            tokens: ChatDraftSyntax.tokens(
                in: body.text, mentions: mentions, skills: skills, references: picked, outside: body.quotes))
        let wire = ChatAttachmentText.wire(
            sent.text, slots: ChatAttachmentText.slots(body.text, pills: body.pills), uploads: uploads.map(\.descriptor)
        )
        let quotes = wire.rewrite.place(sent.place(body.quotes)).map(DraftContentQuotesItem.init)
        let names = picked.filter { $0.title != $0.id }.map { ($0.id, $0.title) }
        return DraftContent(
            text: wire.text, quotes: quotes.isEmpty ? nil : quotes, mentions: mentions, skills: skills,
            chats: chats.map(\.id),
            references: references.map(\.id),
            referenceNames: names.isEmpty ? nil : Dictionary(names, uniquingKeysWith: { first, _ in first }))
    }

    /// Puts the draft of another device in place of the one here. The files here stay, since they are nowhere else.
    func take(_ draft: DraftContent?, rev: Int64) {
        quietly {
            replace(with: draft)
            base = ChatDraftBase(rev: rev, draft: content)
        }
    }

    /// Puts the draft here above the one of another device, as one draft.
    func join(_ draft: DraftContent?, rev: Int64) {
        quietly {
            let mine = record
            let mineUploads = uploads
            uploads = []
            replace(with: draft)
            base = ChatDraftBase(rev: rev, draft: content)
            prepend(mine, body: mine.body, uploads: mineUploads)
        }
    }

    private func replace(with draft: DraftContent?) {
        dismissRemoval()
        put(draft.map(Self.spelled) ?? ChatDraftBody())
        mentions = draft?.mentions ?? []
        skills = draft?.skills ?? []
        chats = named(draft?.chats, in: draft)
        references = named(draft?.references, in: draft)
        selection = NSRange(location: (text as NSString).length, length: 0)
    }

    private func named(_ ids: [String]?, in draft: DraftContent?) -> [ChatDraftReference] {
        (ids ?? []).map { id in
            ChatDraftReference(id: id, title: draft?.referenceNames?[id] ?? referenceName(id) ?? id)
        }
    }

    private static func spelled(_ draft: DraftContent) -> ChatDraftBody {
        let quoted = ChatDraftBody(content: draft)
        let spelled = ChatDraftSyntax.drafted(quoted.text, skills: draft.skills ?? [], outside: quoted.quotes)
        return ChatDraftBody(text: spelled.text, quotes: spelled.place(quoted.quotes))
    }

    /// Adds a draft that was put away under what stands here. A quote of another chat keeps its words but leads nowhere.
    func add(_ draft: DraftContent, ownChat: Bool) {
        var added = Self.spelled(draft)
        if !ownChat { for index in added.quotes.indices { added.quotes[index].source = nil } }
        put(body.above(added))
        pick(
            mentions: draft.mentions ?? [], skills: draft.skills ?? [], chats: named(draft.chats, in: draft),
            references: named(draft.references, in: draft))
        selection = NSRange(location: (text as NSString).length, length: 0)
    }

    /// Adds what a text now spells to the picks, after the ones that are there.
    func pick(
        mentions: [String] = [], skills: [String] = [], chats: [ChatDraftReference] = [],
        references: [ChatDraftReference] = []
    ) {
        self.mentions = Array(Set(self.mentions + mentions)).sorted()
        self.skills = Array(Set(self.skills + skills)).sorted()
        self.chats = Self.merged(self.chats, before: chats)
        self.references = Self.merged(self.references, before: references)
    }

    /// Lets go of everything here for good.
    func clear() {
        _ = takeOut()
        sent()
    }

    /// Holds an earlier message in place of what stands here. Without `uploads` the labels of its `files` read as words.
    func recall(_ message: ChatDraftRecord, files: [ChatUploadDescriptor] = [], uploads added: [ChatUpload] = []) {
        dismissRemoval()
        uploads = added
        var body = Self.taken(message, files: added.isEmpty ? files : added.map(\.descriptor))
        if added.isEmpty, !body.pills.isEmpty {
            let images = files.filter(ChatAttachmentText.isImage)
            let others = files.filter { !ChatAttachmentText.isImage($0) }
            let words = body.pills.compactMap { pill -> (NSRange, String)? in
                let place = NSRange(location: pill.location, length: 1)
                if let n = images.firstIndex(where: { $0.id == pill.upload }) {
                    return (place, ChatAttachmentText.word(image: true, n: n + 1))
                }
                return others.firstIndex { $0.id == pill.upload }.map {
                    (place, ChatAttachmentText.word(image: false, n: $0 + 1))
                }
            }
            let read = ChatTextRewrite(body.text, replacing: words)
            body = ChatDraftBody(text: read.text, quotes: read.place(body.quotes))
        }
        put(body)
        mentions = message.mentions
        skills = message.skills
        chats = message.chats
        references = message.references ?? []
        selection = NSRange(location: (text as NSString).length, length: 0)
    }

    // MARK: Questions

    /// Adds points of a reply as questions to answer, and puts the caret under the first of them.
    func ask(_ points: [String], from itemID: String) {
        guard !points.isEmpty else { return }
        var asked = ChatDraftBody()
        for point in points {
            let one = ChatDraftBody(quote: point, source: itemID, text: "")
            asked = asked.text.isEmpty ? one : asked.above(one)
        }
        let before = body.quotes.count
        put(body.above(asked))
        // One question alone stands apart from the text, which then is its answer.
        let caret = quote.isEmpty && quotes.indices.contains(before) ? quotes[before].answer?.to : nil
        selection = NSRange(location: caret ?? (text as NSString).length, length: 0)
    }

    /// Whether the draft is nothing but questions and their answers.
    var asksOnly: Bool {
        let rest = ChatTextRewrite(
            text,
            replacing: quotes.map { (NSRange(location: $0.from, length: $0.end - $0.from), "") })
        return rest.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    /// The questions in the text nobody answered yet, where there is more than one question.
    var openQuestions: [ChatQuote] {
        guard quotes.count > 1 else { return [] }
        let source = text as NSString
        return quotes.filter { quote in
            guard let answer = quote.answer else { return true }
            return source.substring(with: answer.range).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        }
    }

    /// Changes the draft without it counting as a change a person made.
    private func quietly(_ change: () -> Void) {
        noted = nil
        change()
        noted = Noted(self)
    }

    /// What of a draft matters to another device.
    private struct Noted: Equatable {
        let text: String
        let quote: String
        let mentions: [String]
        let skills: [String]
        let picked: [ChatDraftReference]
        let files: Int
        let busy: Bool

        @MainActor init(_ draft: ChatComposition) {
            text = draft.text
            quote = draft.quote
            mentions = draft.mentions
            skills = draft.skills
            picked = draft.picked
            files = draft.uploads.count
            busy = draft.isBusy
        }
    }

    private func note() {
        guard let before = noted else { return }
        let now = Noted(self)
        guard now != before else { return }
        noted = now
        DraftSync.of(machineID)?.changed(self)
    }

    private func changed() {
        note()
        revision += 1
        saveTask?.cancel()
        saveTask = Task { [weak self] in
            do { try await Task.sleep(for: .milliseconds(350)) } catch { return }
            await self?.flush()
        }
    }
}
