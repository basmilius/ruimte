import Foundation
import RuimtePulsar
import XCTest

@testable import Ruimte

/// Holds the composer's pills to ADE CORE's `toWire`, `fromWire` and stored drafts (`image-refs.ts`, `drafts.ts`). The
/// order cases are those of `CHAT_ATTACHMENT_ORDER_CASES` in `attachment-labels.fixture.test.ts`.
@MainActor final class ChatDraftPillsTests: XCTestCase {
    private func png(_ name: String) -> ChatUploadDescriptor {
        ChatUploadDescriptor(id: UUID(), name: name, mime: "image/png", size: 4)
    }

    private func pdf(_ name: String) -> ChatUploadDescriptor {
        ChatUploadDescriptor(id: UUID(), name: name, mime: "application/pdf", size: 4)
    }

    private func txt(_ name: String) -> ChatUploadDescriptor {
        ChatUploadDescriptor(id: UUID(), name: name, mime: "text/plain", size: 4)
    }

    /// A draft written the way a person reads it: `{i}` is a pill of the upload at index i.
    private func draft(_ template: String, _ uploads: [ChatUploadDescriptor]) -> (text: String, pills: [ChatDraftPill])
    {
        var text = ""
        var pills: [ChatDraftPill] = []
        var rest = Substring(template)
        while let open = rest.firstIndex(of: "{"), let close = rest[open...].firstIndex(of: "}") {
            text += rest[..<open]
            pills.append(
                ChatDraftPill(
                    location: (text as NSString).length, upload: uploads[Int(rest[rest.index(after: open)..<close])!].id
                ))
            text += ChatAttachmentText.object
            rest = rest[rest.index(after: close)...]
        }
        return (text + rest, pills)
    }

    private func wire(_ template: String, _ uploads: [ChatUploadDescriptor]) -> (text: String, order: [Int]) {
        let (text, pills) = draft(template, uploads)
        let wire = ChatAttachmentText.wire(text, slots: ChatAttachmentText.slots(text, pills: pills), uploads: uploads)
        return (wire.text, wire.order.compactMap { id in uploads.firstIndex { $0.id == id } })
    }

    func testPillsLeaveAsLabelsInTheOrderOfTheirFirstMention() {
        var sent = wire("put {1} into {0} as in {2}", [pdf("spec.pdf"), png("a.png"), png("b.png")])
        XCTAssertEqual(sent.text, "put [Image #1] into [File #1] as in [Image #2]")
        XCTAssertEqual(sent.order, [1, 0, 2])

        sent = wire("see {2}", [txt("notes.txt"), png("a.png"), pdf("spec.pdf"), png("b.png")])
        XCTAssertEqual(sent.text, "see [File #1]")
        XCTAssertEqual(sent.order, [2, 0, 1, 3])

        sent = wire("{1} replaces {0}", [pdf("old.pdf"), pdf("new.pdf")])
        XCTAssertEqual(sent.text, "[File #1] replaces [File #2]")
        XCTAssertEqual(sent.order, [1, 0])

        sent = wire("{1} and {0}, then {1} again", [png("a.png"), pdf("spec.pdf")])
        XCTAssertEqual(sent.text, "[File #1] and [Image #1], then [File #1] again")
        XCTAssertEqual(sent.order, [1, 0])

        sent = wire("nothing is named here", [pdf("spec.pdf"), png("a.png")])
        XCTAssertEqual(sent.text, "nothing is named here")
        XCTAssertEqual(sent.order, [0, 1])
    }

    func testAPillInCodeOrAQuoteIsSentAsItsLabelAndNamesNothing() {
        var sent = wire("run `{0}` on {1}", [txt("a.txt"), txt("b.txt")])
        XCTAssertEqual(sent.text, "run `[File #2]` on [File #1]")
        XCTAssertEqual(sent.order, [1, 0])

        sent = wire("> {0}\n\n{2} beside {1}", [png("a.png"), png("b.png"), pdf("spec.pdf")])
        XCTAssertEqual(sent.text, "> [Image #2]\n\n[File #1] beside [Image #1]")
        XCTAssertEqual(sent.order, [2, 1, 0])

        sent = wire("- > {0}\n- {1}", [png("a.png"), pdf("spec.pdf")])
        XCTAssertEqual(sent.text, "- > [Image #1]\n- [File #1]")
        XCTAssertEqual(sent.order, [1, 0])

        sent = wire("see [{0}](notes) and {1}", [txt("c.txt"), txt("d.txt")])
        XCTAssertEqual(sent.text, "see [[File #2]](notes) and [File #1]")
        XCTAssertEqual(sent.order, [1, 0])
    }

    func testALinkByReferenceAndAFenceAreReadAsTheDesktopReadsThem() {
        XCTAssertEqual(
            wire("{1}[x] and {0}\n\n[x]: /abc", [pdf("a.pdf"), pdf("b.pdf")]).text,
            "[File #2][x] and [File #1]\n\n[x]: /abc")
        XCTAssertEqual(
            wire("~~~\n    ~~~\n{0}\n~~~\n{1}", [pdf("a.pdf"), pdf("b.pdf")]).text,
            "~~~\n    ~~~\n[File #2]\n~~~\n[File #1]")
        XCTAssertEqual(
            wire("> ***\n{1} and {0}", [txt("a.txt"), txt("b.txt")]).text, "> ***\n[File #1] and [File #2]")
    }

