import XCTest

@testable import Ruimte

@MainActor final class OnboardingTests: XCTestCase {
    func testWelcomeComesUntilThereIsAnAccountOrAMachine() {
        let onboarding = Onboarding(defaults: temporaryDefaults())
        onboarding.begin()
        XCTAssertEqual(onboarding.step(signedIn: false, machines: 0, notificationsEnabled: false), .welcome)
    }

    func testAddAMachineFollowsTheSignInUntilItIsPassed() {
        let store = temporaryDefaults()
        let onboarding = Onboarding(defaults: store)
        onboarding.begin()
        XCTAssertEqual(onboarding.step(signedIn: true, machines: 0, notificationsEnabled: false), .machine)
        XCTAssertEqual(onboarding.step(signedIn: true, machines: 1, notificationsEnabled: true), .machine)
        XCTAssertEqual(
            Onboarding(defaults: store).step(signedIn: true, machines: 1, notificationsEnabled: false), .machine)
        onboarding.finishMachineStep()
        XCTAssertEqual(
            Onboarding(defaults: store).step(signedIn: true, machines: 1, notificationsEnabled: false), .notifications)
    }

    func testAMachineWithoutAnAccountSkipsAddAMachine() {
        let onboarding = Onboarding(defaults: temporaryDefaults())
        onboarding.begin()
        XCTAssertEqual(onboarding.step(signedIn: false, machines: 1, notificationsEnabled: false), .notifications)
    }

    func testAnAccountWithoutMachinesGoesHomeUntilSomeArrive() {
        let onboarding = Onboarding(defaults: temporaryDefaults())
        onboarding.begin()
        onboarding.finishMachineStep()
        XCTAssertEqual(onboarding.step(signedIn: true, machines: 0, notificationsEnabled: false), .home)
        XCTAssertEqual(onboarding.step(signedIn: true, machines: 2, notificationsEnabled: false), .notifications)
    }

    func testAPhoneSetUpBeforeTheStepIsNeverAsked() {
        let onboarding = Onboarding(defaults: temporaryDefaults())
        XCTAssertEqual(onboarding.step(signedIn: true, machines: 1, notificationsEnabled: false), .home)
    }

    func testNotificationsAlreadyOnSkipTheStep() {
        let onboarding = Onboarding(defaults: temporaryDefaults())
        onboarding.begin()
        XCTAssertEqual(onboarding.step(signedIn: false, machines: 1, notificationsEnabled: true), .home)
    }

    func testEitherAnswerEndsTheStepForGood() {
        let store = temporaryDefaults()
        let onboarding = Onboarding(defaults: store)
        onboarding.begin()
        onboarding.finish()
        XCTAssertEqual(onboarding.step(signedIn: false, machines: 1, notificationsEnabled: false), .home)
        XCTAssertEqual(
            Onboarding(defaults: store).step(signedIn: false, machines: 1, notificationsEnabled: false), .home)
    }
}
