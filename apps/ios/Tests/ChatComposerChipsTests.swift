import RuimtePulsar
import SwiftUI
import XCTest

@testable import Ruimte

@MainActor final class ChatComposerChipsTests: XCTestCase {
    private let text = "Test #Streaming @model:claude/claude-opus-5-6 done"
    private let reference = NSRange(location: 5, length: 10)
    private let model = NSRange(location: 16, length: 29)

    func testAModelReadsByItsNameAndItsAccount() throws {
        let look = try looks(
            of: "@model:claude:claude_work/claude-opus-5-6 @model:grok/grok-9 @account:claude/claude_work")
        XCTAssertEqual(look.map(\.label), ["Opus 5.6", "grok-9", "Work"])
        XCTAssertEqual(look.map(\.lead), ["Work / ", "", ""])
        XCTAssertEqual(look.map(\.mark), [.provider("claude"), .provider("grok"), .provider("claude")])
    }

    func testAFileASkillAndAReferenceReadWithoutTheirSigil() throws {
        let look = try looks(of: "@src/main.swift $review $design #Streaming #Gone")
        XCTAssertEqual(look.map(\.label), ["src/main.swift", "review", "design", "Streaming", "#Gone"])
        XCTAssertEqual(look.map(\.tone), [.file, .skill, .skill, .neutral, .neutral])
        XCTAssertEqual(look[2].mark, .ruimte)
        XCTAssertNil(look[4].mark)
    }

    func testABackspaceTakesAChipWholeAndLeavesTheRest() async throws {
        let (draft, view, window) = try await composer()
        defer { window.close() }
        view.selectedRange = NSRange(location: NSMaxRange(model), length: 0)
        view.deleteBackward()
        await displayFrames(2)
        XCTAssertEqual(draft.text, "Test #Streaming  done")
        XCTAssertEqual(view.text, draft.text)
        XCTAssertEqual(view.selectedRange, NSRange(location: model.location, length: 0))
        view.undoManager?.undo()
        await displayFrames(2)
        XCTAssertEqual(draft.text, text)
    }

    func testAKeyThatCutsIntoAChipReplacesItWhole() async throws {
        let (draft, view, window) = try await composer()
        defer { window.close() }
        let allowed = view.delegate?.textView?(
            view, shouldChangeTextIn: NSRange(location: NSMaxRange(model) - 1, length: 1), replacementText: "")
        await displayFrames(2)
        XCTAssertEqual(allowed, false)
        XCTAssertEqual(draft.text, "Test #Streaming  done")
        XCTAssertEqual(view.text, draft.text)
    }

    func testTheCaretStepsOverAChip() async throws {
        let (_, view, window) = try await composer()
        defer { window.close() }
        view.selectedRange = NSRange(location: model.location, length: 0)
        view.selectedRange = NSRange(location: model.location + 1, length: 0)
        XCTAssertEqual(view.selectedRange.location, NSMaxRange(model))
        view.selectedRange = NSRange(location: NSMaxRange(model) - 1, length: 0)
        XCTAssertEqual(view.selectedRange.location, model.location)
        view.selectedRange = NSRange(location: 0, length: reference.location + 3)
        XCTAssertEqual(view.selectedRange, NSRange(location: 0, length: NSMaxRange(reference)))
    }

    func testTypingBehindAChipShowsWhatIsTyped() async throws {
        let (draft, view, window) = try await composer()
        defer { window.close() }
        view.selectedRange = NSRange(location: NSMaxRange(model), length: 0)
        view.insertText(",")
        await displayFrames(2)
        XCTAssertEqual(draft.text, "Test #Streaming @model:claude/claude-opus-5-6, done")
        XCTAssertNil(view.textStorage.attribute(ComposerChipRanges.key, at: NSMaxRange(model), effectiveRange: nil))
    }

