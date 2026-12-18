/// A report from one preview helper. No desktop event can give that helper access again.
public enum GuardianLockReport: String, Sendable {
    case ready, locked, returned, interrupted

    public static let command = "trial-lock-report"

    public mutating func receive(_ change: DesktopSession.Change, desktop: DesktopSession, hadWindow: Bool, windowsReleased: Bool) {
        // Check the same gate as a real request without touching Accessibility or sending input.
        guard windowsReleased, (try? desktop.check("set-value")) == nil else {
            self = .interrupted
            return
        }
        let canInspect = (try? desktop.check("state")) != nil
        switch (self, change) {
        case (.ready, .locked):
            self = hadWindow && !canInspect ? .locked : .interrupted
        case (.locked, .locked):
            self = !canInspect && !hadWindow ? .locked : .interrupted
        case (.locked, .unlocked), (.returned, .unlocked):
            self = canInspect && !hadWindow ? .returned : .interrupted
        default:
            self = .interrupted
        }
    }
}
