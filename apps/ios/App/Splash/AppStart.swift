import SwiftUI

/// How far a start of the app is. The splash screen stays until there is something to show, so every way a start can end
/// belongs in here.
struct AppStart: Equatable {
    var step: OnboardingStep
    /// The stored account is read, or there is none.
    var accountKnown = false
    /// The start ran to its end, however it ended.
    var stopped = false
    /// Something went wrong that the page says, or there is no network to wait for.
    var failed = false
    var machinesKnown = false
    var machines = 0
    /// Whether there are projects to list, those this phone kept of an earlier start included.
    var hasProjects = false
    /// Whether a machine has a connection, or one of them could not be reached.
    var heardMachines = false

    var hasSomething: Bool {
        switch step {
        case .machine, .notifications: true
        case .welcome: accountKnown || stopped || failed
        case .home: failed || hasProjects || (machines == 0 ? machinesKnown || stopped : heardMachines)
        }
    }
}

/// Lets the splash screen make way once the app has something to show. In a view of its own that is gone after that, since
/// every event of a machine changes what it reads.
struct AppStartWatch: View {
    let runtime: AppRuntime
    let projects: UnifiedProjects
    let now: NowModel
    let step: OnboardingStep

    private var start: AppStart {
        AppStart(
            step: step, accountKnown: runtime.initialized, stopped: runtime.startEnded,
            failed: runtime.problem != nil || runtime.offline, machinesKnown: runtime.machinesLoaded,
            machines: runtime.machines.count, hasProjects: !projects.lastUsed.isEmpty,
            heardMachines: now.connected || now.unanswered)
    }

    var body: some View {
        if !SplashScreen.shared.appIsThere {
            Color.clear
                .onChange(of: start.hasSomething, initial: true) { _, hasSomething in
                    if hasSomething { SplashScreen.shared.appArrived() }
                }
                .accessibilityHidden(true)
        }
    }
}
