import ComputerUseCore
import Foundation
import Testing

struct GuardianTrialTests {
    @Test func verificationIsBoundToOneExplicitStart() throws {
        var trial = GuardianTrial()
        let now = ContinuousClock.now
        #expect(trial.requestVerification(now: now) == nil)
        trial.optIn(true)
        #expect(trial.begin(now: now, verified: true) == nil)
        let request = trial.requestVerification(now: now)
        let attempt = try #require(request)
        #expect(trial.requestVerification(now: now) == nil)
        #expect(trial.begin(now: now) == nil)
        #expect(trial.begin(now: now, verified: true) == nil)
        trial.resolve(attempt, approved: true, now: now)
        #expect(trial.verificationState == .verified)
        #expect(trial.id == nil)
        #expect(trial.begin(now: now) == nil)
        let started = trial.begin(now: now, verified: true)
        #expect(started == attempt)
        trial.expire(attempt, now: now + GuardianTrial.startLimit)
        #expect(trial.id == attempt)
        trial.optIn(false)
        trial.optIn(true)
        trial.resolve(attempt, approved: true, now: now)
        #expect(trial.begin(now: now, verified: true) == nil)
    }

    @Test func aLateReplyCannotApproveAnotherTest() throws {
        var trial = GuardianTrial()
        let now = ContinuousClock.now
        trial.optIn(true)
        let first = trial.requestVerification(now: now)
        let stale = try #require(first)
        trial.optIn(false)
        trial.optIn(true)
        let second = trial.requestVerification(now: now)
        let current = try #require(second)
        trial.resolve(stale, approved: true, now: now)
        trial.expire(stale, now: now + GuardianTrial.verificationLimit)
        #expect(trial.verificationState == .pending)
        trial.resolve(current, approved: true, now: now + GuardianTrial.verificationLimit)
        #expect(trial.verificationState == .expired)
        #expect(!trial.allowed)
    }

    @Test func aDuplicateReplyCannotExtendTheStartDeadline() throws {
        var trial = GuardianTrial()
        let now = ContinuousClock.now
        trial.optIn(true)
        let request = trial.requestVerification(now: now)
        let attempt = try #require(request)
        trial.resolve(attempt, approved: true, now: now)
        trial.resolve(attempt, approved: true, now: now + .seconds(2))
        let started = trial.begin(now: now + GuardianTrial.startLimit, verified: true)
        #expect(started == nil)
        #expect(trial.verificationState == .expired)
        #expect(!trial.allowed)
    }

    @Test func missingOrDeniedAuthorizationRequiresFreshConsent() throws {
        for approved: Bool? in [nil, false] {
            var trial = GuardianTrial()
            let now = ContinuousClock.now
            trial.optIn(true)
            let request = trial.requestVerification(now: now)
            let attempt = try #require(request)
            trial.resolve(attempt, approved: approved, now: now)
            trial.resolve(attempt, approved: true, now: now)
            #expect(trial.verificationState == (approved == nil ? .unavailable : .denied))
            #expect(!trial.allowed)
            #expect(trial.begin(now: now) == nil)
        }
    }

    @Test func thePermissionHolderIsAStandaloneTrialApp() {
        let preview = URL(fileURLWithPath: "/tmp/Trial/Ruimte Guardian Preview.app", isDirectory: true)
        let helper = GuardianTrial.companion(of: preview, named: GuardianTrial.helperName)
        #expect(helper.path == "/tmp/Trial/Ruimte Guardian Helper.app")
        #expect(GuardianTrial.companion(of: helper, named: GuardianTrial.previewName) == preview)
        #expect(GuardianTrial.helperIdentifier != Home.developmentBundleIdentifier)
    }

    @Test func consentIsOffInitiallyAndConsumedOnStop() throws {
        var trial = GuardianTrial()
        #expect(trial.begin(now: .now) == nil)
        trial.optIn(true)
        let idAttempt = trial.begin(now: .now)
        let id = try #require(idAttempt)
        #expect(trial.begin(now: .now) == nil)
        trial.optIn(false)
        #expect(trial.result == .interrupted)
        #expect(trial.begin(now: .now) == nil)
        trial.optIn(true)
        let nextAttempt = trial.begin(now: .now)
        let next = try #require(nextAttempt)
        trial.end(id, .failed)
        trial.confirm(id, writes: 1, actual: "Mercury", readback: "Mercury", now: .now)
        #expect(trial.id == next)
        #expect(trial.count == 0)
    }

    @Test func completionRequiresThreeIndependentConfirmations() throws {
        var trial = GuardianTrial()
        trial.optIn(true)
        let now = ContinuousClock.now
        let idAttempt = trial.begin(now: now)
        let id = try #require(idAttempt)
        for (index, value) in GuardianTrial.values.enumerated() {
            trial.confirm(id, writes: index + 1, actual: value, readback: value, now: now)
        }
        #expect(trial.count == 3)
        #expect(trial.result == .completed)
        #expect(!trial.allowed)
    }

    @Test func refusesDuplicatesAndStaleOrLateReadings() throws {
        for (writes, readback, delay, outcome) in [(2, "Mercury", Duration.zero, GuardianTrial.Result.failed), (1, "Venus", .zero, .failed), (1, "Mercury", GuardianTrial.limit, .expired)] {
            var trial = GuardianTrial()
            trial.optIn(true)
            let now = ContinuousClock.now
            let idAttempt = trial.begin(now: now)
            let id = try #require(idAttempt)
            trial.confirm(id, writes: writes, actual: "Mercury", readback: readback, now: now + delay)
            #expect(trial.count == 0)
            #expect(trial.result == outcome)
            #expect(!trial.allowed)
        }
    }

    @Test func restrictsThePrivateHelperToItsParentAndFixedSampleValues() {
        var request = Request(command: "state")
        request.app = "20"
        #expect(!GuardianTrial.allows(request, parent: 20))
        request.screenshot = false
        #expect(GuardianTrial.allows(request, parent: 20))
        #expect(!GuardianTrial.allows(request, parent: 30))
        request.command = "set-value"
        request.element = 4
        request.value = "Earth"
        #expect(GuardianTrial.allows(request, parent: 20))
        request.value = "other"
        #expect(!GuardianTrial.allows(request, parent: 20))
        request.value = "Earth"
        request.front = true
        #expect(!GuardianTrial.allows(request, parent: 20))
        request.front = false
        for command in ["click", "type", "key", "open", "menu", "sequence-step", "wait"] {
            request.command = command
            #expect(!GuardianTrial.allows(request, parent: 20))
        }
    }
}
