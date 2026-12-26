import Foundation

/// A file named at its place in a draft. In the composer's text the place is one object replacement character, so the
/// caret steps over the pill and a delete takes it whole.
struct ChatDraftPill: Equatable, Sendable {
    /// UTF-16 offset of the object replacement character.
    var location: Int
    let upload: UUID
}

/// Where a draft's text names an attached file, in the shape of ADE CORE's `ChatDraft.imageRefs`: a UTF-16 range and
/// the place of the upload among the draft's files. A record in memory ranges over the composer's one character, a
/// record on disk over the placeholder of its kind (`[image]` or `[file]`), as the desktop stores a draft.
struct ChatDraftImageRef: Codable, Equatable, Sendable {
    let from: Int
    let to: Int
    let at: Int
}

/// The span one change replaced: `range` in the text before it, `length` UTF-16 units in the text after it.
struct ChatTextEdit: Equatable, Sendable {
    let range: NSRange
    let length: Int
}

/// What the field draws for a pill: the thumbnail or the mark of the file, and its label.
struct ChatComposerPillLook: Equatable {
    let location: Int
    let upload: ChatUpload
    let image: Bool
    /// 1-based among the files of its kind, the number its label is sent with.
    let n: Int
    /// False in code, a quote or a link, where the label stays text once sent and the field draws it as text too.
    let named: Bool

    /// The wire's label, which a copy of the pill reads.
    var token: String { ChatAttachmentText.token(image: image, n: n) }

    var word: String { ChatAttachmentText.word(image: image, n: n) }
}

/// The removal a person can still take back: the files with their place in the strip, and where their pills stood.
struct ChatDraftRemoval: Equatable {
    struct Entry: Equatable {
        let upload: ChatUpload
        let index: Int
    }

    let id = UUID()
    let entries: [Entry]
    /// Points in the text, moved along with every edit since, in reading order.
    var places: [ChatDraftPill]
    let message: String
}

/// The labels `[Image #N]` and `[File #N]` a draft's pills leave as, the way ADE CORE's `toWire` and `fromWire` write
/// and read them. Whether a label names a file is decided by this app's own Markdown reader, so the field shows a pill
/// exactly where the sent message will.
enum ChatAttachmentText {
    static let object = "\u{FFFC}"
    static let objectUnit: unichar = 0xFFFC
    static let imagePlaceholder = "[image]"
    static let filePlaceholder = "[file]"

