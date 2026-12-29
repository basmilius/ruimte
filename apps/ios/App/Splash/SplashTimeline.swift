import Foundation

/// The moments of the splash screen, in seconds. `apps/client/src/splash/timeline.ts` holds the same ones for the desktop.
enum SplashTimeline {
    /// The light goes over the word and on past it, so the word is whole at 0.77 of this, which is when it leaves.
    static let light = 1.3
    static let haloAppears = 0.34
    /// The earliest the word leaves the middle, from the first frame.
    static let leaves = 1.0
    /// A start that takes this long gets a spinner under the word, from the first frame.
    static let spinner = 4.0
    static let spinnerFade = 0.5

    /// From here on after the word left.
    static let flight = 0.6
    static let appBegins = 0.2
    static let haloFades = 0.5
    static let haloFade = 0.45
    static let ends = 0.7

    static let shortest = leaves + ends
}

/// Lets the word go once the app has something to show, and never before the light went over it. Nothing else ends the
/// wait, so every way a start can end has to say so (`AppStart`).
@MainActor final class SplashWait {
    private let after: (Double, @escaping @MainActor () -> Void) -> Void
    private let spin: () -> Void
    private let leave: () -> Void
    private var isLit = false
    private var appIsThere = false
    private var hasLeft = false

    init(
        after: @escaping (Double, @escaping @MainActor () -> Void) -> Void, spin: @escaping () -> Void,
        leave: @escaping () -> Void
    ) {
        self.after = after
        self.spin = spin
        self.leave = leave
    }

    /// `elapsed` is how long the animation ran before the app heard that it started.
    func begin(elapsed: Double = 0) {
        after(SplashTimeline.leaves - elapsed) { [self] in
            isLit = true
            if appIsThere { go() }
        }
        after(SplashTimeline.spinner - elapsed) { [self] in
            if !hasLeft { spin() }
        }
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
