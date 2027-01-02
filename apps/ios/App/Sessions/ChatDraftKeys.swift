import UIKit

/// What a key does by where the caret stands in a draft. Mirrors ADE CORE's `keys.ts`, apart from the capitals, which
/// only a phone's keyboard makes by itself.
enum ChatDraftKeys {
    struct ListItem: Equatable {
        /// How long the indentation, the marker and the space after it are, a task's box included.
        let prefix: Int
        /// What the next item starts with: the next number, and an unchecked box for a task.
        let next: String
        /// Nothing but the prefix on the line.
        let empty: Bool
    }

    /// The caret within one line of a list.
    private static let listItem = #"^([ \t]*)(?:([-*+])|(\d{1,9})([.)]))([ \t]+)(\[[ xX]\](?:[ \t]+|$))?"#

    static func item(on line: String) -> ListItem? {
        let source = line as NSString
        guard let match = ChatDraftSyntax.matches(listItem, in: line).first else { return nil }
        func part(_ index: Int) -> String? {
            let range = match.range(at: index)
            return range.location == NSNotFound ? nil : source.substring(with: range)
        }
        let marker = part(2) ?? "\((Int(part(3) ?? "") ?? 0) + 1)\(part(4) ?? ".")"
        let rest = source.substring(from: match.range.length)
        return ListItem(
            prefix: match.range.length,
            next: (part(1) ?? "") + marker + (part(5) ?? " ") + (part(6) == nil ? "" : "[ ] "),
            empty: rest.trimmingCharacters(in: .whitespaces).isEmpty)
    }

    /// What Return does in a list: it starts the next item, or leaves the list from an empty one. Nil where it only adds
    /// a line: outside a list, in code, over a selection and in front of the marker.
    static func returned(in text: String, selection: NSRange) -> (range: NSRange, text: String)? {
        let source = text as NSString
        guard selection.length == 0, selection.location <= source.length else { return nil }
        let line = line(at: selection.location, in: source)
        guard let item = item(on: source.substring(with: line)), selection.location - line.location >= item.prefix,
            !isCode(at: selection.location, in: text)
        else { return nil }
        return item.empty ? (line, "") : (selection, "\n" + item.next)
    }

    /// The spaces a Tab adds in a code block, up to the next column of four, or those a Shift-Tab takes from the start of
    /// the line. Nil outside a block, where Tab goes on to the next control.
    static func tabbed(in text: String, selection: NSRange, back: Bool) -> (range: NSRange, text: String)? {
        let source = text as NSString
        guard NSMaxRange(selection) <= source.length, isFence(at: selection.location, in: text) else { return nil }
        let line = line(at: selection.location, in: source)
        guard back else {
            let column = selection.location - line.location
            return (selection, String(repeating: " ", count: 4 - column % 4))
        }
        let words = source.substring(with: line)
        let spaces = words.hasPrefix("\t") ? 1 : words.prefix(4).prefix { $0 == " " }.count
        return spaces == 0 ? nil : (NSRange(location: line.location, length: spaces), "")
    }

    // MARK: Capitals

    /// Words that end in a period in the middle of a sentence, in the languages the app speaks. None that often ends one
    /// ("etc.") or stands before a name ("dr.").
    private static let abbreviations: Set<String> = [
        "a.u.b", "approx", "blz", "bijv", "bv", "ca", "cf", "d.m.v", "d.w.z", "e.g", "e.v", "evt", "excl", "fig",
        "i.e", "i.p.v", "i.v.m", "incl", "m.b.t", "m.b.v", "m.i.v", "max", "min", "n.a.v", "nr", "o.a", "o.b.v", "p",
        "pag", "resp", "t.a.v", "t.o.v", "vgl", "vs",
    ]

