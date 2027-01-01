import Foundation

struct MarkdownBlock: Sendable, Equatable {
    enum Kind: Sendable, Equatable {
        case paragraph
        case heading(Int)
        case code(String)
        case quote, list, table, rule
    }
    let kind: Kind
    var text: String
    var rows: [[String]] = []
    var children: [MarkdownBlock] = []
    var marker = ""
    var checked: Bool?
    /// Whether a code block's fence was closed, which a reply still streaming has not done yet.
    var closed = true

    /// The gap between the items of a list, which stand closer than the blocks of a message do.
    static let itemSpacing: CGFloat = 6

    static func grouped(_ blocks: [MarkdownBlock]) -> [[MarkdownBlock]] {
        var groups: [[MarkdownBlock]] = []
        for block in blocks {
            if block.kind == .list, let last = groups.last?.last, last.kind == .list {
                groups[groups.count - 1].append(block)
            } else {
                groups.append([block])
            }
        }
        return groups
    }

    static func parse(_ markdown: String) -> [MarkdownBlock] {
        let lines = MarkdownLines.normalized(markdown).components(separatedBy: "\n")
        var result: [MarkdownBlock] = []
        var index = 0
        var paragraph: [String] = []
        func flush() {
            if !paragraph.isEmpty {
                result.append(MarkdownBlock(kind: .paragraph, text: paragraph.joined(separator: "\n")))
                paragraph = []
            }
        }
        while index < lines.count {
            let line = lines[index]
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if MarkdownInline.isReferenceDefinition(line) {
                flush()
            } else if let fence = MarkdownSegments.fence(line) {
                flush()
                let language = String(trimmed.dropFirst(fence.count)).trimmingCharacters(in: .whitespaces)
                index += 1
                var code: [String] = []
                while index < lines.count && !MarkdownSegments.closes(lines[index], fence: fence) {
                    code.append(lines[index])
                    index += 1
                }
                let closed = index < lines.count
                result.append(MarkdownBlock(kind: .code(language), text: code.joined(separator: "\n"), closed: closed))
            } else if line.contains("|"), index + 1 < lines.count,
                tableDivider(lines[index + 1], columns: cells(line).count)
            {
                flush()
                var rows = [cells(line)]
                index += 2
                while index < lines.count && lines[index].contains("|") && !lines[index].isEmpty {
                    rows.append(cells(lines[index]))
                    index += 1
                }
                index -= 1
                result.append(MarkdownBlock(kind: .table, text: "", rows: rows))
            } else if trimmed.isEmpty {
                flush()
            } else if trimmed.hasPrefix("#"), let space = trimmed.firstIndex(of: " "),
                trimmed[..<space].allSatisfy({ $0 == "#" }), trimmed.distance(from: trimmed.startIndex, to: space) <= 6
            {
                flush()
                result.append(
                    MarkdownBlock(
                        kind: .heading(trimmed.distance(from: trimmed.startIndex, to: space)),
                        text: String(trimmed[trimmed.index(after: space)...])))
            } else if trimmed.hasPrefix(">") {
                flush()
                var quote: [String] = []
                while index < lines.count {
                    let current = lines[index].trimmingCharacters(in: .whitespaces)
                    guard current.hasPrefix(">") else { break }
                    let content = String(current.dropFirst())
                    quote.append(content.hasPrefix(" ") ? String(content.dropFirst()) : content)
                    index += 1
                }
                index -= 1
                result.append(
                    MarkdownBlock(
                        kind: .quote, text: quote.joined(separator: "\n"),
                        children: parse(quote.joined(separator: "\n"))))
            } else if ["-", "*", "_"].contains(String(trimmed.prefix(1))),
                trimmed.filter({ !$0.isWhitespace }).count >= 3, Set(trimmed.filter { !$0.isWhitespace }).count == 1
            {
                flush()
                result.append(MarkdownBlock(kind: .rule, text: ""))
            } else if let item = listItem(line) {
                flush()
                var content = [item.content]
                index += 1
                while index < lines.count {
                    let next = lines[index]
                    let indentation = next.prefix(while: { $0 == " " || $0 == "\t" }).count
                    if let nextItem = listItem(next), nextItem.indent <= item.indent { break }
                    if !next.trimmingCharacters(in: .whitespaces).isEmpty && indentation <= item.indent { break }
                    if next.isEmpty, index + 1 < lines.count, !lines[index + 1].hasPrefix(" ") { break }
                    content.append(String(next.dropFirst(min(indentation, item.contentIndent))))
                    index += 1
                }
                index -= 1
                result.append(
                    MarkdownBlock(
                        kind: .list, text: item.content, children: parse(content.joined(separator: "\n")),
                        marker: item.marker, checked: item.checked))
            } else {
                paragraph.append(line)
            }
            index += 1
        }
        flush()
        return result
    }

