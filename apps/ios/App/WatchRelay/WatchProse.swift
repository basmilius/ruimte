import Foundation
import RuimtePulsar
import RuimteWatchLink

/// Turns the end of a chat into the little a watch can show.
enum WatchProse {
    static let answerLimit = 2_000
    static let questionLimit = 300

    /// What the person asked last and what the agent said last since then.
    static func chat(_ items: [ChatItem], running: Bool) -> WatchChat {
        var asked: String?
        var answered: String?
        for item in items {
            switch item {
            case .user(let user):
                asked = user.text
                answered = nil
            case .assistant(let assistant) where assistant.parentToolUseId.present == nil && !assistant.text.isEmpty:
                answered = assistant.text
            default: break
            }
        }
        let question = asked.map { readable($0, limit: questionLimit) }
        let answer = answered.map { readable($0, limit: answerLimit) }
        return WatchChat(
            asked: question.flatMap { filled($0.text) }, answered: answer.flatMap { filled($0.text) },
            shortened: answer?.shortened ?? false, running: running)
    }

    /// Prose without the blocks a watch has no room for: code, diagrams, tables and pictures. Bold, italic and inline
    /// code stay as Markdown.
    static func readable(_ markdown: String, limit: Int) -> (text: String, shortened: Bool) {
        var lines: [String] = []
        var fence: String?
        var shortened = false
        for line in markdown.components(separatedBy: .newlines) {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if let open = fence {
                if trimmed.hasPrefix(open), trimmed.allSatisfy({ $0 == open.first }) { fence = nil }
                continue
            }
            if let mark = ["`", "~"].first(where: { trimmed.hasPrefix(String(repeating: $0, count: 3)) }) {
                fence = String(trimmed.prefix { String($0) == mark })
                shortened = true
                continue
            }
            if trimmed.hasPrefix("|") || trimmed.hasPrefix("![") {
                shortened = true
                continue
            }
            if trimmed.isEmpty, lines.last?.isEmpty ?? true { continue }
            lines.append(plain(line, trimmed))
        }
        let text = lines.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
        guard text.count > limit else { return (text, shortened) }
        let head = text.prefix(limit)
        let end = head.lastIndex(where: \.isWhitespace) ?? head.endIndex
        return (head[..<end].trimmingCharacters(in: .whitespacesAndNewlines) + "…", true)
    }

    private static func plain(_ line: String, _ trimmed: String) -> String {
        let hashes = trimmed.prefix { $0 == "#" }.count
        if (1...6).contains(hashes), trimmed.dropFirst(hashes).first == " " {
            return "**\(trimmed.dropFirst(hashes + 1).replacingOccurrences(of: "**", with: ""))**"
        }
        for mark in ["- ", "* ", "+ "] where trimmed.hasPrefix(mark) {
            return line.prefix { $0 == " " } + "• " + trimmed.dropFirst(2)
        }
        return line
    }

    private static func filled(_ text: String) -> String? { text.isEmpty ? nil : text }
}
