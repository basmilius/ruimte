import XCTest

@testable import Ruimte

final class CanvasEdgeRouteTests: XCTestCase {
    @MainActor func testNodesAboveEachOtherMeetBottomToTopWithOneJog() {
        let upper = CGRect(x: 0, y: 0, width: 100, height: 60)
        let lower = CGRect(x: 200, y: 200, width: 100, height: 60)
        let sides = CanvasEdgeRoute.facingSides(upper, lower, from: nil, to: nil)
        XCTAssertEqual(sides.from, "bottom")
        XCTAssertEqual(sides.to, "top")
        let legs = CanvasEdgeRoute.legs(
            from: CGPoint(x: 50, y: 66), fromSide: sides.from, to: CGPoint(x: 250, y: 194), toSide: sides.to)
        XCTAssertEqual(
            legs, [CGPoint(x: 50, y: 66), CGPoint(x: 50, y: 130), CGPoint(x: 250, y: 130), CGPoint(x: 250, y: 194)])
    }

    @MainActor func testOverlappingRowsMeetSideBySideAndKeepADrawnSide() {
        let left = CGRect(x: 0, y: 0, width: 100, height: 60)
        let right = CGRect(x: 200, y: 30, width: 100, height: 60)
        let free = CanvasEdgeRoute.facingSides(left, right, from: nil, to: nil)
        XCTAssertEqual(free.from, "right")
        XCTAssertEqual(free.to, "left")
        let drawn = CanvasEdgeRoute.facingSides(left, right, from: "top", to: nil)
        XCTAssertEqual(drawn.from, "top")
        XCTAssertEqual(drawn.to, "left")
    }
}
