import ObjectiveC
import UIKit

/// The fade between two tabs. UIKit asks the delegate of the tab bar for one and cuts to the next tab without it, and
/// SwiftUI's delegate has no answer, so it gets one here.
@MainActor enum TabSwitches {
    private static let duration: TimeInterval = 0.28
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
                _, _, _, _ in
                defer { pressed = nil }
                guard let pressed, Date.now.timeIntervalSince(pressed) < 0.5 else { return nil }
                return TabFade(duration: duration)
            }
        add(
            #selector(UITabBarControllerDelegate.tabBarController(_:animationControllerForTransitionFrom:to:)),
            to: type, imp_implementationWithBlock(animator))
    }

    /// Adds nothing where the delegate answers by itself, in case a later SwiftUI does.
    private static func add(_ selector: Selector, to type: AnyClass, _ implementation: IMP) {
        guard class_getInstanceMethod(type, selector) == nil,
            let method = protocol_getMethodDescription(UITabBarControllerDelegate.self, selector, false, true).types
        else { return }
        class_addMethod(type, selector, implementation, method)
    }
}

/// The next tab comes up over the one before it. That one stays whole under it, so nothing behind both shines through.
private final class TabFade: NSObject, UIViewControllerAnimatedTransitioning {
    private let duration: TimeInterval

    init(duration: TimeInterval) { self.duration = duration }

    func transitionDuration(using context: (any UIViewControllerContextTransitioning)?) -> TimeInterval { duration }

    func animateTransition(using context: any UIViewControllerContextTransitioning) {
        guard let next = context.view(forKey: .to), let controller = context.viewController(forKey: .to) else {
            context.completeTransition(false)
            return
        }
        next.frame = context.finalFrame(for: controller)
        context.containerView.addSubview(next)
        next.alpha = 0
        if !UIAccessibility.isReduceMotionEnabled { next.transform = CGAffineTransform(scaleX: 0.97, y: 0.97) }
        let animator = UIViewPropertyAnimator(duration: duration, dampingRatio: 1) {
            next.alpha = 1
            next.transform = .identity
        }
        animator.addCompletion { _ in
            next.alpha = 1
            next.transform = .identity
            context.completeTransition(!context.transitionWasCancelled)
        }
        animator.isUserInteractionEnabled = true
        animator.startAnimation()
    }
}
