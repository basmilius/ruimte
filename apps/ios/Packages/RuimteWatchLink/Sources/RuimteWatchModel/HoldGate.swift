import Foundation

/// The hold that allows something: one second in one place, on the request it began on. A finger that slides, lifts or
/// finds another request under it starts over.
public struct HoldGate: Equatable, Sendable {
    public static let duration: TimeInterval = 1
    public static let slop: Double = 24
    /// How many taps on the wrist a full hold gives, the last one on completion.
    public static let steps = 3

    private struct Hold: Equatable {
        let subject: String
        let startedAt: Date
    }

    private var hold: Hold?

    public init() {}

    public var holding: Bool { hold != nil }

    public mutating func press(_ subject: String, at date: Date) {
        if hold == nil { hold = Hold(subject: subject, startedAt: date) }
    }

    public mutating func move(distance: Double) {
        if distance > Self.slop { cancel() }
    }

    public mutating func cancel() { hold = nil }

    public func progress(at date: Date) -> Double {
        guard let hold else { return 0 }
        return min(1, max(0, date.timeIntervalSince(hold.startedAt) / Self.duration))
    }

    /// Whether the hold on `subject` is full. It ends the hold either way once the subject is another.
    public mutating func completes(_ subject: String, at date: Date) -> Bool {
        guard let hold else { return false }
        guard hold.subject == subject else {
            cancel()
            return false
        }
        guard progress(at: date) >= 1 else { return false }
        cancel()
        return true
    }
}
