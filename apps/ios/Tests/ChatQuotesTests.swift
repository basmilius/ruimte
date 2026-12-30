import Foundation
import RuimtePulsar
import XCTest

@testable import Ruimte

/// Holds the quotes of a message and a draft to ADE CORE's `chat-quotes.ts` and `quote.ts`.
final class ChatQuotesTests: XCTestCase {
    private let message = "Before\n\n> One\n>\n> more 🌍\n\nYes\n\n> Two\n\n---\n\nAfter\n\n---\n\nEnd"

    /// The quotes of `message`: the first answered, the second not.
    private var quotes: [ChatQuote] {
        let source = message as NSString
        let place = { (part: String) in source.range(of: part) }
        let first = place("> One\n>\n> more 🌍")
        return [
            ChatQuote(
                from: first.location, to: NSMaxRange(first),
                answer: .init(from: place("Yes").location, to: NSMaxRange(place("Yes"))), source: .init(itemId: "a")),
            ChatQuote(from: place("> Two").location, to: NSMaxRange(place("> Two"))),
        ]
    }

    private func read(_ text: String, _ quotes: [ChatQuote]) -> [String] {
        let source = text as NSString
        return ChatQuote.parts(text, quotes).flatMap { part -> [String] in
            switch part {
            case .text(let range): return [source.substring(with: range)]
            case .quote(let quote, let words):
                return ["? " + words] + (quote.answer.map { [source.substring(with: $0.range)] } ?? [])
            }
        }
    }

    func testAMessageReadsAsItsQuestionsTheirAnswersAndTheTextAround() {
        XCTAssertEqual(
            read(message, quotes), ["Before", "? One\n\nmore 🌍", "Yes", "? Two", "After\n\n---\n\nEnd"],
            "Only the rule that sets the text apart goes")
        XCTAssertEqual(ChatQuote.line(message, quotes), "Yes")
        XCTAssertEqual(ChatQuote.line(message, [quotes[1]]), "Two")
        XCTAssertEqual(ChatQuote.line("Why?", []), "Why?")
    }

    func testOffsetsThatDoNotFitAreLeftOut() {
        let length = message.utf16.count
        let bad = [
            ChatQuote(from: -4, to: 3), ChatQuote(from: 5, to: 5), ChatQuote(from: 9, to: 2),
            ChatQuote(from: length - 2, to: length + 1), ChatQuote(from: .max - 1, to: .max),
            // Over the first one.
            ChatQuote(from: quotes[0].from + 2, to: quotes[0].to),
        ]
        XCTAssertEqual(read(message, bad + quotes), read(message, quotes))
        var lost = quotes[0]
        lost.answer = .init(from: 3, to: length + 9)
        XCTAssertEqual(ChatQuote.standing([lost], in: message).map(\.answer), [nil], "The question stays")
        XCTAssertEqual(read("", bad + quotes), [])
    }

    func testADraftBecomesMarkdownAndComesBack() {
        let text = "Before\nOne\n\nmore\nYes\nTwo\n\nAfter"
        let draft = ChatDraftBody(
            text: text,
            quotes: [
                ChatQuote(from: 7, to: 16, answer: .init(from: 17, to: 20), source: .init(itemId: "a")),
                ChatQuote(from: 21, to: 24, answer: .init(from: 25, to: 25)),
            ])
        XCTAssertEqual(draft.quotes.count, 2)
        let sent = draft.markdown()
        XCTAssertEqual(sent.text, "Before\n\n> One\n>\n> more\n\nYes\n\n---\n\nAfter", "Nobody answered the second")
        let back = ChatDraftBody(message: sent.text, pills: [], quotes: sent.quotes)
        XCTAssertEqual(back.text, "Before\nOne\n\nmore\nYes\nAfter")
        XCTAssertEqual(back.quotes, [draft.quotes[0]])
        let only = ChatDraftBody(quote: "One", source: nil, text: "")
        XCTAssertEqual(only.markdown().text, "> One")
        XCTAssertEqual(only.markdown().quotes, [ChatQuote(from: 0, to: 5)])
    }

    func testQuotesFollowWhatIsTyped() {
        // One question answered with "Yes", then a second line of the person's own.
        let text = "One\nYes\nEnd"
        let quote = ChatQuote(from: 0, to: 3, answer: .init(from: 4, to: 7))
        func after(_ range: NSRange, _ with: String) -> [String] {
            let next = (text as NSString).replacingCharacters(in: range, with: with)
            let edit = ChatTextEdit(range: range, length: (with as NSString).length)
            return ChatQuote.following([quote], edit, in: next).flatMap { quote in
                [quote.question, quote.answer!.range].map { (next as NSString).substring(with: $0) }
            }
        }
        XCTAssertEqual(after(NSRange(location: 7, length: 0), ", now"), ["One", "Yes, now"])
        XCTAssertEqual(after(NSRange(location: 4, length: 3), ""), ["One", ""])
        XCTAssertEqual(after(NSRange(location: 3, length: 0), "\n"), ["One", "\nYes"])
        XCTAssertEqual(after(NSRange(location: 0, length: 0), "Hi\n"), ["Hi\nOne", "Yes"])
        XCTAssertEqual(after(NSRange(location: 7, length: 1), " "), ["One", "Yes End"])
        XCTAssertEqual(after(NSRange(location: 3, length: 1), " "), [], "Joined to its answer it is text")
        XCTAssertEqual(after(NSRange(location: 0, length: 11), ""), [])
    }

    func testOneBodyAboveAnotherKeepsTheQuotesOfBoth() {
        let above = ChatDraftBody(quote: "One", source: "a", text: "Yes \n")
        let below = ChatDraftBody(quote: "Two", source: "b", text: "No")
        let both = above.above(below)
        XCTAssertEqual(both.text, "One\nYes\nTwo\nNo")
        XCTAssertEqual(both.quotes.map(\.source?.itemId), ["a", "b"])
        XCTAssertEqual(above.above(ChatDraftBody(text: "End")).text, "One\nYes\nEnd")
        XCTAssertEqual(ChatDraftBody(text: "A").above(ChatDraftBody(text: "B")).text, "A\n\nB")
    }

    /// A name in a question was written by the agent, so it attaches nothing.
    func testANameInAQuestionIsNoReference() {
        let text = "See #Plan\n#Plan it is"
        let quote = ChatQuote(from: 0, to: 9, answer: .init(from: 10, to: 21))
        let plan = ChatDraftReference(id: "plan", title: "Plan")
        let found = ChatDraftSyntax.tokens(in: text, mentions: [], skills: [], references: [plan], outside: [quote])
        XCTAssertEqual(found.map(\.range.location), [10])
    }
}
