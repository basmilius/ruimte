import UIKit
import XCTest

@testable import Ruimte

final class ChatDraftKeysTests: XCTestCase {
    func testReturnStartsTheNextItem() {
        XCTAssertEqual(returned("- apples"), "- apples\n- ")
        XCTAssertEqual(returned("  * apples"), "  * apples\n  * ")
        XCTAssertEqual(returned("9. apples"), "9. apples\n10. ")
        XCTAssertEqual(returned("2) apples"), "2) apples\n3) ")
        XCTAssertEqual(returned("- [x] done"), "- [x] done\n- [ ] ")
    }

    func testReturnInAnItemMovesTheRestToTheNext() {
        XCTAssertEqual(returned("- red green", at: 6), "- red \n- green")
    }

    func testReturnOnAnEmptyItemLeavesTheList() {
        XCTAssertEqual(returned("- apples\n- "), "- apples\n")
        XCTAssertEqual(returned("- [ ] "), "")
    }

    func testReturnElsewhereOnlyAddsALine() {
        XCTAssertNil(returned("apples"))
        XCTAssertNil(returned("-apples"))
        XCTAssertNil(returned("- apples", at: 1))
        XCTAssertNil(returned("```\n- apples"))
        XCTAssertNil(ChatDraftKeys.returned(in: "- apples", selection: NSRange(location: 3, length: 2)))
        XCTAssertEqual(returned("```\na\n```\n- apples"), "```\na\n```\n- apples\n- ")
    }

    func testTabIndentsOnlyInACodeBlock() {
        XCTAssertNil(tabbed("a"))
        XCTAssertEqual(tabbed("```\na"), "```\na   ")
        XCTAssertEqual(tabbed("```\n      a", back: true), "```\n  a")
        XCTAssertNil(tabbed("```\na", back: true))
        XCTAssertNil(tabbed("```\na\n```\nb"))
    }

    func testTheFirstWordOfABlockStartsWithACapital() {
        for text in ["- ", "3. ", "- [ ] ", "> ", "## ", "a\n- "] {
            XCTAssertEqual(capitals(text), .words, text)
        }
    }

    func testAWordThatGoesOnWithASentenceStaysSmall() {
        for text in [
            "Fruit, bijv. ", "Fruit, e.g. ", "Wait... ", "Hello,\n", "@", "Done. #", "`a. ", "```\n", "```\n- ",
        ] {
            XCTAssertNotEqual(capitals(text), .words, text)
        }
        for text in ["Fruit, bijv. ", "Fruit, e.g. ", "Wait... ", "Hello,\n", "@", "Done. #", "`a. ", "```\n"] {
            XCTAssertEqual(capitals(text), .none, text)
        }
    }

    func testASentenceKeepsTheKeyboardsOwnRule() {
        for text in ["", "Done. ", "Done\n", "Apples, pears, etc. ", "one two ", "Ask dr. "] {
            XCTAssertEqual(capitals(text), .sentences, text)
        }
    }

    func testAutocorrectAddsNoCapitalInTheMiddleOfASentence() {
        func kept(_ text: String, _ word: String, _ correction: String) -> String? {
            ChatDraftKeys.uncapitalized(
                in: text, range: (text as NSString).range(of: word), correction: correction)
        }
        XCTAssertEqual(kept("Fruit, bijv. peren", "peren", "Peren"), "peren")
        XCTAssertEqual(kept("Fruit, bijv. peren", "peren", "Peren "), "peren")
        XCTAssertNil(kept("Fruit, bijv. perne", "perne", "Peren"), "It corrects more than the capital")
        XCTAssertNil(kept("Fruit. peren", "peren", "Peren"), "A sentence starts here")
    }

    private func capitals(_ text: String) -> UITextAutocapitalizationType {
        ChatDraftKeys.capitals(in: text, at: (text as NSString).length)
    }

    private func returned(_ text: String, at place: Int? = nil) -> String? {
        let caret = NSRange(location: place ?? (text as NSString).length, length: 0)
        return ChatDraftKeys.returned(in: text, selection: caret).map {
            (text as NSString).replacingCharacters(in: $0.range, with: $0.text)
        }
    }

    private func tabbed(_ text: String, back: Bool = false) -> String? {
        let caret = NSRange(location: (text as NSString).length, length: 0)
        return ChatDraftKeys.tabbed(in: text, selection: caret, back: back).map {
            (text as NSString).replacingCharacters(in: $0.range, with: $0.text)
        }
    }
}