    func testAChipTakesItsOwnWidthAndNeverMoreThanTheField() async throws {
        let path = "src/" + String(repeating: "folder/", count: 20) + "main.swift"
        let (_, view, window) = try await composer("A @\(path) b", mentions: [path])
        defer { window.close() }
        let end = try XCTUnwrap(view.position(from: view.beginningOfDocument, offset: 3 + path.count))
        let start = try XCTUnwrap(view.position(from: view.beginningOfDocument, offset: 2))
        XCTAssertLessThanOrEqual(view.caretRect(for: end).maxX, view.bounds.maxX + 2)
        XCTAssertEqual(view.caretRect(for: start).minX, 0, accuracy: 2)
        XCTAssertLessThan(view.contentSize.height, view.caretRect(for: end).height * 4)
    }

    func testAnAnswerUnderAnOpenCodeBlockShowsItsChipsAndNoCode() async throws {
        let question = "Run this\n```sh\nmake"
        let words = question + "\nWith @src/main.swift"
        let asked = NSRange(location: 0, length: (question as NSString).length)
        let (_, view, window) = try await composer(words, mentions: ["src/main.swift"], questions: [asked])
        defer { window.close() }
        let answer = NSMaxRange(asked) + 1
        XCTAssertNotNil(view.textStorage.attribute(ComposerChipRanges.key, at: answer + 5, effectiveRange: nil))
        XCTAssertNil(view.textStorage.attribute(.backgroundColor, at: answer, effectiveRange: nil))
        XCTAssertNotNil(view.textStorage.attribute(.backgroundColor, at: answer - 2, effectiveRange: nil))
        XCTAssertNil(view.textStorage.attribute(.backgroundColor, at: 0, effectiveRange: nil))
    }

    private var chips: ChatComposerChips {
        get throws {
            ChatComposerChips(
                providers: [
                    ProviderWire.provider(
                        "claude", name: "Claude Code",
                        models: [
                            .object([
                                "slug": .string("claude-opus-5-6"), "name": .string("Opus 5.6"),
                                "legacy": .bool(false), "isDefault": .bool(true), "options": .array([]),
                            ])
                        ]
                    ).providerInfo
                ],
                accounts: ProviderAccountList(entries: [
                    ProviderAccountEntry(id: "claude", kind: "claude"),
                    ProviderAccountEntry(id: "claude_work", kind: "claude", label: "Work"),
                ]),
                referables: [ChatReferable(id: "streaming", name: "Streaming", kind: "chat", group: .views)],
                provider: "claude", account: "claude")
        }
    }

    private func looks(of text: String) throws -> [ChatComposerChipLook] {
        let picked = ChatDraftSyntax.tokens(
            in: text, mentions: ["src/main.swift"], skills: ["review", "ruimte-design"],
            references: [
                ChatDraftReference(id: "streaming", title: "Streaming"), ChatDraftReference(id: "gone", title: "Gone"),
            ])
        let chips = try chips
        return ChatDraftSyntax.allTokens(in: text, picked: picked).map {
            chips.look($0, spelled: (text as NSString).substring(with: $0.range))
        }
    }

    private func composer(
        _ words: String? = nil, mentions: [String] = [], questions: [NSRange] = []
    ) async throws -> (ChipDraft, ComposerTextView, UIWindow) {
        for _ in 0..<60 where UIApplication.shared.connectedScenes.isEmpty { await displayFrames() }
        let draft = ChipDraft()
        draft.text = words ?? text
        let host = UIHostingController(
            rootView: ChipField(draft: draft, mentions: mentions, questions: questions, chips: try chips))
        let window = UIWindow.showing(host, size: CGSize(width: 320, height: 500))
        await displayFrames(10)
        return (draft, try XCTUnwrap(host.view.descendant(of: ComposerTextView.self)), window)
    }
}

@Observable private final class ChipDraft {
    var text = ""
    var selection = NSRange(location: 0, length: 0)
    var focused = true
}

private struct ChipField: View {
    @Bindable var draft: ChipDraft
    let mentions: [String]
    let questions: [NSRange]
    let chips: ChatComposerChips

    var body: some View {
        RichChatComposer(
            text: draft.text, selection: $draft.selection, mentions: mentions, skills: [],
            references: [ChatDraftReference(id: "streaming", title: "Streaming")], questions: questions,
            focused: $draft.focused,
            chips: chips,
            edited: { text, _ in
                draft.text = text
                return []
            })
    }
}
