import Foundation

/// The moments of the splash screen, in seconds. `apps/client/src/splash/timeline.ts` holds the same ones for the desktop.
enum SplashTimeline {
    /// The light goes over the word.
    static let light = 1.35
    static let haloAppears = 0.35
    /// The earliest the word leaves the middle, from the first frame.
    static let leaves = 1.42
    /// The latest, so a start that fails or a machine that is silent never stays behind it.
    static let patience = 5.0

    /// From here on after the word left.
    static let flight = 0.6
    static let appBegins = 0.2
    static let haloFades = 0.5
    static let haloFade = 0.45
    static let ends = 0.7

    static let shortest = leaves + ends
}

/// Lets the word go once the app is there, never before the light went over it and never later than `patience`.
@MainActor final class SplashWait {
    private let after: (Double, @escaping @MainActor () -> Void) -> Void
    private let leave: () -> Void
    private var isLit = false
    private var appIsThere = false
    private var hasLeft = false

    init(after: @escaping (Double, @escaping @MainActor () -> Void) -> Void, leave: @escaping () -> Void) {
        self.after = after
        self.leave = leave
    }

    /// `elapsed` is how long the animation ran before the app heard that it started.
    func begin(elapsed: Double = 0) {
        after(SplashTimeline.leaves - elapsed) { [self] in
            isLit = true
            if appIsThere { go() }
        }
        after(SplashTimeline.patience - elapsed) { [self] in go() }
    }

    func appArrived() {
        appIsThere = true
        if isLit { go() }
    }

    private func go() {
        guard !hasLeft else { return }
        hasLeft = true
        leave()
    }
}
