import ComputerUseCore
import Testing

struct GuardianLockReportTests {
    private struct Trial {
        var desktop = DesktopSession()
        var report = GuardianLockReport.ready
        var hasWindow = true

        mutating func receive(_ change: DesktopSession.Change, released: Bool = true) {
            desktop.receive(change)
            report.receive(change, desktop: desktop, hadWindow: hasWindow, windowsReleased: released)
            hasWindow = !released
        }
    }

    @Test func acceptsOneLockAndReturnWithDuplicateNotifications() {
        var trial = Trial()
        #expect(trial.report == .ready)
        trial.receive(.locked)
        #expect(trial.report == .locked)
        trial.receive(.locked)
        #expect(trial.report == .locked)
        trial.receive(.unlocked)
        #expect(trial.report == .returned)
        trial.receive(.unlocked)
        #expect(trial.report == .returned)
        trial.receive(.locked)
        trial.receive(.unlocked)
        #expect(trial.report == .interrupted)
    }

    @Test func aConsoleSwitchOrMissedLockInvalidatesTheTrial() {
        for change in [DesktopSession.Change.unlocked, .leftConsole, .returnedToConsole] {
            var trial = Trial()
            trial.receive(change)
            #expect(trial.report == .interrupted)
            trial.receive(.locked)
            trial.receive(.unlocked)
            #expect(trial.report == .interrupted)
        }
        var trial = Trial()
        trial.receive(.locked)
        trial.receive(.leftConsole)
        trial.receive(.returnedToConsole)
        trial.receive(.unlocked)
        #expect(trial.report == .interrupted)
    }

    @Test func requiresAWindowBeforeLockAndNoHandlesAfterIt() {
        var empty = Trial(hasWindow: false)
        empty.receive(.locked)
        #expect(empty.report == .interrupted)
        var retained = Trial()
        retained.receive(.locked, released: false)
        #expect(retained.report == .interrupted)
        var restored = Trial()
        restored.receive(.locked)
        restored.hasWindow = true
        restored.receive(.unlocked)
        #expect(restored.report == .interrupted)
    }

    @Test func signalsAloneCannotSucceedIfDesktopChecksAreMissing() {
        var report = GuardianLockReport.ready
        var desktop = DesktopSession()
        report.receive(.locked, desktop: desktop, hadWindow: true, windowsReleased: true)
        #expect(report == .interrupted)
        desktop.receive(.locked)
        report = .locked
        report.receive(.unlocked, desktop: desktop, hadWindow: false, windowsReleased: true)
        #expect(report == .interrupted)
        desktop.receive(.unlocked)
        desktop.inspected()
        report = .locked
        report.receive(.unlocked, desktop: desktop, hadWindow: false, windowsReleased: true)
        #expect(report == .interrupted)
    }

    @Test func thePrivateSocketOnlyAcceptsReportsOnceTheLockCheckStarts() {
        var request = Request(command: GuardianLockReport.command)
        request.app = "20"
        request.screenshot = false
        request.prompt = false
        #expect(GuardianTrial.allows(request, parent: 20))
        #expect(!GuardianTrial.allows(request, parent: 30))
        request.prompt = true
        #expect(!GuardianTrial.allows(request, parent: 20))
        request.prompt = false
        request.screenshot = true
        #expect(!GuardianTrial.allows(request, parent: 20))
        request.screenshot = false
        request.withState = true
        #expect(!GuardianTrial.allows(request, parent: 20))
        request.withState = nil
        for report in [GuardianLockReport.ready, .locked, .returned, .interrupted] {
            #expect(GuardianTrial.allows(request, parent: 20, lockReport: report))
            for command in ["state", "set-value", "doctor", "stop", "quit"] {
                var other = request
                other.command = command
                other.element = 4
                other.value = "Earth"
                #expect(GuardianTrial.allows(other, parent: 20))
                #expect(!GuardianTrial.allows(other, parent: 20, lockReport: report))
            }
        }
    }
}