    private static func cells(_ line: String) -> [String] {
        var result: [String] = []
        var cell = ""
        var escaped = false
        var code = false
        for character in line {
            if character == "|" && !escaped && !code {
                result.append(cell.trimmingCharacters(in: .whitespaces))
                cell = ""
            } else {
                // The inline parser drops the backslash of an escaped pipe, except in code, where it reads as written.
                if character == "|" && code && cell.last == "\\" { cell.removeLast() }
                cell.append(character)
            }
            if character == "`" && (code || !escaped) { code.toggle() }
            escaped = character == "\\" && !escaped
        }
        result.append(cell.trimmingCharacters(in: .whitespaces))
        if result.first == "" { result.removeFirst() }
        if result.last == "" { result.removeLast() }
        return result
    }

    private static func tableDivider(_ line: String, columns: Int) -> Bool {
        let values = cells(line)
        return !values.isEmpty && values.count == columns
            && values.allSatisfy { $0.contains("-") && $0.allSatisfy { "-: ".contains($0) } }
    }

    private static let listPattern = try! NSRegularExpression(
        pattern: #"^([ \t]*)([-+*]|\d+[.)])\s+(\[[ xX]\]\s+)?(.*)$"#)
    private static func listItem(_ line: String) -> (
        indent: Int, contentIndent: Int, marker: String, content: String, checked: Bool?
    )? {
        let value = line as NSString
        guard let match = listPattern.firstMatch(in: line, range: NSRange(location: 0, length: value.length)) else {
            return nil
        }
        let task = match.range(at: 3)
        return (
            match.range(at: 1).length, match.range(at: 4).location,
            value.substring(with: match.range(at: 2)), value.substring(with: match.range(at: 4)),
            task.location == NSNotFound ? nil : value.substring(with: task).lowercased().contains("x")
        )
    }
}

enum MarkdownLines {
    /// The line endings of Windows as plain ones. Swift reads "\r\n" as one character, so no line would end at it.
    static func normalized(_ text: String) -> String {
        text.utf8.contains(0x0D) ? text.replacingOccurrences(of: "\r\n", with: "\n") : text
    }
}

enum MarkdownSegments {
    static func fence(_ line: String) -> String? {
        guard line.prefix(while: { $0 == " " }).count <= 3 else { return nil }
        let trimmed = line.trimmingCharacters(in: .whitespaces)
        guard let first = trimmed.first, first == "`" || first == "~" else { return nil }
        let run = String(trimmed.prefix(while: { $0 == first }))
        // Backticks further on make the line inline code, such as ```npm install```.
        if first == "`" && trimmed.dropFirst(run.count).contains("`") { return nil }
        return run.count >= 3 ? run : nil
    }

    static func closes(_ line: String, fence: String) -> Bool {
        let trimmed = line.trimmingCharacters(in: .whitespaces)
        return line.prefix(while: { $0 == " " }).count <= 3 && trimmed.count >= fence.count
            && trimmed.allSatisfy { $0 == fence.first }
    }

