import AppKit
import WebKit

/// A window nobody sees, far outside every screen. WebKit gives hover, focus and its caret only to a page in the key
/// window, and this one says it is, without ever taking the keyboard from the app a person works in.
final class PageWindow: NSWindow {
    override var isKeyWindow: Bool { true }
    override var isMainWindow: Bool { true }
    override var canBecomeKey: Bool { true }

    init(size: NSSize) {
        super.init(contentRect: NSRect(origin: .zero, size: size), styleMask: [.borderless], backing: .buffered, defer: false)
        isReleasedWhenClosed = false
        acceptsMouseMovedEvents = true
        collectionBehavior = [.stationary, .ignoresCycle, .fullScreenNone]
        isExcludedFromWindowsMenu = true
        hasShadow = false
        setFrameOrigin(NSPoint(x: -20_000, y: -20_000))
    }

    /// AppKit would bring a window back to a screen.
    override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect {
        frameRect
    }
}

final class PageView: WKWebView {
    /// A context menu is a window of macOS that holds up everything until somebody closes it.
    override func willOpenMenu(_ menu: NSMenu, with event: NSEvent) {
        menu.removeAllItems()
    }

    /// Calls a switch WebKit has no public name for, and leaves it when this macOS lost it.
    static func set(_ object: NSObject, _ name: String, _ value: Bool) {
        let selector = NSSelectorFromString(name)
        guard object.responds(to: selector) else {
            return
        }
        typealias Setter = @convention(c) (AnyObject, Selector, Bool) -> Void
        unsafeBitCast(object.method(for: selector), to: Setter.self)(object, selector, value)
    }
}
