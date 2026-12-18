import Foundation

/// A one-run opt-in for the standalone preview. Nothing is persisted or granted to an agent.
public struct GuardianTrial: Sendable {
    public static let helperIdentifier = "app.ruimte.guardian-helper"
    public static let helperName = "Ruimte Guardian Helper"
    public static let previewName = "Ruimte Guardian Preview"

    public static func companion(of app: URL, named name: String) -> URL {
        app.deletingLastPathComponent().appendingPathComponent(name + ".app", isDirectory: true)
    }

    public static let field = "RuimteGuardianSample"
    public static let values = ["Mercury", "Venus", "Earth"]
    public static let limit: Duration = .seconds(15)
    public enum Result: Equatable, Sendable {
        case completed, interrupted, expired, failed
    }

    public private(set) var allowed = false
    public private(set) var id: UUID?
    public private(set) var count = 0
    public private(set) var result: Result?
    private var deadline: ContinuousClock.Instant?
    private var verification: UUID?
    public private(set) var verificationState: Verification = .idle
    public enum Verification: Sendable {
        case idle, pending, verified, denied, expired, unavailable
    }

    public static let verificationLimit: Duration = .seconds(30)
    public static let startLimit: Duration = .seconds(10)

    public init() {}

    public mutating func optIn(_ enabled: Bool) {
        if enabled && (id != nil || allowed) {
            return
        }
        if !enabled, let id {
            end(id, .interrupted)
        }
        allowed = enabled
        verification = nil
        verificationState = .idle
        deadline = nil
    }

    public mutating func requestVerification(now: ContinuousClock.Instant) -> UUID? {
        guard allowed, id == nil, verification == nil else { return nil }
        let attempt = UUID()
        verification = attempt
        verificationState = .pending
        deadline = now + Self.verificationLimit
        result = nil
        count = 0
        return attempt
    }

    public mutating func resolve(_ attempt: UUID, approved: Bool?, now: ContinuousClock.Instant) {
        guard verification == attempt, verificationState == .pending, let deadline else { return }
        if now >= deadline {
            expire(attempt, now: now)
        } else if approved == true {
            verificationState = .verified
            self.deadline = now + Self.startLimit
        } else {
            optIn(false)
            verificationState = approved == nil ? .unavailable : .denied
        }
    }

    public mutating func expire(_ attempt: UUID, now: ContinuousClock.Instant) {
        guard verification == attempt, let deadline, now >= deadline else { return }
        optIn(false)
        verificationState = .expired
    }

    public mutating func begin(now: ContinuousClock.Instant, verified: Bool = false) -> UUID? {
        guard allowed, id == nil, verified == (verification != nil) else {
            return nil
        }
        if let verification {
            expire(verification, now: now)
            guard verificationState == .verified else { return nil }
        }
        let run = verification ?? UUID()
        verification = nil
        verificationState = .idle
        id = run
        count = 0
        result = nil
        deadline = now + Self.limit
        return run
    }

    /// The app's own count and actual value must agree with the helper's readback.
    public mutating func confirm(_ run: UUID, writes: Int, actual: String, readback: String, now: ContinuousClock.Instant) {
        guard run == id, let deadline else {
            return
        }
        guard now < deadline else {
            return end(run, .expired)
        }
        guard count < Self.values.count, writes == count + 1, actual == Self.values[count], readback == actual else {
            return end(run, .failed)
        }
        count += 1
        if count == Self.values.count {
            end(run, .completed)
        }
    }

    public mutating func end(_ run: UUID, _ reason: Result) {
        guard run == id else {
            return
        }
        result = reason == .completed && count != Self.values.count ? .failed : reason
        allowed = false
        id = nil
        deadline = nil
    }

    public static func allows(_ request: Request, parent: Int32, lockReport: GuardianLockReport? = nil) -> Bool {
        guard parent > 1, request.front != true, request.grant == nil, request.prompt != true else {
            return false
        }
        if request.command == GuardianLockReport.command {
            return request.app == String(parent) && request.prompt == false && request.screenshot == false && request.withState != true
        }
        guard lockReport == nil else { return false }
        switch request.command {
        case "doctor", "stop", "quit":
            return true
        case "state", "set-value":
            guard request.app == String(parent), request.screenshot == false, request.withState != true else {
                return false
            }
            return request.command == "state" || (request.element != nil && values.contains(request.value ?? ""))
        default:
            return false
        }
    }
}
