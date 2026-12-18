import Foundation

/// A lock notification can end access. It can never grant access or resume a trial.
public struct GuardianLockCheck: Sendable {
    public enum Stage: Sendable {
        case preparing, waiting, locked, checking, confirmed, interrupted, expired, inconclusive
    }

    public static let limit: Duration = .seconds(60)
    public let id: UUID
    public private(set) var stage: Stage = .preparing
    private let deadline: ContinuousClock.Instant

    public var active: Bool {
        switch stage {
        case .preparing, .waiting, .locked, .checking: true
        case .confirmed, .interrupted, .expired, .inconclusive: false
        }
    }

    public init?(consuming trial: inout GuardianTrial, now: ContinuousClock.Instant) {
        guard let run = trial.begin(now: now, verified: true) else { return nil }
        id = run
        deadline = now + Self.limit
        // Only a diagnostic remains. A later write test requires another owner confirmation.
        trial = GuardianTrial()
    }

    public mutating func receive(_ change: DesktopSession.Change, now: ContinuousClock.Instant) {
        guard active else { return }
        guard now < deadline else {
            stage = .expired
            return
        }
        switch (stage, change) {
        case (.waiting, .locked): stage = .locked
        case (.locked, .unlocked): stage = .checking
        case (.locked, .locked), (.checking, .unlocked): break
        default: stage = .interrupted
        }
    }

    public mutating func report(_ phase: GuardianLockReport, unchanged: Bool, now: ContinuousClock.Instant) {
        guard active else { return }
        guard now < deadline else {
            stage = .expired
            return
        }
        guard unchanged else {
            stage = .inconclusive
            return
        }
        switch (stage, phase) {
        case (.preparing, .ready): stage = .waiting
        case (.checking, .returned): stage = .confirmed
        default: stage = .inconclusive
        }
    }

    public mutating func cancel(now: ContinuousClock.Instant) {
        if active {
            stage = now < deadline ? .interrupted : .expired
        }
    }
}
