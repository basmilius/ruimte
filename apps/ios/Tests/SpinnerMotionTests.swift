import XCTest

@testable import Ruimte

final class SpinnerMotionTests: XCTestCase {
    func testAtRestTheBodiesStandAcrossFromEachOther() {
        let bodies = SpinnerMotion.bodies(at: 0)
        assertBody(bodies[0], x: 5.5, y: 12, radius: 4.4 * 0.87, opacity: 0.75)
        assertBody(bodies[1], x: 18.5, y: 12, radius: 3.3 * 0.87, opacity: 0.75)
    }

    func testTheNearBodyGrowsAndTheFarOneFades() {
        // A quarter turn of 1.6 seconds, with the plane 6 of its 90 steps on.
        let bodies = SpinnerMotion.bodies(at: 0.4)
        let plane = 24.0 * .pi / 180
        assertBody(
            bodies[0], x: 12 - 3.6 * sin(plane), y: 12 + 3.6 * cos(plane), radius: 4.4 * 1.12, opacity: 1)
        assertBody(
            bodies[1], x: 12 + 3.6 * sin(plane), y: 12 - 3.6 * cos(plane), radius: 3.3 * 0.62, opacity: 0.5)
    }

    func testTheBodiesMoveInStepsOfAFifteenthOfASecond() {
        XCTAssertEqual(SpinnerMotion.bodies(at: 0.07), SpinnerMotion.bodies(at: 0.13))
        XCTAssertNotEqual(SpinnerMotion.bodies(at: 0.13), SpinnerMotion.bodies(at: 0.14))
    }

    func testTheTurnAndThePlaneComeBackTogether() {
        for (body, later) in zip(SpinnerMotion.bodies(at: 0.4), SpinnerMotion.bodies(at: 24.4)) {
            assertBody(later, x: body.center.x, y: body.center.y, radius: body.radius, opacity: body.opacity)
        }
    }

    func testEaseInOutIsCSSs() {
        XCTAssertEqual(EclipseMotion.easeInOut(0), 0, accuracy: 1e-6)
        XCTAssertEqual(EclipseMotion.easeInOut(0.5), 0.5, accuracy: 1e-6)
        XCTAssertEqual(EclipseMotion.easeInOut(1), 1, accuracy: 1e-6)
        // cubic-bezier(0.42, 0, 0.58, 1) at a quarter, as a browser computes it.
        XCTAssertEqual(EclipseMotion.easeInOut(0.25), 0.1291, accuracy: 1e-3)
        XCTAssertEqual(EclipseMotion.easeInOut(0.75), 0.8709, accuracy: 1e-3)
    }

    private func assertBody(
        _ body: SpinnerMotion.Body, x: CGFloat, y: CGFloat, radius: CGFloat, opacity: Double, line: UInt = #line
    ) {
        XCTAssertEqual(body.center.x, x, accuracy: 0.001, line: line)
        XCTAssertEqual(body.center.y, y, accuracy: 0.001, line: line)
        XCTAssertEqual(body.radius, radius, accuracy: 0.001, line: line)
        XCTAssertEqual(body.opacity, opacity, accuracy: 0.001, line: line)
    }
}
