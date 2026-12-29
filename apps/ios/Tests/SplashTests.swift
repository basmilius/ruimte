import UIKit
import XCTest

@testable import Ruimte

@MainActor final class SplashTests: XCTestCase {
    private final class Clock {
        private var now = 0.0
        private var waiting: [(at: Double, run: @MainActor () -> Void)] = []

        @MainActor func after(_ delay: Double, _ run: @escaping @MainActor () -> Void) {
            waiting.append((now + delay, run))
        }

        @MainActor func go(to time: Double) {
            now = time
            let due = waiting.filter { $0.at <= time }.sorted { $0.at < $1.at }
            waiting.removeAll { $0.at <= time }
            for timer in due { timer.run() }
        }
    }

    private let clock = Clock()
    private var spun = 0
    private var left = 0

    private func makeWait() -> SplashWait {
        SplashWait(
            after: { [clock] in clock.after($0, $1) }, spin: { [self] in spun += 1 }, leave: { [self] in left += 1 })
    }

    func testAnAppThatIsReadyAtOnceWaitsForTheWholeAnimation() {
        XCTAssertEqual(SplashTimeline.shortest, 2.12, accuracy: 0.0001)
        let wait = makeWait()
        wait.appArrived()
        wait.begin()
        clock.go(to: SplashTimeline.shortest - SplashTimeline.ends - 0.01)
        XCTAssertEqual(left, 0)
        clock.go(to: SplashTimeline.leaves)
        XCTAssertEqual(left, 1)
    }

    func testAnAppThatTakesLongerShowsOnceItIsReady() {
        let wait = makeWait()
        wait.begin()
        clock.go(to: 3)
        XCTAssertEqual(left, 0)
        wait.appArrived()
        XCTAssertEqual(left, 1)
    }

    func testASlowStartHoldsTheWordAndGetsASpinnerAfterFourSeconds() {
        let wait = makeWait()
        wait.begin()
        clock.go(to: 3.99)
        XCTAssertEqual(spun, 0)
        clock.go(to: 4)
        XCTAssertEqual(spun, 1)
        clock.go(to: 600)
        XCTAssertEqual(spun, 1)
        XCTAssertEqual(left, 0)
        wait.appArrived()
        XCTAssertEqual(left, 1)
    }

    func testAnAppThatIsThereBeforeThatGetsNoSpinner() {
        let wait = makeWait()
        wait.begin()
        clock.go(to: 3.9)
        wait.appArrived()
        clock.go(to: 60)
        XCTAssertEqual(spun, 0)
    }

    func testItLeavesOnce() {
        let wait = makeWait()
        wait.begin()
        wait.appArrived()
        clock.go(to: SplashTimeline.leaves)
        wait.appArrived()
        clock.go(to: 60)
        XCTAssertEqual(left, 1)
    }

    func testTheSpinnerStandsUnderTheWordAndSaysTheAppIsLoading() throws {
        let view = SplashView(still: false)
        view.frame = CGRect(x: 0, y: 0, width: 402, height: 874)
        view.layoutIfNeeded()
        XCTAssertTrue(view.subviews.isEmpty)
        view.spin()
        view.spin()
        XCTAssertEqual(view.subviews.count, 1)
        let spinner = try XCTUnwrap(view.subviews.first as? SpinnerBodiesView)
        XCTAssertEqual(spinner.frame.midX, view.bounds.midX)
        let word = 254 * WordmarkPath.size.height / WordmarkPath.size.width
        XCTAssertGreaterThan(spinner.frame.minY, view.bounds.midY + word / 2)
        XCTAssertTrue(spinner.isAccessibilityElement)
        XCTAssertEqual(spinner.accessibilityLabel, String(localized: "Loading"))
    }

    func testTheOutlineIsTheWordmarkItLandsOn() throws {
        let image = try XCTUnwrap(UIImage(named: "RuimteWordmark"))
        let size = image.size
        XCTAssertEqual(size, WordmarkPath.size)
        let drawn = coverage(size) { _ in
            image.withTintColor(.black).draw(in: CGRect(origin: .zero, size: size))
        }
        let outline = coverage(size) { context in
            context.addPath(WordmarkPath.path(width: size.width))
            context.fillPath(using: .evenOdd)
        }
        XCTAssertGreaterThan(drawn.reduce(0) { $0 + Int($1) }, 1_000_000)
        let apart = zip(drawn, outline).filter { abs(Int($0) - Int($1)) > 128 }.count
        XCTAssertLessThan(apart, 100)
    }

    /// How dark each point is with black ink on white.
    private func coverage(_ size: CGSize, draw: (CGContext) -> Void) -> [UInt8] {
        let width = Int(size.width)
        let height = Int(size.height.rounded(.up))
        var pixels = [UInt8](repeating: 0, count: width * height)
        pixels.withUnsafeMutableBytes { bytes in
            let context = CGContext(
                data: bytes.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width,
                space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)!
            context.setFillColor(gray: 1, alpha: 1)
            context.fill(CGRect(x: 0, y: 0, width: width, height: height))
            context.setFillColor(gray: 0, alpha: 1)
            context.translateBy(x: 0, y: CGFloat(height))
            context.scaleBy(x: 1, y: -1)
            UIGraphicsPushContext(context)
            draw(context)
            UIGraphicsPopContext()
        }
        return pixels.map { 255 - $0 }
    }
}
