import RuimtePulsar
import XCTest

@testable import Ruimte

@MainActor final class ChatMenuActionTests: XCTestCase {
    func testAForkSaysAfterWhichTurnItBeganOnlyOverTheWholeThread() {
        let forkOf = ChatInfoForkOf(chatId: "original", turnId: "t2", at: 5)
        let moment: (Double) -> String = { "at\(Int($0))" }
        XCTAssertEqual(
            ChatForking.forkLine(forkOf: forkOf, turnIDs: ["t1", "t2", "t3"], complete: true, moment: moment),
            "Forked after turn 2, at5")
        XCTAssertEqual(
            ChatForking.forkLine(forkOf: forkOf, turnIDs: ["t2", "t3"], complete: false, moment: moment),
            "Forked at at5")
        XCTAssertNil(ChatForking.forkLine(forkOf: nil, turnIDs: [], complete: true, moment: moment))
    }
}
