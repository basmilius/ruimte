import SwiftUI
import UIKit
import XCTest

@testable import Ruimte

final class ChatDiffViewTests: XCTestCase {
    static let long = "+" + String(repeating: "const value = compute(input, options) ", count: 8)

    @MainActor func testALineWiderThanTheCardScrollsSideways() async throws {
        let scrollView = try await Self.horizontalScrollView(
            in: ChatDiffView(diff: "@@ -1 +1 @@\n-short\n\(Self.long)").frame(width: 300))
        XCTAssertGreaterThan(scrollView.contentSize.width, scrollView.bounds.width + 100)
    }

    @MainActor func testALongLineFarBelowTheVisibleRowsStillScrollsSideways() async throws {
        let diff = (["@@ -1,300 +1,300 @@"] + Array(repeating: " short", count: 300) + [Self.long])
            .joined(separator: "\n")
        let scrollView = try await Self.horizontalScrollView(
            in: ScrollView(.vertical) { ChatDiffView(diff: diff) }.frame(width: 300, height: 200))
        XCTAssertGreaterThan(scrollView.contentSize.width, scrollView.bounds.width + 100)
    }

    /// Lays the view out in a window and finds the first scroll view that scrolls sideways.
    @MainActor static func horizontalScrollView(in view: some View) async throws -> UIScrollView {
        let host = UIHostingController(rootView: view)
        guard let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first else {
            throw XCTSkip("Needs an active window scene")
        }
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(x: 0, y: 0, width: 400, height: 400)
        window.rootViewController = host
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        for _ in 0..<5 {
            await Task.yield()
            window.layoutIfNeeded()
        }
        return try XCTUnwrap(scrollViews(in: host.view).first { $0.contentSize.width > $0.bounds.width })
    }

    private static func scrollViews(in view: UIView) -> [UIScrollView] {
        let own = (view as? UIScrollView).map { [$0] } ?? []
        return own + view.subviews.flatMap { scrollViews(in: $0) }
    }
}
