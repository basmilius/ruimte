import SwiftUI
import UIKit
import WebKit

enum WebPageTone {
    /// Light or dark, from the color a web view shows around its page, which WebKit derives from the page's own CSS.
    @MainActor static func of(_ view: WKWebView) -> ColorScheme? {
        of(view.underPageBackgroundColor.resolvedColor(with: view.traitCollection))
    }

    /// Nil for a mostly transparent color, so the bars keep the app's own scheme.
    static func of(_ color: UIColor) -> ColorScheme? {
        var red: CGFloat = 0
        var green: CGFloat = 0
        var blue: CGFloat = 0
        var alpha: CGFloat = 0
        guard color.getRed(&red, green: &green, blue: &blue, alpha: &alpha), alpha > 0.5 else { return nil }
        return 0.2126 * red + 0.7152 * green + 0.0722 * blue > 0.5 ? .light : .dark
    }
}

extension View {
    /// A web page that runs under the navigation bar: the bar's title and buttons take the page's tone, so they stay
    /// readable over a light page in the app's dark scheme, and only a swipe from the screen's edge goes back, since a
    /// page pans its own sliders, maps and carousels.
    func webPageChrome(tone: ColorScheme?) -> some View {
        background(WebPageNavigation(tone: tone).frame(width: 0, height: 0).accessibilityHidden(true))
    }
}

private struct WebPageNavigation: UIViewControllerRepresentable {
    let tone: ColorScheme?

    func makeUIViewController(context: Context) -> Controller { Controller() }

    func updateUIViewController(_ controller: Controller, context: Context) { controller.tone = tone }

    static func dismantleUIViewController(_ controller: Controller, coordinator: ()) { controller.release() }

    final class Controller: UIViewController {
        /// The page that holds each navigation now. A page that goes may hear so after the next one arrived, and then
        /// leaves the next one's hold alone.
        private static let owners = NSMapTable<UINavigationController, Controller>.weakToWeakObjects()
        private weak var held: UINavigationController?

        var tone: ColorScheme? {
            didSet {
                if tone != oldValue, owns { apply() }
            }
        }

        private var owns: Bool { held.map { Self.owners.object(forKey: $0) === self } ?? false }

        override func viewIsAppearing(_ animated: Bool) {
            super.viewIsAppearing(animated)
            hold()
        }

        override func viewDidAppear(_ animated: Bool) {
            super.viewDidAppear(animated)
            // A swipe back that was let go of brings the page back without a fresh viewIsAppearing.
            hold()
        }

        override func viewWillDisappear(_ animated: Bool) {
            super.viewWillDisappear(animated)
            release()
        }

        private func hold() {
            guard let navigation = navigationController else { return }
            Self.owners.setObject(self, forKey: navigation)
            held = navigation
            apply()
        }

        private func apply() {
            guard let held else { return }
            held.interactiveContentPopGestureRecognizer?.isEnabled = false
            held.navigationBar.overrideUserInterfaceStyle =
                switch tone {
                case .light: .light
                case .dark: .dark
                default: .unspecified
                }
        }

        func release() {
            guard owns, let held else { return }
            Self.owners.removeObject(forKey: held)
            held.interactiveContentPopGestureRecognizer?.isEnabled = true
            held.navigationBar.overrideUserInterfaceStyle = .unspecified
            self.held = nil
        }
    }
}