    /// How the keyboard capitalizes the next letter. UIKit's own rule knows sentences only, so it leaves the first word
    /// of a list item small, and starts a word after "bijv." or in a line of code with a capital.
    static func capitals(in text: String, at caret: Int) -> UITextAutocapitalizationType {
        let source = text as NSString
        guard caret <= source.length else { return .sentences }
        let line = line(at: caret, in: source)
        let before = source.substring(with: NSRange(location: line.location, length: caret - line.location))
        // Anywhere else the keyboard stays small by itself, and is left alone.
        guard startsSentence(before) else {
            return ChatDraftSyntax.matches(blockStart, in: before).isEmpty || isCode(at: caret, in: text)
                ? .sentences : .words
        }
        // The start of a word a chip is picked with, a path or an address.
        if !ChatDraftSyntax.matches(#"(?:^|\s)[@$/#][^\s]*$"#, in: before).isEmpty { return .none }
        if isCode(at: caret, in: text) { return .none }
        // "1. " ends like a sentence.
        if !ChatDraftSyntax.matches(blockStart, in: before).isEmpty { return .words }
        if before.trimmingCharacters(in: .whitespaces).isEmpty { return carriesOn(source, before: line) }
        guard let last = before.last, last == " " || last == "\u{a0}" else { return .sentences }
        let words = before.trimmingCharacters(in: .whitespaces)
        if words.hasSuffix("...") || words.hasSuffix("…") { return .none }
        guard words.hasSuffix("."), let word = words.dropLast().split(whereSeparator: \.isWhitespace).last else {
            return .sentences
        }
        let spelled = word.drop { !$0.isLetter }.lowercased()
        return abbreviations.contains(spelled) ? .none : .sentences
    }

    /// The word in `range` where `correction` only gives it the capital this place does not ask for. UIKit's autocorrect
    /// goes by its own idea of a sentence, whatever the keyboard was told.
    static func uncapitalized(in text: String, range: NSRange, correction: String) -> String? {
        let source = text as NSString
        guard range.length > 0, NSMaxRange(range) <= source.length else { return nil }
        let word = source.substring(with: range)
        guard let first = word.first, first.isLowercase, correction.hasPrefix(first.uppercased() + word.dropFirst()),
            !correction.dropFirst(word.count).contains(where: \.isLetter),
            capitals(in: text, at: range.location) == .none
        else { return nil }
        return word
    }

    /// Nothing but the marks a list item, a quote or a heading starts with.
    private static let blockStart = #"^\s*(?:(?:>|#{1,6}|[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)+$"#

    /// Whether UIKit would start the word at the end of `before` with a capital.
    private static func startsSentence(_ before: String) -> Bool {
        let words = before.split(separator: " ", omittingEmptySubsequences: false).dropLast().joined(separator: " ")
            .trimmingCharacters(in: .whitespaces)
        guard let last = words.last else { return true }
        return ".!?…".contains(last)
    }

    /// A line under one that ends on a comma goes on with its sentence.
    private static func carriesOn(_ source: NSString, before line: NSRange) -> UITextAutocapitalizationType {
        guard line.location > 1 else { return .sentences }
        return source.character(at: line.location - 2) == 0x2C ? .none : .sentences
    }

    // MARK: Places

    static func line(at place: Int, in source: NSString) -> NSRange {
        var start = place
        while start > 0, source.character(at: start - 1) != 0x0A { start -= 1 }
        var end = place
        while end < source.length, source.character(at: end) != 0x0A { end += 1 }
        return NSRange(location: start, length: end - start)
    }

    /// Whether the caret stands in the body of a code block, also one nobody closed yet.
    static func isFence(at place: Int, in text: String) -> Bool {
        guard text.contains("```") || text.contains("~~~") else { return false }
        let source = text as NSString
        var fence: String?
        source.enumerateSubstrings(
            in: NSRange(location: 0, length: line(at: place, in: source).location), options: .byLines
        ) { line, _, _, _ in
            guard let mark = ChatDraftSyntax.matches(#"^\s*(`{3,}|~{3,})"#, in: line ?? "").first else { return }
            let found = ((line ?? "") as NSString).substring(with: mark.range(at: 1))
            if let open = fence {
                let rest = (line ?? "").trimmingCharacters(in: .whitespaces)
                if rest == found, found.first == open.first, found.count >= open.count { fence = nil }
            } else {
                fence = found
            }
        }
        guard let fence else { return false }
        // The line that closes it is no body.
        return !source.substring(with: line(at: place, in: source)).trimmingCharacters(in: .whitespaces).hasPrefix(
            fence)
    }

    /// Whether the caret stands in code. A backtick nobody closed yet counts, since whoever types after it writes code.
    static func isCode(at place: Int, in text: String) -> Bool {
        guard text.contains("`") || text.contains("~~~") else { return false }
        if isFence(at: place, in: text) { return true }
        let source = text as NSString
        let line = line(at: place, in: source)
        let before = source.substring(with: NSRange(location: line.location, length: place - line.location))
        return before.filter { $0 == "`" }.count % 2 != 0
    }
}
