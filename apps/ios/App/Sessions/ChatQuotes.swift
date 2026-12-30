import Foundation
import RuimtePulsar

/// A question a text quotes and the answer under it, as UTF-16 ranges over that text. In a message the text is Markdown
/// and the question a blockquote; in a draft the question stands as it reads, on lines of its own, with its answer from
/// the next line on. Mirrors ADE CORE's `ChatQuote` and `DraftQuote`.
struct ChatQuote: Codable, Equatable, Sendable {
    struct Span: Codable, Equatable, Sendable {
        var from: Int
        var to: Int

        var range: NSRange { NSRange(location: from, length: to - from) }
    }

    struct Source: Codable, Equatable, Sendable {
        var kind = "reply"
        let itemId: String
    }

    var from: Int
    var to: Int
    var answer: Span?
    var source: Source?

    /// The words of the question alone, in which nothing names a file, a skill or a reference of this message.
    var question: NSRange { NSRange(location: from, length: to - from) }
    var end: Int { answer?.to ?? to }

    /// The quotes of a message, a queued one or a draft, whose generated types are alike but not the same.
    static func read(_ wire: (some Encodable)?) -> [ChatQuote] {
        guard let wire, let data = try? JSONEncoder().encode(wire) else { return [] }
        return (try? JSONDecoder().decode([ChatQuote].self, from: data)) ?? []
    }

    /// The quotes that stand in the text: in reading order, inside it and apart. An answer that does not stand under its
    /// question is left out, not the question.
    static func standing(_ quotes: [ChatQuote], in text: String) -> [ChatQuote] {
        let length = text.utf16.count
        var standing: [ChatQuote] = []
        for var quote in quotes.sorted(by: { $0.from < $1.from })
        where quote.from >= 0 && quote.from < quote.to && quote.to <= length {
            if let last = standing.last, quote.from < last.end { continue }
            if let answer = quote.answer, answer.from < quote.to || answer.from > answer.to || answer.to > length {
                quote.answer = nil
            }
            standing.append(quote)
        }
        return standing
    }

    // MARK: Reading a message

    enum Part: Equatable {
        /// Text of the person's own, without the blank lines around it.
        case text(NSRange)
        case quote(ChatQuote, words: String)
    }

