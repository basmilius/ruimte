import ObjectiveC
import UIKit

/// The switch between two tabs as UIKit drew it in iOS 18, with the scale, springs and delays read from it there. Since
/// iOS 27 it cuts on an iPhone. SwiftUI's delegate of the tab bar does not say when a switch starts, so it learns to here.
@MainActor enum TabSwitches {
    private static let scale = 0.9933
    /// The page before this one, which fades out over it.
    private static weak var picture: UIView?
    /// UIKit asks this only for a tab a person pressed. A link goes to its page at once, which may be a push as well.
    private static var pressed: Date?

    private static var installed = false

    /// Called as a page of the tabs shows, since SwiftUI makes its delegate late.
    static func install(on tabs: UITabBarController) {
        guard !installed, let delegate = tabs.delegate else { return }
        installed = true
        let type: AnyClass = Swift.type(of: delegate)
        let shouldSelect: @convention(block) (AnyObject, UITabBarController, UITab) -> Bool = { _, _, _ in
            pressed = .now
            return true
        }
        add(
            #selector(UITabBarControllerDelegate.tabBarController(_:shouldSelectTab:)), to: type,
            imp_implementationWithBlock(shouldSelect))
        let animator:
            @convention(block) (AnyObject, UITabBarController, UIViewController, UIViewController) -> AnyObject? = {
                _, tabs, previous, _ in
                defer { pressed = nil }
                if let pressed, Date.now.timeIntervalSince(pressed) < 0.5 { animate(from: previous, in: tabs) }
                return nil
            }
        add(
            #selector(UITabBarControllerDelegate.tabBarController(_:animationControllerForTransitionFrom:to:)),
            to: type, imp_implementationWithBlock(animator))
    }

    /// Never an animation controller: UIKit takes no touches on the tab bar until one is done. Here the next page stands
    /// at once and only layers animate, so a next press starts over from it.
    private static func animate(from previous: UIViewController, in tabs: UITabBarController) {
        var container = previous.viewIfLoaded
        while let view = container, view.superview !== tabs.view { container = view.superview }
        picture?.removeFromSuperview()
        guard let pages = container, let old = pages.snapshotView(afterScreenUpdates: false) else { return }
        // Shows at the edges of a page that is not at its full size yet.
        tabs.view.backgroundColor = MobileStyle.surfaceColor
        old.frame = pages.frame
        old.isUserInteractionEnabled = false
        tabs.view.insertSubview(old, aboveSubview: pages)
        picture = old
        // The next page takes a few frames to lay out, about the 50 ms that UIKit waited before its fade.
        DispatchQueue.main.async { fade(old, into: pages) }
    }

    private static func fade(_ old: UIView, into pages: UIView) {
        guard old === picture else { return }
        CATransaction.begin()
        CATransaction.setCompletionBlock { [weak old] in old?.removeFromSuperview() }
        old.layer.opacity = 0
        spring("opacity", from: 1, to: 0, response: 0.1333, delay: 0, on: old.layer)
        if !UIAccessibility.isReduceMotionEnabled {
            spring("transform.scale", from: 1, to: scale, response: 0.2, delay: 0, on: old.layer)
            spring("transform.scale", from: scale, to: 1, response: 0.4, delay: 0.017, on: pages.layer)
        }
        CATransaction.commit()
    }

    private static func spring(
        _ keyPath: String, from: Double, to: Double, response: TimeInterval, delay: TimeInterval, on layer: CALayer
    ) {
        let spring = CASpringAnimation(perceptualDuration: response, bounce: 0)
        spring.keyPath = keyPath
        spring.fromValue = from
        spring.toValue = to
        spring.duration = spring.settlingDuration
        spring.beginTime = layer.convertTime(CACurrentMediaTime(), from: nil) + delay
        spring.fillMode = .both
        layer.add(spring, forKey: "tab-switch-\(keyPath)")
    }

    /// Adds nothing where the delegate answers by itself, in case a later SwiftUI does.
    private static func add(_ selector: Selector, to type: AnyClass, _ implementation: IMP) {
        guard class_getInstanceMethod(type, selector) == nil,
            let method = protocol_getMethodDescription(UITabBarControllerDelegate.self, selector, false, true).types
        else { return }
        class_addMethod(type, selector, implementation, method)
    }
}
