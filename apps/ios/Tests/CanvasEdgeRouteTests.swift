import RuimtePulsar
import XCTest

@testable import Ruimte

final class CanvasEdgeRouteTests: XCTestCase {
    @MainActor func testNodesAboveEachOtherMeetBottomToTopWithOneJog() {
        let upper = CGRect(x: 0, y: 0, width: 100, height: 60)
        let lower = CGRect(x: 200, y: 200, width: 100, height: 60)
        let sides = CanvasEdgeRoute.facingSides(upper, lower, from: nil, to: nil)
        XCTAssertEqual(sides.from, .bottom)
        XCTAssertEqual(sides.to, .top)
        let legs = CanvasEdgeRoute.legs(
            from: CGPoint(x: 50, y: 66), fromSide: sides.from, to: CGPoint(x: 250, y: 194), toSide: sides.to)
        XCTAssertEqual(
            legs, [CGPoint(x: 50, y: 66), CGPoint(x: 50, y: 130), CGPoint(x: 250, y: 130), CGPoint(x: 250, y: 194)])
    }

    @MainActor func testOverlappingRowsMeetSideBySideAndKeepADrawnSide() {
        let left = CGRect(x: 0, y: 0, width: 100, height: 60)
        let right = CGRect(x: 200, y: 30, width: 100, height: 60)
        let free = CanvasEdgeRoute.facingSides(left, right, from: nil, to: nil)
        XCTAssertEqual(free.from, .right)
        XCTAssertEqual(free.to, .left)
        let drawn = CanvasEdgeRoute.facingSides(left, right, from: "top", to: "a side of a newer version")
        XCTAssertEqual(drawn.from, .top)
        XCTAssertEqual(drawn.to, .left)
    }

    func testTwoEdgesOneEachWayAreOneLineAndAThirdIsALineOfItsOwn() {
        let edges = [
            StoredCanvasViewEdgesItem(id: "ab", from: "a", to: "b"),
            StoredCanvasViewEdgesItem(id: "bc", from: "b", to: "c"),
            StoredCanvasViewEdgesItem(id: "ba", from: "b", to: "a"),
            StoredCanvasViewEdgesItem(id: "ba2", from: "b", to: "a"),
            StoredCanvasViewEdgesItem(id: "ab2", from: "a", to: "b"),
            StoredCanvasViewEdgesItem(id: "aa", from: "a", to: "a"),
            StoredCanvasViewEdgesItem(id: "ax", from: "a", to: "gone"),
        ]
        XCTAssertEqual(
            CanvasEdgeRoute.lines(edges, nodes: ["a", "b", "c"]),
            [
                CanvasEdgeLine(edge: 0, back: 2), CanvasEdgeLine(edge: 1, back: nil),
                CanvasEdgeLine(edge: 3, back: 4),
            ])
    }

    func testALineReachesTheViewportWhenItsNodesStandOnEitherSideOfIt() {
        let viewport = CGRect(x: 0, y: 0, width: 400, height: 800)
        let left = CGRect(x: -600, y: 300, width: 200, height: 100)
        let right = CGRect(x: 800, y: 300, width: 200, height: 100)
        let far = CGRect(x: 2000, y: 300, width: 200, height: 100)
        XCTAssertTrue(CanvasEdgeRoute.reaches(left, right, into: viewport))
        XCTAssertFalse(CanvasEdgeRoute.reaches(right, far, into: viewport))
        // A head and its gap stand just outside the nodes' frames.
        XCTAssertTrue(CanvasEdgeRoute.reaches(CGRect(x: 410, y: 0, width: 100, height: 100), far, into: viewport))
    }
}
