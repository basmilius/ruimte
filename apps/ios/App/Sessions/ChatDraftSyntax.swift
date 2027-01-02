import Foundation
import Synchronization

struct ChatDraftToken: Equatable {
    let range: NSRange
    /// The path, the skill's name or, for a `#` reference, its id.
    let value: String
    let kind: String
}

struct ChatDraftQuery: Equatable, Hashable {
    let kind: String
    let text: String
    let range: NSRange
}

enum ChatDraftSyntax {
    private static let expressions = Mutex<[String: NSRegularExpression]>([:])

    /// The punctuation that ends a token, as the shared composer's `TOKEN_END`: "open @a.ts." mentions a.ts.
    private static let tokenEnd = #"[.,;:!?)\]}"'\x{201D}\x{2019}]"#

    static func query(in written: String, selection: NSRange, outside quotes: [ChatQuote] = []) -> ChatDraftQuery? {
        let text = hiding(quotes.map(\.question), in: written)
        let source = text as NSString
        guard selection.length == 0, selection.location > 0, selection.location <= source.length else { return nil }
        let prefix = source.substring(to: selection.location)
        guard let match = matches(#"(?:^|\s)([@$/#])([^\s@$]*)$"#, in: prefix).last else { return nil }
        let kind = (prefix as NSString).substring(with: match.range(at: 1))
        let start = match.range(at: 1).location
        if kind == "/" && !source.substring(to: start).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return nil
        }
        let typed = (prefix as NSString).substring(with: match.range(at: 2))
        // A `# ` heading, `#123` and a bare `#` stay text, and so does `#Admin?` once its punctuation closed it.
        if kind == "#"
            && (matches(#"^\p{L}"#, in: typed).isEmpty
                || !matches(tokenEnd + "$", in: typed).isEmpty)
        {
            return nil
        }
        let range = NSRange(location: start, length: selection.location - start)
        guard !codeRanges(in: text).contains(where: { NSIntersectionRange($0, range).length > 0 }) else { return nil }
        let line = prefix.components(separatedBy: "\n").last ?? ""
        if line.filter({ $0 == "`" }).count % 2 != 0 { return nil }
        return ChatDraftQuery(kind: kind, text: typed, range: range)
    }

    static func matches(_ pattern: String, in text: String) -> [NSTextCheckingResult] {
        let expression = expressions.withLock { cached -> NSRegularExpression? in
            if let expression = cached[pattern] { return expression }
            guard let expression = try? NSRegularExpression(pattern: pattern) else { return nil }
            // Picked names create patterns too, so the cache must not retain every name used in a session.
            if cached.count >= 128 { cached.removeAll(keepingCapacity: true) }
            cached[pattern] = expression
            return expression
        }
        guard let expression else { return [] }
        return expression.matches(in: text, range: NSRange(location: 0, length: (text as NSString).length))
    }

    /// `text` with every question of a draft as plain letters, each place where it was. A question leaves as a blockquote,
    /// so a code fence it leaves open says nothing about the lines under it.
    static func hiding(_ questions: [NSRange], in text: String) -> String {
        guard !questions.isEmpty else { return text }
        let hidden = NSMutableString(string: text)
        let whole = NSRange(location: 0, length: hidden.length)
        for question in questions.map({ NSIntersectionRange($0, whole) }) {
            hidden.replaceCharacters(in: question, with: String(repeating: "x", count: question.length))
        }
        return hidden as String
    }

    static func codeRanges(in text: String) -> [NSRange] {
        matches(#"(?m)^\s*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^\s*\1\s*$|\z)|(`+)[^`\n]*?\2"#, in: text).map(\.range)
    }

    /// Whether the character at `index` closes a token: the end of the text, whitespace or closing punctuation.
    static func endsToken(at index: Int, in source: NSString) -> Bool {
        guard index < source.length else { return true }
        return !matches(
            #"^(?:\s|"# + tokenEnd + ")$", in: source.substring(with: NSRange(location: index, length: 1))
        ).isEmpty
    }

    /// Where the picked files, skills and references sit in the text, longest first when one prefixes another. A
    /// reference is spelled by the name it was picked with and carries its id. A skill Ruimte ships is spelled by its
    /// title in a draft and by its name in what was sent (`skillsByName`); its token carries the name either way. The
    /// words of a question were written elsewhere, so none in `quotes` counts.
    static func tokens(
        in text: String, mentions: [String], skills: [String], references: [ChatDraftReference] = [],
        outside quotes: [ChatQuote] = [], skillsByName: Bool = false
    ) -> [ChatDraftToken] {
        guard !mentions.isEmpty || !skills.isEmpty || !references.isEmpty else { return [] }
        let questions = quotes.map(\.question)
        let closed = codeRanges(in: hiding(questions, in: text)) + questions
        let choices =
            mentions.map { ("@", $0, $0) }
            + skills.map { ("$", skillsByName ? $0 : RuimteSkillNames.spelled($0), $0) }
            + references.map { ("#", $0.title, $0.id) }
        var found: [ChatDraftToken] = []
        for (kind, spelled, value) in choices.sorted(by: { $0.1.count > $1.1.count }) where !spelled.isEmpty {
            let pattern =
                #"(?<!\S)"# + NSRegularExpression.escapedPattern(for: kind + spelled) + #"(?=$|\s|"# + tokenEnd + ")"
            for match in matches(pattern, in: text) {
                guard !closed.contains(where: { NSIntersectionRange($0, match.range).length > 0 }),
                    !found.contains(where: { NSIntersectionRange($0.range, match.range).length > 0 })
                else { continue }
                found.append(ChatDraftToken(range: match.range, value: value, kind: kind))
            }
        }
        return found.sorted { $0.range.location < $1.range.location }
    }

    /// The draft as it is sent: a skill Ruimte ships stands in it by its title and goes out by its name, which is what
    /// the machine reads.
    static func sent(_ text: String, tokens: [ChatDraftToken]) -> ChatTextRewrite {
        ChatTextRewrite(
            text,
            replacing: tokens.filter { $0.kind == "$" && RuimteSkillNames.title(of: $0.value) != nil }
                .map { ($0.range, "$" + $0.value) })
    }

    /// Sent text taken back into a draft, each skill of Ruimte's among `skills` spelled by its title again.
    static func drafted(_ text: String, skills: [String], outside quotes: [ChatQuote] = []) -> ChatTextRewrite {
        ChatTextRewrite(
            text,
            replacing: tokens(in: text, mentions: [], skills: skills, outside: quotes, skillsByName: true)
                .compactMap { token in RuimteSkillNames.title(of: token.value).map { (token.range, "$" + $0) } })
    }

    /// Where the text spells a model or an account as `@model:<cli>/<id>`, `@model:<cli>:<account>/<id>` or
    /// `@account:<cli>/<id>`, as the shared composer's `namedChipRanges` finds them: by the pattern alone, so a draft
    /// keeps no list of them. The value is what follows the kind, and punctuation after the id ends the sentence,
    /// except a `]` that closes a `[` in the id.
    static func namedTokens(in text: String, outside quotes: [ChatQuote] = []) -> [ChatDraftToken] {
        let source = text as NSString
        let questions = quotes.map(\.question)
        let closed = codeRanges(in: hiding(questions, in: text)) + questions
        // An account runs on no other account.
        let head = #"@(model(?=:)|account(?=:[^:/]*/)):([a-z0-9][a-z0-9-]*(?::[a-z][a-z0-9_-]{0,63})?)"#
        return matches(#"(?<![^\s(\[{"'\x{201C}\x{2018}])"# + head + #"/([^\s`]+)"#, in: text)
            .compactMap { match in
                var id = source.substring(with: match.range(at: 3))
                while let last = id.last, !matches("^" + tokenEnd + "$", in: String(last)).isEmpty,
                    !(last == "]" && id.dropLast().contains("["))
                {
                    id.removeLast()
                }
                guard !id.isEmpty else { return nil }
                let trimmed = match.range(at: 3).length - (id as NSString).length
                let range = NSRange(location: match.range.location, length: match.range.length - trimmed)
                guard !closed.contains(where: { NSIntersectionRange($0, range).length > 0 }) else { return nil }
                let cli = source.substring(with: match.range(at: 2))
                return ChatDraftToken(
                    range: range, value: cli + "/" + id, kind: source.substring(with: match.range(at: 1)))
            }
    }

    /// The picked tokens and the named ones together, in text order; a named token over a picked one is left out.
    static func allTokens(
        in text: String, picked: [ChatDraftToken], outside quotes: [ChatQuote] = []
    ) -> [ChatDraftToken] {
        let named = namedTokens(in: text, outside: quotes).filter { token in
            !picked.contains { NSIntersectionRange($0.range, token.range).length > 0 }
        }
        return (picked + named).sorted { $0.range.location < $1.range.location }
    }

    /// The ids among `references` whose `#name` still stands in the text, in text order and once each.
    static func presentReferences(
        in text: String, references: [ChatDraftReference], outside quotes: [ChatQuote] = []
    ) -> [String] {
        var seen = Set<String>()
        return tokens(in: text, mentions: [], skills: [], references: references, outside: quotes).map(\.value).filter {
            seen.insert($0).inserted
        }
    }

    /// What a pick is spelled as at `selection` in a draft: its name, or the title the draft already has for it, with a
    /// number behind it when another pick goes by that title or the words of the draft would read as the wrong one.
    static func title(
        of id: String, named name: String, beside picked: [ChatDraftReference], in written: String = "",
        at selection: NSRange = NSRange(), mentions: [String] = [], skills: [String] = [],
        outside quotes: [ChatQuote] = []
    ) -> String {
        let text = hiding(quotes.map(\.question), in: written)
        func chips(in text: String, of references: [ChatDraftReference]) -> [Int] {
            tokens(in: text, mentions: mentions, skills: skills, references: references)
                .filter { $0.kind == "#" && $0.value == id }.map(\.range.location)
        }
        let held = picked.first { $0.id == id }?.title
        // Another title would make plain text of the chip it has already.
        if let held, !chips(in: text, of: picked).isEmpty { return held }
        let others = picked.filter { $0.id != id }
        let taken = Set(others.map(\.title))
        func isOnlyChip(_ title: String) -> Bool {
            let placed = insertion(text: text, selection: selection, kind: "#", value: title)
            let start = placed.selection.location - ("#\(title) " as NSString).length
            return chips(in: placed.text, of: others + [ChatDraftReference(id: id, title: title)]) == [start]
        }
        // A number that stands in the draft or in another title would read as that one.
        let spelled = [text] + taken.map { "#" + $0 }
        var number = 2
        while spelled.contains(where: { $0.contains("#\(name) \(number)") }) { number += 1 }
        let titles = [held ?? name, "\(name) \(number)"].filter { !taken.contains($0) }
        // Where no chip can stand, such as in code, a number would only take over words of the draft.
        return titles.first(where: isOnlyChip) ?? held ?? name
    }

    /// The references of one message under the titles its text spells them by now: the name each has today. Where two
    /// share that name, one goes by it and the other keeps the name it was sent under, or a number after the shared
    /// one when a view of the message goes by the sent name today.
    static func respelled(_ references: [ChatDraftReference], sent: [String: String]) -> [ChatDraftReference] {
        var taken = Set(references.map(\.title))
        return references.map { reference in
            let sharing = references.filter { $0.title == reference.title }
            let owner = sharing.first { sent[$0.id] == reference.title } ?? sharing.first
            guard let name = sent[reference.id], owner?.id != reference.id else { return reference }
            var title = name
            var number = 2
            while taken.contains(title) {
                title = "\(reference.title) \(number)"
                number += 1
            }
            taken.insert(title)
            return ChatDraftReference(id: reference.id, title: title)
        }
    }

    /// `text` with each `#name` of `sent`, by id, spelled under the title its reference has in `current`.
    static func renaming(_ text: String, from sent: [String: String], to current: [ChatDraftReference]) -> String {
        let renamed = current.filter { sent[$0.id] != nil && sent[$0.id] != $0.title && !$0.title.isEmpty }
        guard !renamed.isEmpty else { return text }
        let titles = Dictionary(renamed.map { ($0.id, $0.title) }) { first, _ in first }
        // Every sent name takes part, so a renamed one never matches inside a longer name that kept its own.
        let names = sent.map { ChatDraftReference(id: $0.key, title: $0.value) }
        let result = NSMutableString(string: text)
        for token in tokens(in: text, mentions: [], skills: [], references: names).reversed() {
            guard let title = titles[token.value] else { continue }
            result.replaceCharacters(in: token.range, with: "#" + title)
        }
        return result as String
    }

    /// The body with a `#name` in front for each picked reference it no longer spells, so a chat attached beside the
    /// text before `#` existed stays attached.
    static func spelling(_ references: [ChatDraftReference], in body: ChatDraftBody) -> ChatDraftBody {
        let present = Set(presentReferences(in: body.text, references: references, outside: body.quotes))
        let missing = references.filter { !present.contains($0.id) && !$0.title.isEmpty }
        guard !missing.isEmpty else { return body }
        // A question stands on lines of its own.
        let gap = body.quotes.first?.from == 0 ? "\n" : " "
        let lead = ChatTextRewrite(
            body.text,
            replacing: [
                (NSRange(location: 0, length: 0), missing.map { "#" + $0.title }.joined(separator: " ") + gap)
            ])
        return ChatDraftBody(
            text: lead.text,
            pills: body.pills.map { ChatDraftPill(location: lead.place($0.location), upload: $0.upload) },
            quotes: lead.place(body.quotes))
    }

    static func insertion(
        text: String, selection: NSRange, kind: String, value: String, outside quotes: [ChatQuote] = []
    ) -> (
        text: String, selection: NSRange
    ) {
        let source = text as NSString
        let replacing =
            query(in: text, selection: selection, outside: quotes).flatMap { $0.kind == kind ? $0.range : nil }
            ?? selection
        let location = min(max(0, replacing.location), source.length)
        let length = min(max(0, replacing.length), source.length - location)
        let prefix = source.substring(to: location)
        let needsSpace = prefix.last.map { !$0.isWhitespace } ?? false
        let inserted = (needsSpace ? " " : "") + kind + value + " "
        return (
            source.replacingCharacters(in: NSRange(location: location, length: length), with: inserted),
            NSRange(location: location + (inserted as NSString).length, length: 0)
        )
    }
}