    func testALabelTypedAsTextGetsABackslashOnlyWhereItWouldNameAFile() {
        let uploads = [png("a.png")]
        XCTAssertEqual(wire("[Image #1] is {0}", uploads).text, "\\[Image #1] is [Image #1]")
        XCTAssertEqual(wire("typed [Image #1] alone", uploads).text, "typed \\[Image #1] alone")
        // In code it stays text anyway, past the count it names nothing, and an escaped one is escaped already.
        XCTAssertEqual(wire("`[Image #1]` {0}", uploads).text, "`[Image #1]` [Image #1]")
        XCTAssertEqual(wire("[Image #2] and [File #1] {0}", uploads).text, "[Image #2] and [File #1] [Image #1]")
        XCTAssertEqual(wire("\\[Image #1] {0}", uploads).text, "\\[Image #1] [Image #1]")
    }

    func testAnObjectCharacterThatNamesNoFileLeavesNothing() {
        let uploads = [png("a.png")]
        let text = "a\(ChatAttachmentText.object)b"
        let wire = ChatAttachmentText.wire(text, slots: [nil], uploads: uploads)
        XCTAssertEqual(wire.text, "ab")
        XCTAssertEqual(wire.named, [false])
    }

    func testAMessageThatComesBackGetsItsPillsAgain() {
        let uploads = [pdf("spec.pdf"), png("a.png")]
        let back = ChatAttachmentText.fromWire(
            "put [Image #1] in `[File #1]` and [File #1], not \\[Image #1]", uploads: uploads)
        let object = ChatAttachmentText.object
        XCTAssertEqual(back.text, "put \(object) in `[File #1]` and \(object), not \\[Image #1]")
        XCTAssertEqual(back.pills.map(\.upload), [uploads[1].id, uploads[0].id])
        XCTAssertEqual(back.pills.map(\.location), [4, 25])
        let sent = ChatAttachmentText.wire(
            back.text, slots: ChatAttachmentText.slots(back.text, pills: back.pills), uploads: uploads)
        XCTAssertEqual(sent.text, "put [Image #1] in `[File #1]` and [File #1], not \\[Image #1]")
    }

    func testADraftIsStoredInTheShapeOfTheDesktopsAndReadBack() throws {
        let uploads = [pdf("spec.pdf"), png("a.png")]
        let (text, pills) = draft("🌍 see {1} and {0}", uploads)
        let record = ChatDraftRecord(
            text: text, uploads: uploads, caret: (text as NSString).length,
            imageRefs: pills.map { pill in
                ChatDraftImageRef(
                    from: pill.location, to: pill.location + 1, at: uploads.firstIndex { $0.id == pill.upload }!)
            })

        let stored = record.stored
        XCTAssertEqual(stored.text, "🌍 see [image] and [file]")
        XCTAssertEqual(
            stored.imageRefs,
            [ChatDraftImageRef(from: 7, to: 14, at: 1), ChatDraftImageRef(from: 19, to: 25, at: 0)])
        XCTAssertEqual(stored.caret, 25)
        XCTAssertEqual(stored.live, record)

        // A range that no longer covers the placeholder of its file's kind leaves its text alone.
        var moved = stored
        moved.imageRefs = [ChatDraftImageRef(from: 7, to: 14, at: 0)]
        XCTAssertEqual(moved.live.text, "🌍 see [image] and [file]")
        XCTAssertNil(moved.live.imageRefs)
    }

    func testAStoredDraftKeepsItsPillsAndAMissingFieldReadsAsNone() async throws {
        let root = temporaryPath()
        let composition = ChatComposition(machineID: "machine", chatID: "chat", root: root)
        composition.text = "Look"
        composition.selection = NSRange(location: 4, length: 0)
        let id = try XCTUnwrap(composition.reserve("a.png"))
        await composition.finishImport(id, data: Data("PNG".utf8), name: "a.png", mime: "image/png")
        await composition.flush()
        XCTAssertEqual(composition.text, "Look \(ChatAttachmentText.object) ")

        let file = composition.files.directory.appendingPathComponent("draft.json")
        let saved = try JSONDecoder().decode(ChatDraftRecord.self, from: Data(contentsOf: file))
        XCTAssertEqual(saved.text, "Look [image] ")
        XCTAssertEqual(saved.imageRefs, [ChatDraftImageRef(from: 5, to: 12, at: 0)])

        let restored = ChatComposition(machineID: "machine", chatID: "chat", root: root)
        XCTAssertEqual(restored.record, composition.record)
        XCTAssertEqual(restored.pillLooks.map(\.word), ["Image 1"])
    }

