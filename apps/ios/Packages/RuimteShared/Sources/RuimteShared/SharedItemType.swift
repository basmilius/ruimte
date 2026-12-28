import UniformTypeIdentifiers

/// How one item of a share is read, by the types it offers.
public enum SharedItemType: Equatable, Sendable {
    /// A file, asked for in this type.
    case file(String)
    /// A file offered only by its address.
    case fileAddress
    case link
    case text(String)

    /// Nil for an item a message cannot hold.
    public init?(offering identifiers: [String]) {
        let types = identifiers.compactMap { UTType($0) }
        let contents = types.filter { $0.conforms(to: .data) && !$0.conforms(to: .url) }
        let media = contents.filter { type in
            [UTType.image, .movie, .audio, .pdf].contains { type.conforms(to: $0) }
        }
        if types.contains(.fileURL) {
            self = Self.preferred(media.isEmpty ? contents : media).map { .file($0.identifier) } ?? .fileAddress
        } else if let type = Self.preferred(media) {
            self = .file(type.identifier)
        } else if types.contains(where: { $0.conforms(to: .url) }) {
            self = .link
        } else if let type = contents.first(where: { $0 == .utf8PlainText })
            ?? contents.first(where: { $0.conforms(to: .plainText) })
        {
            self = .text(type.identifier)
        } else if let type = contents.first {
            self = .file(type.identifier)
        } else {
            return nil
        }
    }

    /// A picture every agent can read before the format the phone keeps it in.
    private static func preferred(_ types: [UTType]) -> UTType? {
        types.first { $0 == .png || $0 == .jpeg } ?? types.first
    }
}