    // Generous enough for any message the limits allow, small enough that a stray long number stays text.
    private static let label = try! NSRegularExpression(pattern: #"\[(Image|File) #([1-9][0-9]{0,2})\]"#)

    static func token(image: Bool, n: Int) -> String { image ? "[Image #\(n)]" : "[File #\(n)]" }

    /// What a pill reads in place of its label, in the field and in the sent message.
    static func word(image: Bool, n: Int) -> String {
        image ? String(localized: "Image \(n)") : String(localized: "File \(n)")
    }

    static func isImage(_ upload: ChatUploadDescriptor) -> Bool { ChatAttachmentLabels.isPicture(upload.mime) }

    // MARK: Following edits

    /// The one span that differs between two texts. A hint from the text view wins when it fits both, since only it
    /// knows which of two touching pills a delete took.
    static func change(from old: String, to new: String, hint: ChatTextEdit?) -> ChatTextEdit {
        let before = old as NSString
        let after = new as NSString
        if let hint, hint.range.location >= 0, NSMaxRange(hint.range) <= before.length,
            before.length - hint.range.length + hint.length == after.length
        {
            return hint
        }
        let shared = min(before.length, after.length)
        var start = 0
        while start < shared && before.character(at: start) == after.character(at: start) { start += 1 }
        var endBefore = before.length
        var endAfter = after.length
        while endBefore > start && endAfter > start
            && before.character(at: endBefore - 1) == after.character(at: endAfter - 1)
        {
            endBefore -= 1
            endAfter -= 1
        }
        return ChatTextEdit(range: NSRange(location: start, length: endBefore - start), length: endAfter - start)
    }

    /// Where a point between two characters stands after `edit`. One inside the replaced span goes to its start, and
    /// one at its start stays there, so text typed at the point goes after it.
    static func moved(_ point: Int, by edit: ChatTextEdit) -> Int {
        if point <= edit.range.location { return point }
        if point >= NSMaxRange(edit.range) { return point + edit.length - edit.range.length }
        return edit.range.location
    }

    /// The pills after `edit`; one whose character the edit replaced is gone.
    static func moved(_ pills: [ChatDraftPill], by edit: ChatTextEdit) -> [ChatDraftPill] {
        pills.compactMap { pill in
            if pill.location < edit.range.location { return pill }
            if pill.location >= NSMaxRange(edit.range) {
                return ChatDraftPill(location: pill.location + edit.length - edit.range.length, upload: pill.upload)
            }
            return nil
        }
    }

    /// The pills that still stand: on an object character, on a file the draft holds, one per place, in reading order.
    static func valid(_ pills: [ChatDraftPill], in text: String, uploads: Set<UUID>) -> [ChatDraftPill] {
        let source = text as NSString
        var seen = Set<Int>()
        return pills.sorted { $0.location < $1.location }.filter { pill in
            pill.location >= 0 && pill.location < source.length && source.character(at: pill.location) == objectUnit
                && uploads.contains(pill.upload) && seen.insert(pill.location).inserted
        }
    }

    static func objectLocations(_ text: String) -> [Int] {
        guard text.contains(object) else { return [] }
        let source = text as NSString
        var locations: [Int] = []
        var found = source.range(of: object, options: .literal)
        while found.location != NSNotFound {
            locations.append(found.location)
            let next = NSMaxRange(found)
            found = source.range(
                of: object, options: .literal, range: NSRange(location: next, length: source.length - next))
        }
        return locations
    }

    /// The upload each object character of `text` stands for, in reading order; nil for one that names none. A text
    /// rewritten around its pills (a skill spelled by its name again) keeps them by this order.
    static func slots(_ text: String, pills: [ChatDraftPill]) -> [UUID?] {
        let uploads = Dictionary(pills.map { ($0.location, $0.upload) }, uniquingKeysWith: { first, _ in first })
        return objectLocations(text).map { uploads[$0] }
    }

    // MARK: Leaving the composer

    struct Wire: Equatable {
        /// Every pill as its label, every label a person typed with a backslash before it, no object character.
        let text: String
        /// The uploads in the order the labels count them: by first mention, then the ones the text never names.
        let order: [UUID]
        /// The number of each upload among those of its kind in that order.
        let numbers: [UUID: Int]
        /// Per object character of the text: whether its label is read as a pill, outside code, a quote and a link.
        let named: [Bool]
    }

    private struct TypedLabel {
        let range: NSRange
        let image: Bool
        let n: Int
        let escaped: Bool
    }

    private enum Piece {
        case object(slot: Int, upload: UUID?)
        case label(index: Int)
    }

    private static func typedLabels(_ source: NSString) -> [TypedLabel] {
        guard source.contains("[Image #") || source.contains("[File #") else { return [] }
        return label.matches(in: source as String, range: NSRange(location: 0, length: source.length)).map { match in
            var before = match.range.location
            while before > 0 && source.character(at: before - 1) == 0x5C { before -= 1 }
            return TypedLabel(
                range: match.range, image: source.substring(with: match.range(at: 1)) == "Image",
                n: Int(source.substring(with: match.range(at: 2))) ?? 0,
                escaped: (match.range.location - before) % 2 == 1)
        }
    }

    /// Which pieces the reader draws as pills. Each pill and each label that may name a file is read as a label of a
    /// number of its own, and every other label as one that names nothing, so the answer is by piece, not by number.
    private static func read(
        _ source: NSString, pieces: [(location: Int, length: Int, piece: Piece)], uploads: Set<UUID>,
        candidate: (Int) -> Bool
    ) -> (objects: [Int: Bool], labels: [Int: Bool]) {
        var probe = ""
        var cursor = 0
        var count = 0
        var objects: [Int: Int] = [:]
        var labels: [Int: Int] = [:]
        for (location, length, piece) in pieces {
            probe += source.substring(with: NSRange(location: cursor, length: location - cursor))
            cursor = location + length
            switch piece {
            case .object(let slot, let upload):
                guard let upload, uploads.contains(upload) else { continue }
                count += 1
                objects[slot] = count
                probe += token(image: true, n: count)
            case .label(let index):
                if candidate(index) {
                    count += 1
                    labels[index] = count
                    probe += token(image: true, n: count)
                } else {
                    probe += "[Image #0]"
                }
            }
        }
        probe += source.substring(from: cursor)
        let drawn: Set<Int> = count == 0 ? [] : count > 999 ? Set(1...count) : readerLabels(probe, count: count)
        return (objects.mapValues(drawn.contains), labels.mapValues(drawn.contains))
    }

    private static func pieces(_ source: NSString, slots: [UUID?], labels: [TypedLabel]) -> [(
        location: Int, length: Int, piece: Piece
    )] {
        let objects = objectLocations(source as String)
        var pieces = labels.enumerated().map { index, label in
            (location: label.range.location, length: label.range.length, piece: Piece.label(index: index))
        }
        for (slot, location) in objects.enumerated() {
            pieces.append((location, 1, .object(slot: slot, upload: slot < slots.count ? slots[slot] : nil)))
        }
        return pieces.sorted { $0.location < $1.location }
    }

    /// The draft as it leaves: each pill its label, numbered by first mention among the files of its kind, and the
    /// files in that order. Only a pill outside code, a quote and a link is a mention; one inside is sent as its label
    /// but numbered with the files the text never names. A label typed as text gets a backslash, so it names nothing.
    static func wire(_ text: String, slots: [UUID?], uploads: [ChatUploadDescriptor]) -> Wire {
        let source = text as NSString
        let ids = Set(uploads.map(\.id))
        let kinds = Dictionary(uploads.map { ($0.id, isImage($0)) }, uniquingKeysWith: { first, _ in first })
        let images = uploads.filter(isImage).count
        let labels = typedLabels(source)
        let pieces = pieces(source, slots: slots, labels: labels)
        let candidate = { (index: Int) in
            let label = labels[index]
            return !label.escaped && label.n <= (label.image ? images : uploads.count - images)
        }
        let drawn: (objects: [Int: Bool], labels: [Int: Bool]) =
            pieces.isEmpty ? ([:], [:]) : read(source, pieces: pieces, uploads: ids, candidate: candidate)

        var mentioned: [UUID] = []
        for (slot, upload) in slots.enumerated() where drawn.objects[slot] == true {
            if let upload, !mentioned.contains(upload) { mentioned.append(upload) }
        }
        let order = mentioned + uploads.map(\.id).filter { !mentioned.contains($0) }
        var numbers: [UUID: Int] = [:]
        var counted = (images: 0, files: 0)
        for id in order {
            if kinds[id] == true {
                counted.images += 1
                numbers[id] = counted.images
            } else {
                counted.files += 1
                numbers[id] = counted.files
            }
        }

        var out = ""
        var cursor = 0
        for (location, length, piece) in pieces {
            out += source.substring(with: NSRange(location: cursor, length: location - cursor))
            cursor = location + length
            switch piece {
            case .object(_, let upload):
                if let upload, let image = kinds[upload], let n = numbers[upload] { out += token(image: image, n: n) }
            case .label(let index):
                let typed = source.substring(with: labels[index].range)
                out += drawn.labels[index] == true ? "\\" + typed : typed
            }
        }
        out += source.substring(from: cursor)
        let named = slots.indices.map { drawn.objects[$0] == true }
        return Wire(text: out, order: order, numbers: numbers, named: named)
    }

    /// A message that comes back to the composer with its own files: every label the reader draws as a pill becomes a
    /// pill of the file it counts to. A label that names nothing stays text.
    static func fromWire(_ text: String, uploads: [ChatUploadDescriptor]) -> (text: String, pills: [ChatDraftPill]) {
        let source = text as NSString
        let images = uploads.filter(isImage)
        let files = uploads.filter { !isImage($0) }
        let labels = typedLabels(source)
        let candidate = { (index: Int) in
            let label = labels[index]
            return !label.escaped && label.n <= (label.image ? images.count : files.count)
        }
        guard labels.indices.contains(where: candidate) else { return (text, []) }
        let pieces = pieces(source, slots: [], labels: labels)
        let drawn = read(source, pieces: pieces, uploads: [], candidate: candidate)

        var out = ""
        var cursor = 0
        var pills: [ChatDraftPill] = []
        for (location, length, piece) in pieces {
            guard case .label(let index) = piece, drawn.labels[index] == true else { continue }
            out += source.substring(with: NSRange(location: cursor, length: location - cursor))
            cursor = location + length
            let label = labels[index]
            let upload = (label.image ? images : files)[label.n - 1]
            pills.append(ChatDraftPill(location: (out as NSString).length, upload: upload.id))
            out += object
        }
        out += source.substring(from: cursor)
        return (out, pills)
    }

    /// The labels of `markdown` this app's reader draws as pills, by number, the way `MarkdownMessage` reads a sent
    /// message: none in code or a quote, and none in a link (`ChatInlineMarks`).
    static func readerLabels(_ markdown: String, count: Int) -> Set<Int> {
        let references = MarkdownInline.references(markdown)
        let files = ChatAttachmentLabels(images: count, files: 0)
        var found = Set<Int>()
        func read(_ text: String) {
            let marked = ChatInlineMarks.marked(
                MarkdownInline.parse(text, references: references), font: nil, mentions: [], skills: [], cwd: nil,
                labels: (files, text))
            for (pill, _) in marked.runs[ChatPillAttribute.self] {
                if case .attachment(_, let n)? = pill?.kind { found.insert(n) }
            }
        }
        func visit(_ blocks: [MarkdownBlock]) {
            for block in blocks {
                switch block.kind {
                case .code, .quote, .rule: continue
                case .list: visit(block.children)
                case .table: block.rows.joined().forEach(read)
                case .heading: read(block.text)
                case .paragraph:
                    // A picture is drawn, not its text. Which folder it is read from does not matter here.
                    for case .text(let text) in MarkdownPiece.split(block.text, cwd: "/") { read(text) }
                }
            }
        }
        visit(MarkdownBlock.parse(markdown))
        return found
    }

    // MARK: Stored drafts

    struct Converted {
        let text: String
        let refs: [ChatDraftImageRef]
        /// Where an offset of the text before stands in the text after.
        let offset: (Int) -> Int
    }

    /// A draft as the desktop stores one: each pill the placeholder of its kind, the range over it. An object
    /// character that names nothing is left out.
    static func stored(_ text: String, refs: [ChatDraftImageRef], uploads: [ChatUploadDescriptor]) -> Converted {
        let source = text as NSString
        let placed = Dictionary(refs.map { ($0.from, $0) }, uniquingKeysWith: { first, _ in first })
        let spans: [(range: NSRange, with: String, at: Int?)] = objectLocations(text).map { location in
            guard let ref = placed[location], ref.to == location + 1, uploads.indices.contains(ref.at) else {
                return (NSRange(location: location, length: 1), "", nil)
            }
            let placeholder = isImage(uploads[ref.at]) ? imagePlaceholder : filePlaceholder
            return (NSRange(location: location, length: 1), placeholder, ref.at)
        }
        return replacing(source, spans)
    }

    /// A stored draft as the composer holds it. A range that no longer covers the placeholder of its file's kind is
    /// dropped and its text stays.
    static func live(_ text: String, refs: [ChatDraftImageRef], uploads: [ChatUploadDescriptor]) -> Converted {
        let source = text as NSString
        var spans: [(range: NSRange, with: String, at: Int?)] = []
        var end = 0
        for ref in refs.sorted(by: { $0.from < $1.from }) {
            guard ref.from >= end, ref.to > ref.from, ref.to <= source.length, uploads.indices.contains(ref.at) else {
                continue
            }
            let range = NSRange(location: ref.from, length: ref.to - ref.from)
            let placeholder = isImage(uploads[ref.at]) ? imagePlaceholder : filePlaceholder
            guard source.substring(with: range) == placeholder else { continue }
            spans.append((range, object, ref.at))
            end = ref.to
        }
        return replacing(source, spans)
    }

    private static func replacing(_ source: NSString, _ spans: [(range: NSRange, with: String, at: Int?)]) -> Converted
    {
        guard !spans.isEmpty else { return Converted(text: source as String, refs: [], offset: { $0 }) }
        var out = ""
        var refs: [ChatDraftImageRef] = []
        var cursor = 0
        for span in spans {
            out += source.substring(with: NSRange(location: cursor, length: span.range.location - cursor))
            let from = (out as NSString).length
            out += span.with
            if let at = span.at {
                refs.append(ChatDraftImageRef(from: from, to: from + (span.with as NSString).length, at: at))
            }
            cursor = NSMaxRange(span.range)
        }
        out += source.substring(from: cursor)
        let shifts = spans.map { (range: $0.range, delta: ($0.with as NSString).length - $0.range.length) }
        return Converted(
            text: out, refs: refs,
            offset: { offset in
                var shift = 0
                for span in shifts {
                    if NSMaxRange(span.range) <= offset {
                        shift += span.delta
                    } else {
                        return min(offset, span.range.location) + shift
                    }
                }
                return offset + shift
            })
    }
}

extension ChatDraftRecord {
    /// The pills of this record, on its own uploads.
    var pills: [ChatDraftPill] {
        (imageRefs ?? []).compactMap { ref in
            uploads.indices.contains(ref.at) ? ChatDraftPill(location: ref.from, upload: uploads[ref.at].id) : nil
        }
    }

    /// The record as its file keeps it, in the shape of the desktop's stored draft.
    var stored: ChatDraftRecord { converted(ChatAttachmentText.stored) }

    /// A record read from its file, as the composer holds it.
    var live: ChatDraftRecord { converted(ChatAttachmentText.live) }

    private func converted(
        _ convert: (String, [ChatDraftImageRef], [ChatUploadDescriptor]) -> ChatAttachmentText.Converted
    ) -> ChatDraftRecord {
        var record = self
        if text.contains(ChatAttachmentText.object) || imageRefs?.isEmpty == false {
            let result = convert(text, imageRefs ?? [], uploads)
            let start = result.offset(caret)
            record.text = result.text
            record.imageRefs = result.refs.isEmpty ? nil : result.refs
            record.caret = start
            record.selectedLength = max(0, result.offset(caret + selectedLength) - start)
        }
        if let editing {
            record.editing = ChatQueueEditing(messageID: editing.messageID, before: editing.before.converted(convert))
        }
        record.leaving = leaving?.map { $0.converted(convert) }
        return record
    }
}
