import Darwin
import Foundation

/// A launching app can become active before NSWorkspace returns its process ID.
public enum GuardianActivation: Sendable {
    case launching(URL, until: TimeInterval)
    case running(Int32, until: TimeInterval)

    public func matches(pid: Int32, bundle: URL?, now: TimeInterval, sinceClick: TimeInterval, sinceKey: TimeInterval) -> Bool {
        let deadline: TimeInterval
        switch self {
        case let .launching(url, until):
            guard bundle?.standardizedFileURL == url.standardizedFileURL else { return false }
            deadline = until
        case let .running(expected, until):
            guard pid == expected else { return false }
            deadline = until
        }
        return ActivationUndo.shouldUndo(now: now, keepUntil: deadline, sinceMouseDown: sinceClick, sinceKey: sinceKey)
    }
}

/// Opening the menu binds its preview action to one turn on one machine.
public struct GuardianSession: Equatable, Sendable {
    public let daemon: Int32
    public let turn: String

    public init?(config: OverlayConfig, turn: String?, control: SessionControl, foregroundBusy: Bool) {
        guard let daemon = config.daemonPid, daemon > 1,
              let turn, !turn.isEmpty, control.isActive, !control.stopped,
              control.mode != .takenOver, control.agentState != .done, !foregroundBusy else {
            return nil
        }
        self.daemon = daemon
        self.turn = turn
    }

    public func stillAllowed(_ config: OverlayConfig) -> Bool {
        config.daemonPid == daemon
    }

    public func check(_ request: Request) throws {
        guard request.sessionID == turn else {
            throw AgentError("the Computer Use turn changed. Read a fresh state")
        }
        if request.front == true {
            throw AgentError("the person must leave the full-screen view before a foreground action")
        }
    }
}

/// Empty by design. A new helper must report the interrupted session as stopped
/// before serving input, even if it was relaunched by the action that found it gone.
public struct GuardianRecovery: Sendable {
    private let marker: URL

    public init(home: Home) {
        marker = URL(fileURLWithPath: home.directory).appendingPathComponent("guardian-active")
    }

    public var pending: Bool {
        FileManager.default.fileExists(atPath: marker.path)
    }

    public func begin() throws {
        try Data().write(to: marker, options: [.atomic])
    }

    public func finish() throws {
        if unlink(marker.path) != 0 && errno != ENOENT {
            throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO)
        }
    }
}
