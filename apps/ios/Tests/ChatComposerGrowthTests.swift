import SwiftUI
import XCTest

@testable import Ruimte

@MainActor final class ChatComposerGrowthTests: XCTestCase {
    func testTypingPastTheMaximumHeightKeepsTheCaretInSight() async throws {
        let (view, window) = try await composer { $0 }
        defer { window.close() }
        try await type(in: view)
    }

    func testMeasuringTheFieldWiderLeavesTheTextItHoldsWhole() async throws {
        let (view, window) = try await composer { field in WideProbe { field } }
        defer { window.close() }
        try await type(in: view)
        XCTAssertGreaterThan(view.contentSize.height, view.bounds.height)
    }

    func testAMessageSentWhileItsLastWordIsComposedLeavesTheField() async throws {
        let draft = Draft()
        let (view, window) = try await composer(draft) { $0 }
        defer { window.close() }
        view.insertText("Hello ")
        view.setMarkedText("ni", selectedRange: NSRange(location: 2, length: 0))
        await displayFrames(2)
        XCTAssertEqual(draft.text, "Hello ni")
        draft.text = ""
        await displayFrames(2)
        XCTAssertEqual(view.text, "")
        view.insertText("Next")
        await displayFrames(2)
        XCTAssertEqual(draft.text, "Next")
    }

    func testAMessageThatComesBackWhileAWordIsComposedStays() async throws {
        let (composition, view, window) = try await savedComposer()
        defer { window.close() }
        composition.text = "First"
        _ = composition.takeOut()
        await displayFrames(2)
        view.insertText("Second ")
        view.setMarkedText("ni", selectedRange: NSRange(location: 2, length: 0))
        await displayFrames(2)
        composition.putBack()
        await displayFrames(2)
        XCTAssertEqual(view.text, "First\n\nSecond ni")
        view.insertText("!")
        await displayFrames(2)
        XCTAssertEqual(composition.text, "First\n\nSecond ni!")
    }

    func testAFileThatArrivesWhileAWordIsComposedStays() async throws {
        let (composition, view, window) = try await savedComposer()
        defer { window.close() }
        let id = try XCTUnwrap(composition.reserve("note.txt"))
        view.setMarkedText("ni", selectedRange: NSRange(location: 2, length: 0))
        await displayFrames(2)
        await composition.finishImport(id, data: Data("Note".utf8), name: "note.txt", mime: "text/plain")
        await displayFrames(2)
        view.insertText("!")
        await displayFrames(2)
        XCTAssertEqual(composition.uploads.map(\.name), ["note.txt"])
        XCTAssertEqual(composition.pills.count, 1)
        XCTAssertTrue(composition.text.contains("ni"))
    }

    private func savedComposer() async throws -> (ChatComposition, ComposerTextView, UIWindow) {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        addTeardownBlock { try? FileManager.default.removeItem(at: root) }
        let composition = ChatComposition(machineID: "machine", chatID: "chat", root: root)
        let (view, window) = try await composer { _ in CompositionField(composition: composition) }
        return (composition, view, window)
    }

    private func type(in view: ComposerTextView, line: UInt = #line) async throws {
        for word in 1...60 {
            view.insertText("word\(word) ")
            await displayFrames(1)
            let end = try XCTUnwrap(view.selectedTextRange?.end)
            let caret = view.caretRect(for: end)
            XCTAssertLessThanOrEqual(caret.maxY, view.bounds.maxY + 2, "word \(word)", line: line)
            XCTAssertGreaterThanOrEqual(caret.minY, view.bounds.minY - 2, "word \(word)", line: line)
        }
    }

    private func composer<Wrapped: View>(
        _ draft: Draft = Draft(), @ViewBuilder _ wrap: (Field) -> Wrapped
    ) async throws -> (ComposerTextView, UIWindow) {
        // Run first in a fresh host, this test can come before the host app's scene connects.
        for _ in 0..<60 where UIApplication.shared.connectedScenes.isEmpty { await displayFrames() }
        let host = UIHostingController(rootView: wrap(Field(draft: draft)))
        let window = UIWindow.showing(host, size: CGSize(width: 320, height: 500))
        await displayFrames(10)
        let view = try XCTUnwrap(host.view.descendant(of: ComposerTextView.self))
        XCTAssertTrue(view.isFirstResponder)
        return (view, window)
    }
}

@Observable private final class Draft {
    var text = ""
    var selection = NSRange(location: 0, length: 0)
    var focused = true
}

private struct Field: View {
    @Bindable var draft: Draft

    var body: some View {
        RichChatComposer(
            text: $draft.text, selection: $draft.selection, mentions: [], skills: [], focused: $draft.focused,
            maximumHeight: 147)
    }
}

private struct CompositionField: View {
    @Bindable var composition: ChatComposition
    @State private var focused = true

    var body: some View {
        RichChatComposer(
            text: $composition.text, selection: $composition.selection, mentions: [], skills: [], focused: $focused,
            pills: composition.pillLooks,
            edited: { text, edit in
                composition.edit(text, replacing: edit)
                return composition.pillLooks
            })
    }
}

/// Measures its child once more at a width its whole text fits on, as a stack does to learn how far a child stretches.
private struct WideProbe: Layout {
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let size = subviews[0].sizeThatFits(proposal)
        _ = subviews[0].sizeThatFits(ProposedViewSize(width: 20_000, height: nil))
        return size
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        subviews[0].place(at: bounds.origin, proposal: ProposedViewSize(bounds.size))
        _ = subviews[0].sizeThatFits(ProposedViewSize(width: 20_000, height: nil))
    }
}
