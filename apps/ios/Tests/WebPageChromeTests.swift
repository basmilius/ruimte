import SwiftUI
import UIKit
import XCTest

@testable import Ruimte

@MainActor final class WebPageChromeTests: XCTestCase {
    func testThePageToneFollowsItsBackgroundAndLeavesATransparentOneToTheApp() {
        XCTAssertEqual(WebPageTone.of(.white), .light)
        XCTAssertEqual(WebPageTone.of(UIColor(red: 0.94, green: 0.93, blue: 0.97, alpha: 1)), .light)
        XCTAssertEqual(WebPageTone.of(UIColor(white: 0.06, alpha: 1)), .dark)
        XCTAssertEqual(WebPageTone.of(UIColor(red: 0.1, green: 0.1, blue: 0.3, alpha: 1)), .dark)
        XCTAssertNil(WebPageTone.of(.clear))
        XCTAssertNil(WebPageTone.of(UIColor(white: 1, alpha: 0.2)))
    }

    func testTheWebPageOnTopHoldsTheBarsAndTheLastOneOutGivesThemBack() async throws {
        let navigation = UINavigationController(rootViewController: UIViewController())
        let window = UIWindow.showing(navigation)
        defer { window.close() }
        let bar = navigation.navigationBar
        let swipe = try XCTUnwrap(navigation.interactiveContentPopGestureRecognizer)
        XCTAssertTrue(swipe.isEnabled)

        let (light, lightChrome) = page(tone: .light)
        navigation.pushViewController(light, animated: false)
        await displayFrames(2)
        XCTAssertEqual(bar.overrideUserInterfaceStyle, .light)
        XCTAssertFalse(swipe.isEnabled)

        let (dark, darkChrome) = page(tone: .dark)
        navigation.pushViewController(dark, animated: false)
        await displayFrames(2)
        XCTAssertEqual(bar.overrideUserInterfaceStyle, .dark)
        XCTAssertFalse(swipe.isEnabled)

        // A page under another hears late that it went, as SwiftUI's dismantle does.
        lightChrome.release()
        XCTAssertEqual(bar.overrideUserInterfaceStyle, .dark)
        XCTAssertFalse(swipe.isEnabled)

        navigation.popViewController(animated: false)
        await displayFrames(2)
        XCTAssertEqual(bar.overrideUserInterfaceStyle, .light)
        XCTAssertFalse(swipe.isEnabled)

        darkChrome.release()
        XCTAssertEqual(bar.overrideUserInterfaceStyle, .light)
        XCTAssertFalse(swipe.isEnabled)

        navigation.popViewController(animated: false)
        await displayFrames(2)
        XCTAssertEqual(bar.overrideUserInterfaceStyle, .unspecified)
        XCTAssertTrue(swipe.isEnabled)
    }

    private func page(tone: ColorScheme) -> (UIViewController, WebPageNavigation.Controller) {
        let page = UIViewController()
        let chrome = WebPageNavigation.Controller()
        chrome.tone = tone
        page.addChild(chrome)
        page.view.addSubview(chrome.view)
        chrome.didMove(toParent: page)
        return (page, chrome)
    }
}
