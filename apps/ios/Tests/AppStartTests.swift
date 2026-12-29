import Foundation
import Testing

@testable import Ruimte

/// Every way a start can end shows something, and until then the splash screen stays.
struct AppStartTests {
    private let welcome = AppStart(step: .welcome)
    private let home = AppStart(step: .home, accountKnown: true)

    private func with(_ start: AppStart, _ change: (inout AppStart) -> Void) -> AppStart {
        var start = start
        change(&start)
        return start
    }

    @Test func waitsWhileTheAccountIsRead() {
        #expect(!welcome.hasSomething)
    }

    @Test func signingInIsSomething() {
        #expect(with(welcome) { $0.accountKnown = true }.hasSomething)
    }

    @Test func aStartThatFailedOrWasCutOffIsSomething() {
        #expect(with(welcome) { $0.failed = true }.hasSomething)
        #expect(with(welcome) { $0.stopped = true }.hasSomething)
        #expect(with(home) { $0.stopped = true }.hasSomething)
    }

    @Test(arguments: [OnboardingStep.machine, .notifications])
    func aStepThatAsksIsSomething(_ step: OnboardingStep) {
        #expect(AppStart(step: step).hasSomething)
    }

    @Test func waitsForTheMachinesOfTheAccount() {
        #expect(!home.hasSomething)
        #expect(with(home) { $0.machinesKnown = true }.hasSomething)
        #expect(with(home) { $0.failed = true }.hasSomething)
    }

    @Test func waitsForAMachineToAnswerOrToFail() {
        let connecting = with(home) {
            $0.machinesKnown = true
            $0.machines = 1
        }
        #expect(!connecting.hasSomething)
        #expect(!with(connecting) { $0.stopped = true }.hasSomething)
        #expect(with(connecting) { $0.heardMachines = true }.hasSomething)
        #expect(with(connecting) { $0.failed = true }.hasSomething)
    }

    @Test func theProjectsOfAnEarlierStartAreSomething() {
        let kept = with(home) {
            $0.machines = 1
            $0.hasProjects = true
        }
        #expect(kept.hasSomething)
    }
}
