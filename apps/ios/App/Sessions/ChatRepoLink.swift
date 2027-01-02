import Foundation

/// A pull request or an issue on GitHub, read from its address alone, as `repo-link.ts` of `@adecore/agents-react`
/// reads it.
struct ChatRepoLink: Hashable, Sendable {
    let pull: Bool
    let number: String
    /// The repository and the number, which is what a chip shows whatever the text of the link says.
    let label: String

    var icon: String { pull ? "git-pull-request" : "circle-dot" }

    init?(_ url: String) {
        // The address a browser would open, so a path that climbs out of the repository names no pull request.
        let address = URL(string: url)?.standardized.absoluteString ?? ""
        let pattern =
            /https:\/\/(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)\/(pull|issues)\/(\d{1,10})(?:[\/?#].*)?/
            .ignoresCase().asciiOnlyWordCharacters().asciiOnlyDigits()
        guard let match = address.wholeMatch(of: pattern) else { return nil }
        pull = match.3.lowercased() == "pull"
        number = String(match.4)
        label = "\(match.2)#\(match.4)"
    }

    /// The words of a link that say more than the chip does, or nil for an address, a number or the name of the
    /// repository in any of the ways people write one.
    func words(_ text: String) -> String? {
        let words = text.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        if words.isEmpty || words.wholeMatch(of: /(?:https?:\/\/)?(?:www\.)?github\.com\/\S*/.ignoresCase()) != nil {
            return nil
        }
        let named = words.wholeMatch(
            of: /(?:(?:pr|pull request|pull|issue)\s*)?(?:(?:[\w.-]+\/)?[\w.-]+(?:\s*#|\s+))?#?(\d+)/.ignoresCase())
        return named.map { String($0.1) } == number ? nil : words
    }
}