    func testDeletingTheLastPillOfAFileTakesTheFileWithItUntilUndone() async throws {
        let root = temporaryPath()
        let composition = ChatComposition(machineID: "machine", chatID: "chat", root: root)
        for name in ["a.png", "b.png"] {
            let id = try XCTUnwrap(composition.reserve(name))
            await composition.finishImport(id, data: Data(name.utf8), name: name, mime: "image/png")
        }
        let object = ChatAttachmentText.object
        XCTAssertEqual(composition.text, "\(object) \(object) ")
        let first = composition.uploads[0]

        // Backspace over the first of two pills that only a space keeps apart.
        let after = (composition.text as NSString).replacingCharacters(in: NSRange(location: 0, length: 1), with: "")
        composition.edit(after, replacing: ChatTextEdit(range: NSRange(location: 0, length: 1), length: 0))
        XCTAssertEqual(composition.uploads.map(\.name), ["b.png"])
        XCTAssertEqual(composition.removal?.message, "Removed image 1")
        composition.edit(composition.text + "now", replacing: nil)

        composition.undoRemoval()
        XCTAssertEqual(composition.uploads.first, first)
        XCTAssertEqual(composition.text, "\(object) \(object) now")
        XCTAssertEqual(composition.pills.map(\.upload), composition.uploads.map(\.id))
        XCTAssertNil(composition.removal)
    }

    func testAPillInCodeIsNoMentionSoDeletingItKeepsTheFile() async throws {
        let root = temporaryPath()
        let composition = ChatComposition(machineID: "machine", chatID: "chat", root: root)
        composition.text = "``"
        composition.selection = NSRange(location: 1, length: 0)
        let id = try XCTUnwrap(composition.reserve("a.txt"))
        await composition.finishImport(id, data: Data("a".utf8), name: "a.txt", mime: "text/plain")
        XCTAssertEqual(composition.pillLooks.map(\.named), [false])

        composition.edit("``", replacing: nil)
        XCTAssertEqual(composition.uploads.count, 1)
        XCTAssertNil(composition.removal)
    }

    /// Each question goes out as a blockquote, which ends the code block it opens.
    func testAPillUnderAQuestionWithAnOpenFenceNamesItsFile() async throws {
        let composition = ChatComposition(machineID: "machine", chatID: "chat", root: temporaryPath())
        composition.take(
            DraftContent(
                text: "```\nlet x\nSee\nTwo\nNo",
                quotes: [
                    DraftContentQuotesItem(
                        from: 0, to: 9, answer: .init(from: 10, to: 13), source: .init(itemId: "a")),
                    DraftContentQuotesItem(
                        from: 14, to: 17, answer: .init(from: 18, to: 20), source: .init(itemId: "b")),
                ]), rev: 1)
        composition.selection = NSRange(location: 13, length: 0)
        let id = try XCTUnwrap(composition.reserve("a.txt"))
        await composition.finishImport(id, data: Data("a".utf8), name: "a.txt", mime: "text/plain")
        XCTAssertEqual(composition.quotes.count, 2)
        XCTAssertEqual(composition.pillLooks.map(\.named), [true])
    }

    func testRemovingAFileFromTheStripTakesItsPillsAndAnUndoPutsThemBack() async throws {
        let root = temporaryPath()
        let composition = ChatComposition(machineID: "machine", chatID: "chat", root: root)
        let id = try XCTUnwrap(composition.reserve("spec.pdf"))
        await composition.finishImport(id, data: Data("pdf".utf8), name: "spec.pdf", mime: "application/pdf")
        composition.edit(composition.text + "and again ", replacing: nil)
        let upload = try XCTUnwrap(composition.uploads.first)
        composition.text = composition.text + ChatAttachmentText.object
        let looks = composition.pillLooks
        XCTAssertEqual(looks.count, 1, "an object character typed by hand names nothing")

        composition.remove(upload)
        XCTAssertTrue(composition.uploads.isEmpty)
        XCTAssertEqual(composition.removal?.message, "Removed file 1")
        await composition.flush()
        XCTAssertTrue(FileManager.default.fileExists(atPath: upload.url.path), "kept on disk while an undo may want it")

        composition.undoRemoval()
        XCTAssertEqual(composition.uploads, [upload])
        XCTAssertEqual(composition.pills, [ChatDraftPill(location: 0, upload: upload.id)])
    }

    func testAFileTakenOutIsNotOfferedBackOnceAnotherMessageStandsInTheField() async throws {
        let root = temporaryPath()
        let composition = ChatComposition(machineID: "machine", chatID: "chat", root: root)
        func takeOutAFile() async throws {
            let id = try XCTUnwrap(composition.reserve("a.png"))
            await composition.finishImport(id, data: Data("a".utf8), name: "a.png", mime: "image/png")
            composition.remove(try XCTUnwrap(composition.uploads.first))
            XCTAssertNotNil(composition.removal)
        }

        try await takeOutAFile()
        composition.beginEdit("queued", message: ChatDraftRecord(text: "Queued"), uploads: [])
        XCTAssertNil(composition.removal)

        try await takeOutAFile()
        composition.endEdit(keepingEdit: false)
        XCTAssertNil(composition.removal)
        XCTAssertTrue(composition.uploads.isEmpty)
    }
}
