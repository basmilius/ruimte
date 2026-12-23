import RuimtePulsar
import RuimteTransport
import XCTest

@testable import Ruimte

@MainActor final class CanvasTerminalPreviewsTests: XCTestCase {
    func testCardsFillAgainAfterThePageLeftWithAnUpdateOnItsWay() async {
        let machine = ScriptedMachine([
            .sessionAttach: { _ in
                .object([
                    "screen": .string("ready"), "cols": .number(80), "rows": .number(24), "exited": .bool(false),
                    "exitCode": .null,
                ])
            }
        ])
        let scheduler = ManualScheduler()
        let previews = CanvasTerminalPreviews(client: machine, scheduler: scheduler)
        previews.follow(["shell"])
        await waitForUpdate(scheduler)
        previews.stopAll()
        XCTAssertEqual(scheduler.pending, 0)

        previews.follow(["shell"])
        await waitForUpdate(scheduler)
        scheduler.advance(by: 250)
        XCTAssertEqual(previews.lines["shell"], ["ready"])
        previews.stopAll()
    }

    private func waitForUpdate(_ scheduler: ManualScheduler) async {
        for _ in 0..<1_000 where scheduler.pending == 0 { await Task.yield() }
        XCTAssertEqual(scheduler.pending, 1, "The screen did not arrive")
    }
}
