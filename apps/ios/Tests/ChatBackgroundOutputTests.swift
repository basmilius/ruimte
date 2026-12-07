import RuimtePulsar
import XCTest

@testable import Ruimte

final class ChatBackgroundOutputTests: XCTestCase {
    func testAnAnswerReadsItsOutputSizeAndWhetherTheCommandEnded() {
        let read = ChatBackgroundOutput(
            .object([
                "output": .string("tick 9\n"), "size": .number(9000), "truncated": .bool(true), "ended": .bool(false),
            ]))
        XCTAssertEqual(read?.output, "tick 9\n")
        XCTAssertEqual(read?.size, 9000)
        XCTAssertEqual(read?.truncated, true)
        XCTAssertEqual(read?.ended, false)
    }

    func testAnAnswerWithoutOutputIsNone() {
        XCTAssertNil(ChatBackgroundOutput(.object(["size": .number(0)])))
    }

    func testARedrawnLineKeepsOnlyWhatWasDrawnLast() {
        XCTAssertEqual(ChatBackgroundOutput.settled("start\n10%\r50%\r100%\ndone"), "start\n100%\ndone")
    }

    func testACarriageReturnBeforeALineBreakIsPartOfTheBreak() {
        XCTAssertEqual(ChatBackgroundOutput.settled("one\r\ntwo\r\n"), "one\ntwo\n")
    }
}
