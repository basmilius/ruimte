import Foundation

/// How the messages between the iPhone and the watch are written. The two apps update apart, so a message only gains
/// optional fields and new words: a reader skips a field it does not know and keeps a word it does not know as unknown.
public enum WatchLink {
    public static let version = 1
    /// The key of the latest state in the application context, whose values must be property list types.
    public static let contextKey = "ruimte"
    /// WatchConnectivity refuses a message above 65,536 bytes.
    public static let messageLimit = 60_000
    /// How long after the tap the iPhone may still send an answer to the machine.
    public static let answerWindow: TimeInterval = 20
    /// How long the watch waits for the iPhone. Longer than the window, so an answer it gave up on cannot land later.
    public static let replyTimeout: TimeInterval = 25

    public static func encode(_ value: some Encodable) throws -> Data { try JSONEncoder().encode(value) }

    public static func decode<Value: Decodable>(_ type: Value.Type, from data: Data) throws -> Value {
        try JSONDecoder().decode(type, from: data)
    }
}

/// A word on the wire, which reads as `unknown` when a newer counterpart sends one this version lacks.
public protocol WatchWord: RawRepresentable, Codable, Hashable, Sendable where RawValue == String {
    static var unknown: Self { get }
}

extension WatchWord {
    public init(from decoder: any Decoder) throws {
        let word = try decoder.singleValueContainer().decode(String.self)
        self = Self(rawValue: word) ?? .unknown
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(rawValue)
    }
}

/// A list whose unreadable entries are left out, so one row of a newer counterpart does not cost the whole state.
struct ReadableEntries<Entry: Decodable>: Decodable {
    private struct Attempt: Decodable {
        let entry: Entry?
        init(from decoder: any Decoder) throws { entry = try? Entry(from: decoder) }
    }

    let entries: [Entry]

    init(from decoder: any Decoder) throws {
        entries = try decoder.singleValueContainer().decode([Attempt].self).compactMap(\.entry)
    }
}

extension KeyedDecodingContainer {
    func entries<Entry: Decodable>(_ type: Entry.Type, forKey key: Key) throws -> [Entry] {
        try decodeIfPresent(ReadableEntries<Entry>.self, forKey: key)?.entries ?? []
    }
}
