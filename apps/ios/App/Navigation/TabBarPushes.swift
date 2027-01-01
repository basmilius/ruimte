import ObjectiveC
import UIKit

/// Lets the tab bar leave with the page under a push and come back with it on the pop, as UIKit's
/// `hidesBottomBarWhenPushed` does. SwiftUI's tab bar ignores that flag, and `.toolbar(.hidden, for: .tabBar)` drops
/// the bar at once as the push starts and brings it back after the pop. So whoever starts a push to a page without the
/// bar says so beforehand, while the bar still shows; a picture of the bar then sits on the page under the push, slides
/// away with it and comes back with it, until the real bar shows again. The line over the bar is in the picture too, and
/// `PhoneHome` says when the real one stands there.
@MainActor enum TabBarPushes {
    /// A picture holds this long, so one that no push took never reaches a later, unrelated one.
    private static let lifetime: TimeInterval = 1
    /// How long a picture waits for the real bar and its line after its page came back.
    private static let returnTime: TimeInterval = 0.6
    private static var next: (picture: UIView, frame: CGRect, at: Date)?
    /// Whether the line over the bar still has to follow the bar back.
    private(set) static var lineComes = false
    /// The pages under a push that hold a picture of the bar, weakly, so a page that leaves takes its own along.
    private static let pictures = NSMapTable<UIViewController, UIView>.weakToStrongObjects()
    private static var installed = false

    /// Takes the picture before SwiftUI hides the bar for the page about to be pushed.
    static func pushingPageWithoutTabBar() {
        next = nil
        // The bar's glass is drawn outside the bar's own view, so the picture is of the window where the bar shows.
        guard let tabs = tabBarController(), !tabs.isTabBarHidden, let window = tabs.view.window else { return }
        var frame = tabs.tabBar.convert(tabs.tabBar.bounds, to: window)
        if let line = tabs.bottomAccessory?.contentView, line.window === window {
            // Its glass reaches past the view, and between tabs that folded it stands within the bar already.
            let over = line.convert(line.bounds, to: window).insetBy(dx: 0, dy: -12)
            if over.minY < frame.minY {
                frame = CGRect(x: frame.minX, y: over.minY, width: frame.width, height: frame.maxY - over.minY)
                lineComes = true
            }
        }
        guard let picture = window.resizableSnapshotView(from: frame, afterScreenUpdates: false, withCapInsets: .zero)
        else { return }
        next = (picture, frame, .now)
    }

    /// Hooks the stacks' pushes and the pages' returns once, before the first stack shows.
    static func install() {
        guard !installed else { return }
        installed = true
        exchange(
            UINavigationController.self,
            #selector(UINavigationController.pushViewController(_:animated:)),
            #selector(UINavigationController.ruimtePushViewController(_:animated:)))
        exchange(
            UINavigationController.self,
            #selector(UINavigationController.setViewControllers(_:animated:)),
            #selector(UINavigationController.ruimteSetViewControllers(_:animated:)))
        exchange(
            UIViewController.self,
            #selector(UIViewController.viewDidAppear(_:)),
            #selector(UIViewController.ruimteViewDidAppear(_:)))
    }

    fileprivate static func leaving(_ page: UIViewController, animated: Bool) {
        defer { next = nil }
        guard animated, let next, Date.now.timeIntervalSince(next.at) < lifetime, page.view.window != nil else {
            return
        }
        next.picture.frame = page.view.convert(next.frame, from: nil)
        page.view.addSubview(next.picture)
        pictures.object(forKey: page)?.removeFromSuperview()
        pictures.setObject(next.picture, forKey: page)
    }

    /// A pop that a swipe back gave up on never gets here, so the picture stays for the next try.
    fileprivate static func returned(to page: UIViewController) {
        guard let picture = pictures.object(forKey: page) else { return }
        pictures.removeObject(forKey: page)
        Task { [weak tabs = page.tabBarController] in
            let start = Date.now
            while let tabs, tabs.isTabBarHidden || lineComes, Date.now.timeIntervalSince(start) < returnTime {
                try? await Task.sleep(for: .milliseconds(8))
            }
            lineComes = false
            picture.removeFromSuperview()
        }
    }

    /// Lets the picture go once the line over the bar stands, or will not come back.
    static func lineReturned() { lineComes = false }

    /// Waits until the bar shows again after a pop, and answers at once while it shows. UIKit tells nobody when it does.
    static func barReturned() async {
        guard tabBarController()?.isTabBarHidden == true else { return }
        while tabBarController()?.isTabBarHidden == true, !Task.isCancelled {
            try? await Task.sleep(for: .milliseconds(8))
        }
        // It lays itself out in the passes after that.
        try? await Task.sleep(for: .milliseconds(50))
    }

    private static func tabBarController() -> UITabBarController? {
        let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows)
        guard let root = windows.first(where: \.isKeyWindow)?.rootViewController else { return nil }
        return tabBarController(in: root)
    }

    private static func tabBarController(in controller: UIViewController) -> UITabBarController? {
        if let tabs = controller as? UITabBarController { return tabs }
        return controller.children.lazy.compactMap { tabBarController(in: $0) }.first
    }

    private static func exchange(_ type: AnyClass, _ original: Selector, _ replacement: Selector) {
        guard let first = class_getInstanceMethod(type, original),
            let second = class_getInstanceMethod(type, replacement)
        else { return }
        method_exchangeImplementations(first, second)
    }
}

extension UINavigationController {
    // After the exchange, calling these names runs UIKit's own implementation.
    @objc fileprivate func ruimtePushViewController(_ controller: UIViewController, animated: Bool) {
        if let page = topViewController { TabBarPushes.leaving(page, animated: animated) }
        ruimtePushViewController(controller, animated: animated)
    }

    /// SwiftUI's stack may push a page by setting its whole list; a page on top that was not there yet is the push.
    @objc fileprivate func ruimteSetViewControllers(_ controllers: [UIViewController], animated: Bool) {
        if let page = topViewController, let top = controllers.last, !viewControllers.contains(top) {
            TabBarPushes.leaving(page, animated: animated)
        }
        ruimteSetViewControllers(controllers, animated: animated)
    }
}

extension UIViewController {
    @objc fileprivate func ruimteViewDidAppear(_ animated: Bool) {
        ruimteViewDidAppear(animated)
        TabBarPushes.returned(to: self)
        if let tabBarController { TabSwitches.install(on: tabBarController) }
    }
}
