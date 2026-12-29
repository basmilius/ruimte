import Foundation

/// What a thought shows on its one line, as `splitThought` and `thoughtLine` of `@adecore/agents-react` read it.
enum ChatThought {
    // A line that is nothing but bold, the way a model titles a stretch of its reasoning.
    private static var headingLine: Regex<(Substring, Substring)> { #/^[ \t]*\*\*([^*\n]+?)\*\*[ \t]*$/# }
    private static var listMarker: Regex<Substring> { #/(?m)^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/# }
    // A sentence ends on a stop with white space after it, so `a.ts` and `1.5` stay whole.
    private static var sentenceEnd: Regex<Substring> { #/[.!?]["'”’)\]]*(?=\s)/# }

    /// The thought as one line of plain text: the marks gone and every run of white space one space.
    static func flatten(_ text: String) -> String {
        stripMarkdown(text.replacing(listMarker, with: ""))
            .replacing(#/\s+/#, with: " ")
            .trimmingCharacters(in: .whitespaces)
    }

    /// A finished thought as the line it folds to and what opening that line adds: the heading it opens with or its
    /// first sentence, and the rest as Markdown. A thought of one sentence has nothing more to open.
    static func split(_ text: String) -> (title: String, body: String) {
        let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let first = words.prefix { $0 != "\n" }
        if let heading = heading(first) {
            return (flatten(String(heading)), rest(of: words, after: first.endIndex))
        }
        let sentence = words.firstMatch(of: sentenceEnd)?.range.upperBound ?? words.endIndex
        let paragraph = words.firstMatch(of: #/\n[ \t]*\n/#)?.range.lowerBound ?? words.endIndex
        let end = min(sentence, paragraph)
        let lead = String(words[..<end])
        return (
            flatten(lead).replacing("**", with: ""), cutsMark(lead) ? words : rest(of: words, after: end)
        )
    }

    private static func rest(of words: String, after end: String.Index) -> String {
        String(words[end...]).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// Whether a cut leaves a mark open, which would show in the title and break the rest.
    private static func cutsMark(_ text: String) -> Bool {
        ["**", "`"].contains { text.components(separatedBy: $0).count % 2 == 0 }
    }

    /// What the model is thinking about now: the heading of the last stretch it titled, or the first sentence of a
    /// thought that titles nothing.
    static func line(_ text: String) -> String {
        if let last = text.split(separator: "\n", omittingEmptySubsequences: false).compactMap(heading).last {
            return flatten(String(last))
        }
        let flat = flatten(text)
        guard let end = flat.firstMatch(of: sentenceEnd) else { return flat }
        return String(flat[..<end.range.upperBound])
    }

    private static func heading(_ line: Substring) -> Substring? {
        line.wholeMatch(of: headingLine)?.output.1
    }

    static func stripMarkdown(_ text: String) -> String {
        text
            .replacing(#/(?m)^ *```[^\n]*\n?/#, with: "")
            .replacing(#/(?m)^ *#{1,6} +/#, with: "")
            .replacing(#/(?m)^ *> ?/#, with: "")
            .replacing(#/!\[([^\]]*)\]\([^)]*\)/#) { String($0.output.1) }
            .replacing(#/\[([^\]]*)\]\([^)]*\)/#) { String($0.output.1) }
            .replacing(#/(\*\*|__)(?=\S)([\s\S]*?\S)\1/#) { String($0.output.2) }
            .replacing(#/\*(?=\S)([^*\n]*\S)\*/#) { String($0.output.1) }
            .replacing(#/`+([^`]+)`+/#) { String($0.output.1) }
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
