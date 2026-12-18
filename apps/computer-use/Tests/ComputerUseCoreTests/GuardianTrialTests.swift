import ComputerUseCore
import Foundation
import Testing

struct GuardianTrialTests {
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
