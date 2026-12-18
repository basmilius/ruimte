import ComputerUseCore
import Foundation
import Testing

struct GuardianLockCheckTests {
    private func start(at now: ContinuousClock.Instant) throws -> GuardianLockCheck {
        var trial = GuardianTrial()
        trial.optIn(true)
        let request = trial.requestVerification(now: now)
        let attempt = try #require(request)
        trial.resolve(attempt, approved: true, now: now)
        let started = GuardianLockCheck(consuming: &trial, now: now)
        let check = try #require(started)
        #expect(check.id == attempt)
        #expect(!trial.allowed)
        #expect(trial.id == nil)
        #expect(trial.verificationState == .idle)
        #expect(GuardianLockCheck(consuming: &trial, now: now) == nil)
        return check
    }

    @Test func requiresAFreshConfirmation() throws {
        let now = ContinuousClock.now
        var trial = GuardianTrial()
        trial.optIn(true)
        #expect(GuardianLockCheck(consuming: &trial, now: now) == nil)
        let request = trial.requestVerification(now: now)
        let attempt = try #require(request)
        #expect(GuardianLockCheck(consuming: &trial, now: now) == nil)
        trial.resolve(attempt, approved: true, now: now)
        #expect(GuardianLockCheck(consuming: &trial, now: now + GuardianTrial.startLimit) == nil)
    }

    @Test func requiresTwoIndependentObservationsAndAnUnchangedField() throws {
        let now = ContinuousClock.now
        for report in [GuardianLockReport.ready, .locked, .returned, .interrupted] {
            for unchanged in [true, false] {
                var check = try start(at: now)
                check.report(.ready, unchanged: true, now: now)
                #expect(check.stage == .waiting)
                check.receive(.locked, now: now)
                check.receive(.locked, now: now)
                #expect(check.stage == .locked)
                check.receive(.unlocked, now: now)
                check.receive(.unlocked, now: now)
                #expect(check.stage == .checking)
                check.report(report, unchanged: unchanged, now: now)
                #expect(check.stage == (report == .returned && unchanged ? .confirmed : .inconclusive))
                #expect(!check.active)
            }
        }
    }

    @Test func unexpectedTransitionsNeverCountAsALockCycle() throws {
        let now = ContinuousClock.now
        for changes in [[DesktopSession.Change.unlocked], [.locked, .leftConsole], [.returnedToConsole], [.locked, .unlocked, .locked]] {
            var check = try start(at: now)
            check.report(.ready, unchanged: true, now: now)
            for change in changes {
                check.receive(change, now: now)
            }
            check.report(.returned, unchanged: true, now: now)
            #expect(check.stage == .interrupted)
        }
        var preparing = try start(at: now)
        preparing.receive(.locked, now: now)
        #expect(preparing.stage == .interrupted)
    }

    @Test func aLateReportCannotOverwriteCancellationOrExpiry() throws {
        let now = ContinuousClock.now
        for cancel in [true, false] {
            var check = try start(at: now)
            check.report(.ready, unchanged: true, now: now)
            check.receive(.locked, now: now)
            check.receive(.unlocked, now: now)
            if cancel { check.cancel(now: now) }
            check.report(.returned, unchanged: true, now: now + GuardianLockCheck.limit)
            #expect(check.stage == (cancel ? .interrupted : .expired))
            #expect(!check.active)
        }
    }
}
