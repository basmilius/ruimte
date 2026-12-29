import SwiftUI
import UIKit

/// The splash screen over the first window of a cold start, in a window of its own so the app starts behind it as ever.
@MainActor @Observable final class SplashScreen {
    static let shared = SplashScreen()

    /// Whether the word is still on its way to the wordmark, which stays away until it lands.
    private(set) var holdsWordmark = false
    @ObservationIgnored private var hadFirstWindow = false
    @ObservationIgnored private var window: UIWindow?
    @ObservationIgnored private var view: SplashView?
    @ObservationIgnored private var wait: SplashWait?
    /// Whether the app had something to show since it started.
    private(set) var appIsThere = false
    @ObservationIgnored fileprivate weak var wordmark: UIView?

    /// Only a plain start plays it. One that opens something, from a notification, a widget, a Live Activity, a quick
    /// action, an intent or a link, goes straight there.
    private static func plays(_ options: UIScene.ConnectionOptions) -> Bool {
        options.notificationResponse == nil && options.urlContexts.isEmpty && options.shortcutItem == nil
            && options.userActivities.isEmpty && AppDoor.shared.request == nil
    }

    private static var isTesting: Bool {
        ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] != nil
    }

    func cover(_ scene: UIWindowScene, options: UIScene.ConnectionOptions) {
        guard !hadFirstWindow else { return }
        hadFirstWindow = true
        guard Self.plays(options), !Self.isTesting else { return }

        let view = SplashView(still: UIAccessibility.isReduceMotionEnabled)
        let controller = UIViewController()
        controller.view = view
        let window = UIWindow(windowScene: scene)
        let appearance = UserDefaults.standard.string(forKey: Settings.appearance.name).flatMap(AppAppearance.init)
        window.overrideUserInterfaceStyle = UIUserInterfaceStyle(appearance?.colorScheme)
        window.windowLevel = .normal + 1
        window.rootViewController = controller
        window.isHidden = false
        self.window = window
        self.view = view
        holdsWordmark = true
    }

    /// The window comes on screen, which for an app that was started in the background is long after it connected.
    func begin() {
        guard let view, wait == nil else { return }
        let wait = SplashWait(
            after: { delay, run in
                DispatchQueue.main.asyncAfter(deadline: .now() + max(0, delay)) { run() }
            },
            spin: { [weak self] in self?.view?.spin() },
            leave: { [weak self] in self?.leave() })
        self.wait = wait
        view.play { started in wait.begin(elapsed: CACurrentMediaTime() - started) }
        if appIsThere { wait.appArrived() }
    }

    /// The app has something to show, whichever page that is.
    func appArrived() {
        guard !appIsThere else { return }
        appIsThere = true
        // After this pass of SwiftUI, or the wordmark has no place yet.
        DispatchQueue.main.async { [self] in wait?.appArrived() }
    }

    /// Something opened that a person asked for, so nothing stands before it any longer.
    func skip() {
        guard window != nil else { return }
        end()
    }

    private func leave() {
        guard let view, window != nil else { return }
        let landing = landing(in: view)
        if landing == nil { holdsWordmark = false }
        view.leave(to: landing)
        DispatchQueue.main.asyncAfter(deadline: .now() + SplashTimeline.ends) { [self] in end() }
    }

    private func end() {
        holdsWordmark = false
        window?.isHidden = true
        window?.rootViewController = nil
        window = nil
        view = nil
    }

    /// Where the wordmark stands, nil where the app shows none: another page, a sheet over Home, or an iPad with its
    /// sidebar away.
    private func landing(in view: SplashView) -> CGRect? {
        guard let wordmark, let home = wordmark.window, home.windowScene === view.window?.windowScene,
            home.rootViewController?.presentedViewController == nil
        else { return nil }
        home.layoutIfNeeded()
        let frame = view.convert(wordmark.convert(wordmark.bounds, to: nil), from: nil)
        return frame.width > 0 && view.bounds.contains(frame) ? frame : nil
    }
}

/// Goes on the wordmark the splash screen lands on.
struct SplashLanding: ViewModifier {
    func body(content: Content) -> some View {
        content
            .opacity(SplashScreen.shared.holdsWordmark ? 0 : 1)
            .background(Place())
    }

    private struct Place: UIViewRepresentable {
        func makeUIView(context: Context) -> UIView {
            let view = UIView()
            view.isUserInteractionEnabled = false
            SplashScreen.shared.wordmark = view
            return view
        }

        func updateUIView(_ view: UIView, context: Context) {}
    }
}
