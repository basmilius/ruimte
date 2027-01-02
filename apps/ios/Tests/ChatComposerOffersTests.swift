import RuimtePulsar
import RuimteTransport
import XCTest

@testable import Ruimte

/// What the composer offers beside typing: earlier and stashed prompts, a suggested one, and questions to answer.
@MainActor final class ChatComposerOffersTests: XCTestCase {
    private var root: URL!
    private var defaults: UserDefaults!
    private var suite = ""
    private var machine: ScriptedMachine!
    private var model: ChatModel!

    override func setUp() async throws {
        root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        suite = "composer-offers-\(UUID().uuidString)"
        defaults = UserDefaults(suiteName: suite)
        machine = ScriptedMachine()
        model = chat("chat")
    }

    override func tearDown() async throws {
        await model.composition.flush()
        model = nil
        defaults.removePersistentDomain(forName: suite)
        try? FileManager.default.removeItem(at: root)
    }

    func testAStashedPromptComesBackInAnotherChat() throws {
        let stash = ChatStash(defaults: defaults)
        model.draft = "Look at #Plan with $review"
        model.composition.pick(skills: ["review"], references: [ChatDraftReference(id: "plan", title: "Plan")])
        XCTAssertTrue(stash.put(model.composition))
        XCTAssertTrue(model.composition.isEmpty)

        let other = chat("other")
        other.draft = "First"
        let kept = ChatStash(defaults: defaults)
        try kept.restore(XCTUnwrap(kept.prompts.first), in: other.composition)
        XCTAssertEqual(other.draft, "First\n\nLook at #Plan with $review")
        XCTAssertEqual(other.composition.tokens.map(\.value), ["plan", "review"])
        XCTAssertTrue(ChatStash(defaults: defaults).prompts.isEmpty)
    }

    func testAStashedQuoteLeadsToItsReplyOnlyInItsOwnChat() throws {
        let stash = ChatStash(defaults: defaults)
        for (id, source) in [("chat", "reply"), ("other", nil)] {
            model.composition.ask(["One", "Two"], from: "reply")
            stash.put(model.composition)
            let target = id == "chat" ? model! : chat(id)
            try stash.restore(XCTUnwrap(stash.prompts.first), in: target.composition)
            XCTAssertEqual(target.composition.quotes.map(\.source?.itemId), [source, source])
            target.composition.clear()
        }
    }

    func testTheStashKeepsTheNewestAndTakesNothingEmpty() {
        let stash = ChatStash(defaults: defaults)
        XCTAssertFalse(stash.put(model.composition))
        for index in 0...ChatStash.limit {
            model.draft = "Prompt \(index)"
            stash.put(model.composition)
        }
        XCTAssertEqual(stash.prompts.count, ChatStash.limit)
        XCTAssertEqual(stash.prompts.first?.title, "Prompt \(ChatStash.limit)")
        XCTAssertEqual(stash.prompts.last?.title, "Prompt 1")
    }

    func testStepsThroughEarlierPromptsAndBackToAnEmptyComposer() {
        model.items = [asked("a", "First"), asked("b", "Second")]
        model.stepPrompt(-1)
        XCTAssertEqual(model.draft, "Second")
        model.stepPrompt(-1)
        model.stepPrompt(-1)
        XCTAssertEqual(model.draft, "First")
        model.stepPrompt(1)
        XCTAssertEqual(model.draft, "Second")
        model.stepPrompt(1)
        XCTAssertTrue(model.composition.isEmpty)
    }

    func testAnEditedPromptIsADraftAnArrowLeavesAlone() {
        model.items = [asked("a", "First"), asked("b", "Second")]
        model.stepPrompt(-1)
        model.draft += "!"
        model.stepPrompt(-1)
        XCTAssertEqual(model.draft, "Second!")
        XCTAssertFalse(model.canRecall)
    }

    func testAnEarlierPromptWithoutItsFileNamesItInWords() {
        let file: JSONValue = .object([
            "id": .string("file"), "name": .string("a.txt"), "mime": .string("text/plain"), "size": .number(3),
            "path": .string("/a.txt"),
        ])
        model.items = [asked("a", "Read [File #1] now", ["attachments": .array([file])])]
        model.stepPrompt(-1)
        XCTAssertEqual(model.draft, "Read \(ChatAttachmentText.word(image: false, n: 1)) now")
    }