    static func split(_ markdown: String) -> [String] {
        let text = MarkdownLines.normalized(markdown)
        // Reference definitions can change the interpretation of an earlier paragraph.
        if text.range(of: #"(?m)^ {0,3}\[[^\]]+\]:"#, options: .regularExpression) != nil { return [text] }
        let lines = text.components(separatedBy: "\n")
        var chunks: [String] = []
        var current: [String] = []
        var openFence: String?
        for index in lines.indices {
            let line = lines[index]
            if let opened = openFence {
                if closes(line, fence: opened) { openFence = nil }
            } else if let opened = fence(line) {
                openFence = opened
            }
            current.append(line)
            if line.isEmpty, openFence == nil, index + 1 < lines.count {
                let next = lines[index + 1]
                let continues =
                    next.hasPrefix(" ") || next.hasPrefix("\t")
                    || next.range(of: #"^(?:[-+*]|\d+[.)])\s"#, options: .regularExpression) != nil
                if !next.isEmpty && !continues {
                    // The empty lines a text opens with, as the one after a card does, are no part of their own.
                    if !current.allSatisfy(isBlank) { chunks.append(current.joined(separator: "\n") + "\n") }
                    current = []
                }
            }
        }
        if !current.isEmpty { chunks.append(current.joined(separator: "\n")) }
        return chunks
    }

    /// Every chunk but the one still growing. A section title waits for the chunk under it, so it never sits
    /// alone above a chunk that is still streaming.
    static func settled(_ text: String) -> [String] {
        var chunks = Array(split(text).dropLast())
        while let last = chunks.popLast() {
            let kept = withoutTrailingTitles(last)
            if !kept.isEmpty { chunks.append(kept) }
            if kept == last { break }
        }
        return chunks
    }

    static func withoutTrailingTitles(_ chunk: String) -> String {
        let lines = chunk.components(separatedBy: "\n")
        var end = lines.count
        for index in lines.indices.reversed() {
            let line = lines[index]
            if isBlank(line) { continue }
            guard isTitle(line, after: index > 0 ? lines[index - 1] : nil) else { break }
            end = index
        }
        if end == lines.count { return chunk }
        return lines[..<end].map { $0 + "\n" }.joined()
    }

    /// An ATX heading, or a line of only bold text, which models write as a heading too.
    static func isTitle(_ line: String, after previous: String?) -> Bool {
        if line.range(of: #"^ {0,3}#{1,6}(?:[ \t]|$)"#, options: .regularExpression) != nil { return true }
        // A bold line right under a line of text continues that paragraph.
        if let previous, !isBlank(previous) { return false }
        return line.range(of: #"^ {0,3}\*\*(?:[^*]|\*(?!\*))+\*\*:?[ \t]*$"#, options: .regularExpression) != nil
    }

    static func isBlank(_ line: String) -> Bool { line.allSatisfy { $0 == " " || $0 == "\t" } }
}

/// A part of a paragraph: its text, or a picture that stands in it and is drawn on its own.
enum MarkdownPiece: Equatable {
    case text(String)
    case file(path: String, name: String)
    case web(URL, name: String)

    // Code, escaped characters and links come first, so a picture inside one stays part of the text. A target may hold
    // spaces and pairs of parentheses, as the names of screenshots do.
    private static let pattern = try! NSRegularExpression(
        pattern: #"(?<!`)(`+)(?!`)[\s\S]+?(?<!`)\1(?!`)|\\[\s\S]"#
            + #"|\[(?:!\[[^\]]*\]|[^\[\]])*\](?:\((?:[^()\n]|\([^()\n]*\))*\)|\[[^\]]*\])"#
            + #"|(\*{0,3})!\[((?:[^\[\]]|\[[^\[\]]*\])*)\]\(((?:[^()\n]|\([^()\n]*\))+)\)\2"#)

    /// The pieces of a paragraph in order. A picture whose target leads nowhere stays in the text around it.
    static func split(_ paragraph: String, cwd: String?) -> [Self] {
        guard paragraph.contains("![") else { return [.text(paragraph)] }
        let source = paragraph as NSString
        var pieces: [Self] = []
        var end = 0
        func addText(upTo location: Int) {
            let text = source.substring(with: NSRange(location: end, length: location - end))
                .trimmingCharacters(in: .whitespacesAndNewlines)
            if !text.isEmpty { pieces.append(.text(text)) }
        }
        for match in pattern.matches(in: paragraph, range: NSRange(location: 0, length: source.length)) {
            guard match.range(at: 4).location != NSNotFound,
                let picture = picture(
                    source.substring(with: match.range(at: 4)), name: source.substring(with: match.range(at: 3)),
                    cwd: cwd)
            else { continue }
            addText(upTo: match.range.location)
            pieces.append(picture)
            end = NSMaxRange(match.range)
        }
        guard end > 0 else { return [.text(paragraph)] }
        addText(upTo: source.length)
        return pieces
    }

    private static func picture(_ target: String, name: String, cwd: String?) -> Self? {
        if let cwd, let file = ChatFileReference.parse(target, cwd: cwd, explicit: true) {
            return .file(path: file.path, name: name)
        }
        guard let url = URL(string: target), ["http", "https"].contains(url.scheme) else { return nil }
        return .web(url, name: name)
    }
}

actor MarkdownBlockCache {
    private var cached: [String: [MarkdownBlock]] = [:]
    /// `open` for a text that is still written, whose last words may be half of something.
    func parse(_ text: String, open: Bool = false) -> [MarkdownBlock] {
        var next: [String: [MarkdownBlock]] = [:]
        var blocks: [MarkdownBlock] = []
        for segment in MarkdownSegments.split(text) {
            let parsed = cached[segment] ?? MarkdownBlock.parse(segment)
            next[segment] = parsed
            blocks += parsed
        }
        cached = next
        return open ? MarkdownOpenEnd.closed(blocks) : blocks
    }
}

/// Reads the end of a text that is still written as what it is about to be: bold words are bold and a link is its
/// words before the marks that close them are there, and the first lines of a table wait until it is one.
enum MarkdownOpenEnd {
    static func closed(_ blocks: [MarkdownBlock]) -> [MarkdownBlock] {
        guard var last = blocks.last else { return blocks }
        switch last.kind {
        case .code, .rule: return blocks
        case .list, .quote: last.children = closed(last.children)
        case .table:
            guard let row = last.rows.indices.last, let cell = last.rows[row].indices.last else { return blocks }
            last.rows[row][cell] = closed(last.rows[row][cell])
        case .paragraph:
            var lines = last.text.components(separatedBy: "\n")
            // The line after a header is empty until its first mark comes.
            let written = lines.lastIndex { !$0.allSatisfy(\.isWhitespace) } ?? lines.endIndex
            if written < lines.endIndex, lines[written].drop(while: \.isWhitespace).hasPrefix("|") {
                lines.removeSubrange((written + 1)...)
            }
            while lines.last?.drop(while: \.isWhitespace).hasPrefix("|") == true { lines.removeLast() }
            if lines.isEmpty { return Array(blocks.dropLast()) }
            last.text = closed(lines.joined(separator: "\n"))
        case .heading: last.text = closed(last.text)
        }
        return blocks.dropLast() + [last]
    }

    /// Closes the marks a line of text leaves open, and leaves out the ones nothing follows yet.
    static func closed(_ text: String) -> String {
        var output = Array(text)
        var open: [(mark: String, at: Int)] = []
        var index = 0
        while index < output.count {
            let character = output[index]
            var end = index + 1
            switch character {
            case "\\": end += 1
            case "`":
                while end < output.count, output[end] == character { end += 1 }
                let mark = String(output[index..<end])
                if let close = closing(mark, in: output, from: end) {
                    end = close
                } else {
                    // Everything after it is code.
                    open.append((mark, index))
                    end = output.count
                }
            case "*", "_", "~":
                while end < output.count, output[end] == character { end += 1 }
                let mark = String(output[index..<end])
                let before = index > 0 ? output[index - 1] : " "
                if open.last?.mark == mark, !before.isWhitespace {
                    open.removeLast()
                } else if end == output.count || !output[end].isWhitespace, !before.isLetter, !before.isNumber,
                    character != "~" || mark.count == 2
                {
                    open.append((mark, index))
                }
            case "[": open.append(("[", index))
            case "]":
                guard let start = open.lastIndex(where: { $0.mark == "[" }) else { break }
                let label = open[start].at
                open.removeSubrange(start...)
                guard end < output.count, output[end] == "(" else { break }
                if let close = output[end...].firstIndex(of: ")") {
                    end = close + 1
                } else {
                    // Half an address.
                    output.removeSubrange(index...)
                    output.remove(at: label)
                }
            default: break
            }
            index = end
        }
        guard !open.isEmpty else { return String(output) }
        var tail = 0
        while tail < output.count, output[output.count - 1 - tail].isWhitespace { tail += 1 }
        let space = output.suffix(tail)
        output.removeLast(tail)
        for (mark, at) in open.reversed() {
            if mark == "[" || at + mark.count >= output.count {
                output.removeSubrange(at..<min(output.count, at + mark.count))
            } else {
                output += mark
            }
        }
        return String(output + space)
    }

    private static func closing(_ mark: String, in text: [Character], from start: Int) -> Int? {
        var index = start
        while index < text.count {
            guard text[index] == "`" else {
                index += 1
                continue
            }
            let run = text[index...].prefix { $0 == "`" }.count
            index += run
            if run == mark.count { return index }
        }
        return nil
    }
}

enum MarkdownInline {
    static func isReferenceDefinition(_ line: String) -> Bool {
        line.range(of: #"^ {0,3}\[[^\]]+\]:\s*\S"#, options: .regularExpression) != nil
    }

    static func references(_ text: String) -> String {
        guard text.contains("]:") else { return "" }
        return MarkdownLines.normalized(text).components(separatedBy: "\n").filter(isReferenceDefinition).joined(
            separator: "\n")
    }

    static func parse(_ text: String, references: String = "") -> AttributedString {
        let source = references.isEmpty ? text : text + "\n\n" + references
        return
            (try? AttributedString(
                markdown: source,
                options: .init(interpretedSyntax: references.isEmpty ? .inlineOnlyPreservingWhitespace : .full)))
            ?? AttributedString(text)
    }
}
