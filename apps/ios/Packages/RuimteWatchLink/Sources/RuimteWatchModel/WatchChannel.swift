import Foundation
import RuimteWatchLink

/// The way to the iPhone, which a test replaces.
@MainActor public protocol WatchChannel: AnyObject {
    var reachable: Bool { get }
    func send(_ command: Data) async throws -> Data
}

public enum WatchChannelError: Error, Equatable, Sendable {
    /// The system never handed the command over, so nothing can come of it.
    case notDelivered
    /// No answer came, and the iPhone may have done it.
    case noAnswer
}

/// Keeps the last state between launches, so the watch has something to show without an iPhone.
@MainActor public protocol WatchSnapshotStore: AnyObject {
    var snapshot: WatchSnapshot? { get set }
}
