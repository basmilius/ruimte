import RuimtePulsar
import RuimteTransport
import XCTest

@testable import Ruimte

@MainActor final class ChatMenuActionTests: XCTestCase {
    func testRenamingAChatViewSetsItsNameAndANodeItsTitle() throws {
        let views: [JSONValue] = [
            .object(["id": .string("chat-view"), "kind": .string("chat"), "name": .string("Old")]),
            .object([
                "id": .string("canvas"), "kind": .string("canvas"), "name": .string("Main"),
                "nodes": .array([
                    .object(["id": .string("chat-node"), "kind": .string("chat"), "title": .string("Old node")])
                ]),
            ]),
        ]
        let view = try XCTUnwrap(ChatRename.renamed(views, chatID: "chat-view", to: " New "))
        XCTAssertEqual(view[0].text("name"), "New")
        XCTAssertEqual(view[0].text("titleSource"), "user")
        XCTAssertEqual(view[1], views[1])

        let node = try XCTUnwrap(ChatRename.renamed(views, chatID: "chat-node", to: "Node"))
        XCTAssertEqual(node[1].list("nodes")[0].text("title"), "Node")
        XCTAssertEqual(node[1].text("name"), "Main")
    }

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

    func testRenamingNeedsANameAndAChatTheProjectHolds() {
        let views: [JSONValue] = [.object(["id": .string("chat"), "kind": .string("chat"), "name": .string("A")])]
        XCTAssertNil(ChatRename.renamed(views, chatID: "chat", to: "   "))
        XCTAssertNil(ChatRename.renamed(views, chatID: "missing", to: "B"))
    }
}