    /// A message as its questions and the person's other text around them.
    static func parts(_ text: String, _ quotes: [ChatQuote]) -> [Part] {
        let source = text as NSString
        var parts: [Part] = []
        var cursor = 0
        func addText(to end: Int) {
            var start = cursor
            // Only the first rule sets the text apart from the answer above it. One a person wrote comes after it.
            if !parts.isEmpty { start += lead(#"^\s*---[ \t]*(?=\n|$)"#, in: source, from: start, to: end) }
            start += lead(#"^(?:[ \t]*\n)*"#, in: source, from: start, to: end)
            let own = trimmedEnd(source, from: start, to: end)
            if (start..<own).contains(where: { !isSpace(source.character(at: $0)) }) {
                parts.append(.text(NSRange(location: start, length: own - start)))
            }
        }
        for quote in standing(quotes, in: text) {
            addText(to: quote.from)
            let words = source.substring(with: quote.question).components(separatedBy: "\n").map { line in
                line.hasPrefix("> ") ? String(line.dropFirst(2)) : line.hasPrefix(">") ? String(line.dropFirst()) : line
            }
            parts.append(.quote(quote, words: words.joined(separator: "\n")))
            cursor = quote.end
        }
        addText(to: source.length)
        return parts
    }

    /// A message for a place with room for one line: its first answer, or its first question while none is answered.
    static func line(_ text: String, _ quotes: [ChatQuote]) -> String {
        guard !quotes.isEmpty else { return text }
        var first: String?
        for case .quote(let quote, let words) in parts(text, quotes) {
            let answer = quote.answer.map { (text as NSString).substring(with: $0.range) } ?? ""
            if !answer.isBlank { return answer.trimmingCharacters(in: .whitespacesAndNewlines) }
            first = first ?? words
        }
        return first ?? text
    }

    // MARK: Standing in a draft

    /// The quotes that stand in a draft's text the way a draft holds them. The words of any other stay as text.
    static func valid(_ quotes: [ChatQuote], in text: String) -> [ChatQuote] {
        let source = text as NSString
        func isBreak(_ place: Int) -> Bool { source.character(at: place) == 0x0A }
        return standing(quotes, in: text).filter { quote in
            guard let answer = quote.answer, answer.from == quote.to + 1 else { return false }
            return isBreak(quote.to) && (quote.from == 0 || isBreak(quote.from - 1))
                && (answer.to == source.length || isBreak(answer.to))
        }
    }

    /// A draft's quotes after a change of its text into `text`. What is typed at the end of a question or an answer
    /// belongs to it, and a line joined to an answer does too.
    static func following(_ quotes: [ChatQuote], _ edit: ChatTextEdit, in text: String) -> [ChatQuote] {
        let source = text as NSString
        func isBreak(_ place: Int) -> Bool { source.character(at: place) == 0x0A }
        let moved = quotes.compactMap { quote -> ChatQuote? in
            guard let answer = quote.answer else { return nil }
            var from = ChatAttachmentText.moved(quote.from, by: edit)
            var to = min(ChatAttachmentText.movedEnd(quote.to, by: edit), source.length)
            while from < to && isBreak(from) { from += 1 }
            while to > from && isBreak(to - 1) { to -= 1 }
            var end = max(min(ChatAttachmentText.movedEnd(answer.to, by: edit), source.length), to + 1)
            while end < source.length && !isBreak(end) { end += 1 }
            return ChatQuote(from: from, to: to, answer: Span(from: to + 1, to: end), source: quote.source)
        }
        return valid(moved, in: text)
    }

    // MARK: Text

    static func isSpace(_ unit: unichar) -> Bool {
        UnicodeScalar(unit).map(CharacterSet.whitespacesAndNewlines.contains) ?? false
    }

    fileprivate static func trimmedEnd(_ source: NSString, from: Int, to: Int) -> Int {
        var end = to
        while end > from && isSpace(source.character(at: end - 1)) { end -= 1 }
        return end
    }

    fileprivate static func lead(_ pattern: String, in source: NSString, from: Int, to: Int) -> Int {
        guard from < to else { return 0 }
        let slice = source.substring(with: NSRange(location: from, length: to - from))
        return ChatDraftSyntax.matches(pattern, in: slice).first?.range.length ?? 0
    }
}

extension String {
    fileprivate var isBlank: Bool { trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
}

/// A text with spans of it replaced, and where a place of the text before stands in it.
struct ChatTextRewrite: Equatable, Sendable {
    private struct Shift: Equatable, Sendable {
        let range: NSRange
        let delta: Int
    }

    let text: String
    private let shifts: [Shift]

    init(_ text: String, replacing spans: [(range: NSRange, with: String)] = []) {
        guard !spans.isEmpty else {
            self.text = text
            shifts = []
            return
        }
        let source = text as NSString
        var out = ""
        var cursor = 0
        for span in spans {
            out += source.substring(with: NSRange(location: cursor, length: span.range.location - cursor)) + span.with
            cursor = NSMaxRange(span.range)
        }
        self.text = out + source.substring(from: cursor)
        shifts = spans.map { Shift(range: $0.range, delta: ($0.with as NSString).length - $0.range.length) }
    }

    func place(_ offset: Int) -> Int {
        var moved = 0
        for shift in shifts {
            guard NSMaxRange(shift.range) <= offset else { return min(offset, shift.range.location) + moved }
            moved += shift.delta
        }
        return offset + moved
    }

    func place(_ quotes: [ChatQuote]) -> [ChatQuote] {
        guard !shifts.isEmpty else { return quotes }
        return quotes.map { quote in
            ChatQuote(
                from: place(quote.from), to: place(quote.to),
                answer: quote.answer.map { ChatQuote.Span(from: place($0.from), to: place($0.to)) },
                source: quote.source)
        }
    }
}

/// The part of a draft that places are counted over. Mirrors ADE CORE's `DraftBody` and what `quote.ts` does with it.
struct ChatDraftBody: Equatable, Sendable {
    var text = ""
    var pills: [ChatDraftPill] = []
    var quotes: [ChatQuote] = []

    private static let rule = "---"

    init(text: String = "", pills: [ChatDraftPill] = [], quotes: [ChatQuote] = []) {
        self.text = text
        self.pills = pills
        self.quotes = ChatQuote.valid(quotes, in: text)
    }

    /// One question above a text that answers it in full, which is how a draft held a quote before `quotes`.
    init(quote: String, source: String?, text: String, pills: [ChatDraftPill] = []) {
        let to = (quote as NSString).length
        let end = to + 1 + (text as NSString).length
        self.init(
            text: quote + "\n" + text,
            pills: pills.map { ChatDraftPill(location: $0.location + to + 1, upload: $0.upload) },
            quotes: [
                ChatQuote(
                    from: 0, to: to, answer: .init(from: to + 1, to: end), source: source.map { .init(itemId: $0) })
            ])
    }

    /// The draft of another device. One from before `quotes` holds its one quote apart from the text.
    init(content: DraftContent) {
        if let quote = content.quote, !quote.isEmpty {
            self.init(quote: quote, source: content.quoteSource, text: content.text)
        } else {
            self.init(text: content.text, quotes: ChatQuote.read(content.quotes))
        }
    }

    /// The Markdown of a message with quotes, as a draft holds it.
    init(message text: String, pills: [ChatDraftPill], quotes: [ChatQuote]) {
        guard !quotes.isEmpty else {
            self.init(text: text, pills: pills)
            return
        }
        let source = text as NSString
        var out = ""
        var kept: [ChatDraftPill] = []
        var placed: [ChatQuote] = []
        func write(_ range: NSRange) -> ChatQuote.Span {
            let from = (out as NSString).length
            kept += pills.filter { NSLocationInRange($0.location, range) }.map {
                ChatDraftPill(location: $0.location + from - range.location, upload: $0.upload)
            }
            out += source.substring(with: range)
            return .init(from: from, to: from + range.length)
        }
        for part in ChatQuote.parts(text, quotes) {
            if !out.isEmpty { out += "\n" }
            switch part {
            case .text(let range): _ = write(range)
            case .quote(let quote, let words):
                let from = (out as NSString).length
                out += words + "\n"
                let answer = write(quote.answer?.range ?? NSRange(location: 0, length: 0))
                placed.append(ChatQuote(from: from, to: answer.from - 1, answer: answer, source: quote.source))
            }
        }
        self.init(text: out, pills: kept, quotes: placed)
    }

    /// The question and what answers it apart, for a draft that is one answered question and nothing else.
    var single: (quote: String, source: String?, answer: ChatDraftBody)? {
        guard quotes.count == 1, let quote = quotes.first, let answer = quote.answer, quote.from == 0,
            answer.to == (text as NSString).length
        else { return nil }
        let source = text as NSString
        return (
            source.substring(with: quote.question), quote.source?.itemId,
            ChatDraftBody(
                text: source.substring(with: answer.range),
                pills: pills.filter { $0.location >= answer.from }.map {
                    ChatDraftPill(location: $0.location - answer.from, upload: $0.upload)
                })
        )
    }

    /// This body with another under it. White space at the end of this one goes, but never the empty line that waits for
    /// an answer.
    func above(_ below: ChatDraftBody) -> ChatDraftBody {
        if text.isBlank { return below }
        if below.text.isBlank { return self }
        let source = text as NSString
        let last = quotes.last?.answer
        let end = max(ChatQuote.trimmedEnd(source, from: 0, to: source.length), last?.from ?? 0)
        let apart = last.map { $0.to >= end } ?? false || below.quotes.first?.from == 0
        let head = source.substring(to: end) + (apart ? "\n" : "\n\n")
        let by = (head as NSString).length
        return ChatDraftBody(
            text: head + below.text,
            pills: pills + below.pills.map { ChatDraftPill(location: $0.location + by, upload: $0.upload) },
            quotes: quotes.map { quote in
                var quote = quote
                if let answer = quote.answer { quote.answer = .init(from: answer.from, to: min(answer.to, end)) }
                return quote
            }
                + below.quotes.map { quote in
                    ChatQuote(
                        from: quote.from + by, to: quote.to + by,
                        answer: quote.answer.map { .init(from: $0.from + by, to: $0.to + by) }, source: quote.source)
                })
    }

    /// The text with every question as a blockquote, so an open code fence in one says nothing about the lines under it.
    var quoted: String {
        let source = text as NSString
        return ChatTextRewrite(
            text,
            replacing: quotes.map { ($0.question, Self.blockquote(source.substring(with: $0.question)) + "\n") }
        ).text
    }

    private static func blockquote(_ words: String) -> String {
        words.components(separatedBy: "\n").map { $0.isEmpty ? ">" : "> " + $0 }.joined(separator: "\n")
    }

    /// The draft as the Markdown everyone reads: each question a blockquote, a blank line, its answer, and a rule before
    /// other text that follows, or it would read as part of the answer. A question without an answer is left out, unless
    /// the draft holds nothing else. The quotes are places in that Markdown. A draft that quotes nothing leaves as it is.
    func markdown() -> ChatDraftBody {
        guard !quotes.isEmpty else { return self }
        let source = text as NSString
        let keepsAll = !Self.holdsMore(source, than: quotes)
        var out = ""
        var kept: [ChatDraftPill] = []
        var placed: [ChatQuote] = []
        func write(_ from: Int, _ to: Int, before: String) -> ChatQuote.Span? {
            guard let own = Self.trimmed(source, from: from, to: to) else { return nil }
            if !out.isEmpty { out += before }
            let start = (out as NSString).length
            kept += pills.filter { NSLocationInRange($0.location, own) }.map {
                ChatDraftPill(location: $0.location + start - own.location, upload: $0.upload)
            }
            out += source.substring(with: own)
            return .init(from: start, to: start + own.length)
        }
        var cursor = 0
        var afterQuote = false
        func writeText(to end: Int) {
            if write(cursor, end, before: afterQuote ? "\n\n\(Self.rule)\n\n" : "\n\n") != nil { afterQuote = false }
        }
        for quote in quotes {
            guard let answer = quote.answer else { continue }
            writeText(to: quote.from)
            cursor = answer.to
            if !keepsAll && source.substring(with: answer.range).isBlank { continue }
            if !out.isEmpty { out += "\n\n" }
            let from = (out as NSString).length
            out += Self.blockquote(source.substring(with: quote.question))
            let to = (out as NSString).length
            placed.append(
                ChatQuote(
                    from: from, to: to, answer: write(answer.from, answer.to, before: "\n\n"), source: quote.source))
            afterQuote = true
        }
        writeText(to: source.length)
        var message = ChatDraftBody(text: out, pills: kept)
        message.quotes = placed
        return message
    }

    private static func holdsMore(_ source: NSString, than quotes: [ChatQuote]) -> Bool {
        var cursor = 0
        for quote in quotes {
            if !source.substring(with: NSRange(location: cursor, length: quote.from - cursor)).isBlank { return true }
            cursor = quote.to
        }
        return !source.substring(from: cursor).isBlank
    }

    /// A part without the white space around it. One that names a file keeps the indentation of its first line where that
    /// says how the lines read, or the label would name a file where the field drew none.
    private static func trimmed(_ source: NSString, from: Int, to: Int) -> NSRange? {
        let end = ChatQuote.trimmedEnd(source, from: from, to: to)
        guard end > from else { return nil }
        let start = from + ChatQuote.lead(#"^(?:[ \t]*\r?\n)+"#, in: source, from: from, to: end)
        var first = start
        var column = 0
        while first < end, ChatQuote.isSpace(source.character(at: first)) {
            column += source.character(at: first) == 0x09 ? 4 - column % 4 : 1
            first += 1
        }
        let own = NSRange(location: first, length: end - first)
        let written = source.substring(with: own)
        let named =
            written.contains(ChatAttachmentText.object) || written.contains("[Image #") || written.contains("[File #")
        let indented = column >= 4 || written.first.map { "-+*0123456789".contains($0) } == true
        return named && indented ? NSRange(location: start, length: end - start) : own
    }
}

extension DraftContentQuotesItem {
    init(_ quote: ChatQuote) {
        self.init(
            from: Int64(quote.from), to: Int64(quote.to),
            answer: quote.answer.map { .init(from: Int64($0.from), to: Int64($0.to)) },
            source: quote.source.map { .init(kind: $0.kind, itemId: $0.itemId) })
    }
}
