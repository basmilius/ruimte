import Foundation
import Observation

enum OnboardingStep: Equatable {
    case welcome
    case machine
    case notifications
    case home
}

/// The first run: the welcome until there is an account or a machine, then Add a machine once the account is there,
/// then the notification step, once a machine is there. Both steps only follow a way in a person took from the welcome,
/// so a phone that was set up before they existed is never asked, and each stays asked across a relaunch until it is
/// passed.
@MainActor @Observable
final class Onboarding {
    static let storageKey = "ruimte.ios.onboarding.notifications"
    static let machineKey = "ruimte.ios.onboarding.machine"

    private let defaults: UserDefaults
    private(set) var asksForNotifications: Bool
    private(set) var asksForMachine: Bool

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        asksForNotifications = defaults.bool(forKey: Self.storageKey)
        asksForMachine = defaults.bool(forKey: Self.machineKey)
    }

    func begin() {
        if !asksForNotifications {
            asksForNotifications = true
            defaults.set(true, forKey: Self.storageKey)
        }
        if !asksForMachine {
            asksForMachine = true
            defaults.set(true, forKey: Self.machineKey)
        }
    }

    func finishMachineStep() {
        guard asksForMachine else { return }
        asksForMachine = false
        defaults.removeObject(forKey: Self.machineKey)
    }

    func finish() {
        guard asksForNotifications else { return }
        asksForNotifications = false
        defaults.removeObject(forKey: Self.storageKey)
    }

    /// An account without machines goes home after Add a machine as well, since its machines may still arrive; the
    /// notification step waits for them.
    func step(signedIn: Bool, machines: Int, notificationsEnabled: Bool) -> OnboardingStep {
        if !signedIn && machines == 0 {
            return .welcome
        }
        if asksForMachine && signedIn {
            return .machine
        }
        if asksForNotifications && machines > 0 && !notificationsEnabled {
            return .notifications
        }
        return .home
    }
}