    func testASuggestionShowsOverAnEmptyComposerUntilItIsDismissed() throws {
        attach(suggestion: "Run the tests")
        XCTAssertEqual(model.offeredPrompt, "Run the tests")
        model.draft = "No"
        XCTAssertNil(model.offeredPrompt)
        model.draft = ""
        model.acceptSuggestion()
        XCTAssertEqual(model.draft, "Run the tests")
        model.draft = ""
        model.dismissSuggestion()
        XCTAssertNil(model.offeredPrompt)
        attach(suggestion: "Push it")
        XCTAssertEqual(model.offeredPrompt, "Push it")
        attach(suggestion: nil)
        XCTAssertNil(model.offeredPrompt)
    }

    func testPointsOfAReplyBecomeQuestionsWithTheCaretUnderTheFirst() {
        model.draft = "Thanks"
        model.composition.ask(["One", "Two"], from: "reply")
        XCTAssertEqual(model.draft, "Thanks\nOne\n\nTwo\n")
        XCTAssertEqual(model.composition.selection, NSRange(location: 11, length: 0))
        XCTAssertEqual(model.composition.openQuestions.count, 2)
        XCTAssertFalse(model.composition.asksOnly)
    }

    func testOneQuotedPointStandsApartFromItsAnswer() {
        model.composition.ask(["One"], from: "reply")
        XCTAssertEqual(model.composition.quote, "One")
        XCTAssertEqual(model.composition.quoteSource, "reply")
        XCTAssertEqual(model.draft, "")
    }

    func testTheFirstSendWaitsWhileAQuestionIsOpen() {
        model.composition.ask(["One", "Two"], from: "reply")
        XCTAssertTrue(model.holdForQuestions())
        XCTAssertTrue(model.heldForQuestions)
        XCTAssertFalse(model.holdForQuestions(), "The second send goes")
        model.composition.edit(model.draft + "Yes", replacing: nil)
        XCTAssertFalse(model.heldForQuestions)
        XCTAssertTrue(model.holdForQuestions(), "An edit makes it another message")
        model.showOpenQuestion()
        XCTAssertEqual(model.composition.selection.location, 4)
    }

    func testAPasteMakesChipsOfWhatItSpells() async {
        model.referenceSource.items = {
            [ChatReferable(id: "plan", name: "Plan", kind: "drawing", group: .views)]
        }
        model.referenceSource.viewReferences = { true }
        model.ruimteSkills = { [RuimteSkill(name: "ruimte-design", title: "design", description: "")] }
        let text = "Use $design on #Plan, not #Other or $nothing"
        model.draft = text
        await model.pasted(text)
        XCTAssertEqual(model.composition.tokens.map(\.value), ["ruimte-design", "plan"])
    }

    func testReadsTheParagraphsAndItemsOfAReplyAsPoints() {
        XCTAssertEqual(
            ChatPoints.of("## Plan\n\nWe *could*:\n\n- do **this**\n- or `that`\n  - or less\n\n---\n\n> Quoted"),
            ["Plan", "We could:", "do this", "or that", "or less", "Quoted"])
    }

    private func chat(_ id: String) -> ChatModel {
        let model = ChatModel(client: machine, chatID: id, machineID: suite, draftRoot: root)
        model.connected = true
        return model
    }

    private func asked(_ id: String, _ text: String, _ more: [String: JSONValue] = [:]) -> ChatItem {
        ChatWire.item(id, "user", at: 1, more.merging(["text": .string(text)]) { $1 }).chatItem
    }

    private func attach(suggestion: String?) {
        var answer: [String: JSONValue] = [
            "info": ChatWire.info(), "items": .array([]), "history": .object(["start": .number(0), "cursor": .null]),
        ]
        if let suggestion { answer["suggestion"] = .string(suggestion) }
        model.attached(.object(answer), since: nil)
    }
}
