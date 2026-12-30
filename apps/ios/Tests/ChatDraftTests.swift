import RuimtePulsar
import RuimteShared
import UIKit
import XCTest

@testable import Ruimte

final class ChatDraftTests: XCTestCase {
    private let suite = "ChatDraftTests.\(UUID().uuidString)"
    private lazy var defaults = UserDefaults(suiteName: suite)!

    override func tearDown() {
        defaults.removePersistentDomain(forName: suite)
        super.tearDown()
    }

    @MainActor func testRestoresCompleteDraftAndScopesItToMachine() async throws {
        let root = temporaryPath()
        let draft = ChatComposition(machineID: "first", chatID: "chat", root: root, defaults: defaults)
        draft.text = "Read @src/App.swift with $review 🌍"
        draft.mentions = ["src/App.swift"]
        draft.skills = ["review"]
        draft.chats = [ChatDraftReference(id: "other", title: "Design")]
        draft.selection = NSRange(location: 5, length: 4)
        draft.deliveryUncertain = true
        let id = try XCTUnwrap(draft.reserve("note.txt"))
        await draft.finishImport(id, data: Data("Contents".utf8), name: "note.txt", mime: "text/plain")
        await draft.flush()

        let restored = ChatComposition(machineID: "first", chatID: "chat", root: root, defaults: defaults)
        XCTAssertEqual(restored.record, draft.record)
        XCTAssertEqual(try Data(contentsOf: XCTUnwrap(restored.uploads.first).url), Data("Contents".utf8))
        XCTAssertTrue(ChatComposition(machineID: "second", chatID: "chat", root: root, defaults: defaults).text.isEmpty)
        XCTAssertNil(draft.storageProblem)
    }

    @MainActor func testMigratesLegacyTextOnlyAfterSuccessfulSave() async throws {
        let root = temporaryPath()
        defaults.set("Unsent message", forKey: "ruimte.chat.draft.legacy")
        let draft = ChatComposition(machineID: "machine", chatID: "legacy", root: root, defaults: defaults)
        XCTAssertEqual(draft.text, "Unsent message")
        XCTAssertTrue(draft.mentions.isEmpty)
        try Data("Not a directory".utf8).write(to: root)
        await draft.flush()
        XCTAssertNotNil(draft.storageProblem)
        XCTAssertEqual(defaults.string(forKey: "ruimte.chat.draft.legacy"), "Unsent message")
        XCTAssertEqual(draft.text, "Unsent message")
        try FileManager.default.removeItem(at: root)
        await draft.flush()
        XCTAssertNil(draft.storageProblem)
        XCTAssertNil(defaults.string(forKey: "ruimte.chat.draft.legacy"))
        XCTAssertEqual(
            ChatComposition(machineID: "machine", chatID: "legacy", root: root, defaults: defaults).text,
            "Unsent message")
    }

    @MainActor func testLateImportAfterRemovalCannotReappear() async throws {
        let root = temporaryPath()
        let draft = ChatComposition(machineID: "machine", chatID: "chat", root: root, defaults: defaults)
        let id = try XCTUnwrap(draft.reserve("photo.png"))
        draft.imports.removeAll()
        await draft.finishImport(id, data: Data([1, 2, 3]), name: "photo.png", mime: "image/png")
        XCTAssertTrue(draft.uploads.isEmpty)
        XCTAssertFalse(draft.importing)
    }

    @MainActor func testAPhotoIsAttachedInAFormatTheAgentCanSee() async throws {
        let root = temporaryPath()
        let draft = ChatComposition(machineID: "machine", chatID: "chat", root: root, defaults: defaults)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let image = UIGraphicsImageRenderer(size: CGSize(width: 3000, height: 1500), format: format).image {
            UIColor.red.setFill()
            $0.fill(CGRect(x: 0, y: 0, width: 3000, height: 1500))
        }
        let heic = try XCTUnwrap(image.heicData())
        let id = try XCTUnwrap(draft.reserve("Photo 1"))
        await draft.finishPhoto(id, data: heic, name: "Photo 1.heic", mime: "image/heic")
        let photo = try XCTUnwrap(draft.uploads.first)
        XCTAssertEqual(photo.name, "Photo 1.jpeg")
        XCTAssertEqual(photo.mime, "image/jpeg")
        XCTAssertEqual(UIImage(contentsOfFile: photo.url.path)?.size, CGSize(width: 2048, height: 1024))
        await draft.flush()
    }

    @MainActor func testASecondPictureThatNoLongerFitsShrinksWhenBothArriveAtOnce() async throws {
        let root = temporaryPath()
        let draft = ChatComposition(machineID: "machine", chatID: "chat", root: root, defaults: defaults)
        let png = try noise(width: 1900, height: 1000)
        XCTAssertGreaterThan(png.count * 2, MessageLimits.bytes)
        let first = try XCTUnwrap(draft.reserve("First.png"))
        let second = try XCTUnwrap(draft.reserve("Second.png"))
        async let one: Void = draft.finishPhoto(first, data: png, name: "First.png", mime: "image/png")
        async let two: Void = draft.finishPhoto(second, data: png, name: "Second.png", mime: "image/png")
        _ = await (one, two)
        XCTAssertTrue(draft.imports.isEmpty)
        XCTAssertEqual(draft.uploads.map(\.mime).sorted(), ["image/jpeg", "image/png"])
    }

    /// A picture a PNG cannot make smaller.
    private func noise(width: Int, height: Int) throws -> Data {
        var seed: UInt32 = 1
        let bytes = (0..<width * height * 4).map { _ -> UInt8 in
            seed = seed &* 1_664_525 &+ 1_013_904_223
            return UInt8(truncatingIfNeeded: seed >> 24)
        }
        let image = try XCTUnwrap(
            CGImage(
                width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: width * 4,
                space: CGColorSpaceCreateDeviceRGB(),
                bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue),
                provider: XCTUnwrap(CGDataProvider(data: Data(bytes) as CFData)), decode: nil, shouldInterpolate: false,
                intent: .defaultIntent))
        return try XCTUnwrap(UIImage(cgImage: image).pngData())
    }

    @MainActor func testReadingADraftThatWasBeingSentWritesNothing() async throws {
        let root = temporaryPath()
        let draft = ChatComposition(machineID: "machine", chatID: "chat", root: root, defaults: defaults)
        draft.text = "First"
        _ = draft.takeOut()
        await draft.flush()
        let second = ChatComposition(machineID: "machine", chatID: "chat", root: root, defaults: defaults)
        XCTAssertEqual(second.text, "First")
        draft.sent()
        await draft.flush()
        // Past the pause a change waits before it is saved.
        try await Task.sleep(for: .milliseconds(700))
        XCTAssertNil(try second.files.read()?.leaving)
        XCTAssertEqual(try second.files.read()?.text, "")
    }

    @MainActor func testAMessageAnEndedAppWasSendingCountsAsADraft() async throws {
        let root = temporaryPath()
        let draft = ChatComposition(machineID: "machine", chatID: "chat", root: root, defaults: defaults)
        XCTAssertFalse(draft.record.holdsMessage)
        draft.text = "First"
        XCTAssertTrue(draft.record.holdsMessage)
        _ = draft.takeOut()
        await draft.flush()
        XCTAssertEqual(try draft.files.read()?.holdsMessage, true)
        draft.sent()
        await draft.flush()
        XCTAssertEqual(try draft.files.read()?.holdsMessage, false)
    }

    @MainActor func testAttachmentLimitsIncludePendingImportsAndActualBytes() async throws {
        let root = temporaryPath()
        let draft = ChatComposition(machineID: "machine", chatID: "chat", root: root, defaults: defaults)
        for index in 0..<8 { XCTAssertNotNil(draft.reserve("File \(index)")) }
        XCTAssertNil(draft.reserve("Ninth"))
        draft.imports = []
        let first = try XCTUnwrap(draft.reserve("exact.bin"))
        await draft.finishImport(
            first, data: Data(repeating: 1, count: 10_485_760), name: "exact.bin",
            mime: "application/octet-stream")
        XCTAssertEqual(draft.uploads.count, 1)
        let next = try XCTUnwrap(draft.reserve("extra.bin"))
        await draft.finishImport(next, data: Data([1]), name: "extra.bin", mime: "application/octet-stream")
        XCTAssertEqual(draft.uploads.count, 1)
        XCTAssertNotNil(draft.imports.first?.error)
        XCTAssertNil(draft.validation)
    }

    @MainActor func testTakingBackMergesInsteadOfOverwritingNewWork() async throws {
        let root = temporaryPath()
        let draft = ChatComposition(machineID: "machine", chatID: "chat", root: root, defaults: defaults)
        draft.text = "New thought"
        draft.mentions = ["new.swift"]
        try draft.takeBack(
            ChatDraftRecord(text: "Earlier thought", mentions: ["old.swift"], skills: ["review"]), uploads: [])
        XCTAssertEqual(draft.text, "Earlier thought\n\nNew thought")
        XCTAssertEqual(Set(draft.mentions), ["old.swift", "new.swift"])
        XCTAssertEqual(draft.skills, ["review"])
        await draft.flush()
        XCTAssertEqual(try draft.files.read()?.text, draft.text)
    }

    func testOlderSaveCannotOverwriteNewerDraft() async throws {
        let root = temporaryPath()
        let files = ChatDraftFiles(machineID: "machine", chatID: "chat", root: root)
        try await files.save(ChatDraftRecord(text: "New"), revision: 2)
        try await files.save(ChatDraftRecord(text: "Old"), revision: 1)
        XCTAssertEqual(try files.read()?.text, "New")
    }

    @MainActor func testUnreadableDraftIsPreservedBeforeSavingNewWork() async throws {
        let root = temporaryPath()
        let files = ChatDraftFiles(machineID: "machine", chatID: "chat", root: root)
        try FileManager.default.createDirectory(at: files.directory, withIntermediateDirectories: true)
        let broken = Data("Unreadable draft".utf8)
        try broken.write(to: files.directory.appendingPathComponent("draft.json"))
        let draft = ChatComposition(machineID: "machine", chatID: "chat", root: root, defaults: defaults)
        XCTAssertTrue(draft.restoreFailed)
        draft.text = "New work"
        let id = try XCTUnwrap(draft.reserve("note.txt"))
        await draft.finishImport(id, data: Data("Note".utf8), name: "note.txt", mime: "text/plain")
        XCTAssertEqual(try Data(contentsOf: files.directory.appendingPathComponent("draft.json")), broken)
        await draft.recoverStorage()
        XCTAssertNil(draft.storageProblem)
        XCTAssertFalse(draft.restoreFailed)
        let restored = ChatComposition(machineID: "machine", chatID: "chat", root: root, defaults: defaults)
        XCTAssertEqual(restored.text, "\(ChatAttachmentText.object) New work")
        XCTAssertEqual(try Data(contentsOf: XCTUnwrap(restored.uploads.first).url), Data("Note".utf8))
        let backup = try XCTUnwrap(
            FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil).first {
                $0.lastPathComponent.contains("-recovered-")
            })
        XCTAssertEqual(try Data(contentsOf: backup.appendingPathComponent("draft.json")), broken)
    }

    func testSuggestionReplacesQueryAndPreservesUnicodeSelection() throws {
        let text = "🌍 Read @App"
        let range = NSRange(location: (text as NSString).length, length: 0)
        XCTAssertEqual(ChatDraftSyntax.query(in: text, selection: range)?.text, "App")
        let result = ChatDraftSyntax.insertion(text: text, selection: range, kind: "@", value: "src/App.swift")
        XCTAssertEqual(result.text, "🌍 Read @src/App.swift ")
        XCTAssertEqual(result.selection.location, (result.text as NSString).length)
        XCTAssertEqual(
            ChatDraftSyntax.tokens(in: result.text, mentions: ["src/App.swift"], skills: []).map(\.value),
            ["src/App.swift"])
    }

    func testSuggestionDoesNotOpenInCodeOrInTheMiddleOfAWord() {
        for text in ["`@file", "```swift\n@file", "mail@file", "Use /stop"] {
            XCTAssertNil(
                ChatDraftSyntax.query(in: text, selection: NSRange(location: (text as NSString).length, length: 0)),
                text)
        }
        let text = "$review"
        XCTAssertEqual(ChatDraftSyntax.query(in: text, selection: NSRange(location: text.count, length: 0))?.kind, "$")
    }

    func testRepeatedMatchesKeepPatternsAndUTF16RangesIndependent() {
        for _ in 0..<3 {
            XCTAssertEqual(
                ChatDraftSyntax.matches("[0-9]+", in: "🌍 42").map(\.range),
                [NSRange(location: 3, length: 2)])
            XCTAssertEqual(
                ChatDraftSyntax.matches(#"\p{L}+"#, in: "42 Équipe").map(\.range),
                [NSRange(location: 3, length: 6)])
            XCTAssertTrue(ChatDraftSyntax.matches("(", in: "text").isEmpty)
        }
    }

    func testChangingPickedNamesStayLiteralAndDoNotReusePreviousMatches() {
        for path in ["src/A.swift", "src/B[1].swift", "src/A.swift"] {
            let text = "🌍 @\(path). `@\(path)` @src/B1.swift"
            XCTAssertEqual(
                ChatDraftSyntax.tokens(in: text, mentions: [path], skills: []),
                [
                    ChatDraftToken(
                        range: NSRange(location: 3, length: (path as NSString).length + 1), value: path, kind: "@")
                ])
        }
    }

    @MainActor func testPromptLengthMatchesUTF16WireClientRule() async {
        let root = temporaryPath()
        let draft = ChatComposition(machineID: "machine", chatID: "chat", root: root, defaults: defaults)
        draft.text = String(repeating: "🌍", count: 60_000)
        XCTAssertNil(draft.validation)
        draft.text += "a"
        XCTAssertNotNil(draft.validation)
        await draft.flush()
    }

    @MainActor func testAMoveTakesMoreFilesAlongThanAMessageMayHold() async throws {
        let root = temporaryPath()
        let from = ChatComposition(machineID: "machine", chatID: "from", root: root, defaults: defaults)
        let to = ChatComposition(machineID: "machine", chatID: "to", root: root, defaults: defaults)
        for index in 0..<MessageLimits.files {
            let id = try XCTUnwrap(to.reserve("\(index).txt"))
            await to.finishImport(id, data: Data("There".utf8), name: "\(index).txt", mime: "text/plain")
        }
        let id = try XCTUnwrap(from.reserve("mine.txt"))
        await from.finishImport(id, data: Data("Mine".utf8), name: "mine.txt", mime: "text/plain")
        await from.move(to: to).value
        XCTAssertTrue(from.isEmpty)
        XCTAssertEqual(to.uploads.count, MessageLimits.files + 1)
        XCTAssertEqual(try Data(contentsOf: XCTUnwrap(to.uploads.first).url), Data("Mine".utf8))
        XCTAssertNotNil(to.validation, "A person takes one out before it is sent")
    }

    @MainActor func testAMoveThatCannotBeSavedKeepsTheMessageWhereItCameFrom() async throws {
        let root = temporaryPath()
        let from = ChatComposition(machineID: "machine", chatID: "from", root: root, defaults: defaults)
        let to = ChatComposition(machineID: "machine", chatID: "to", root: root, defaults: defaults)
        let id = try XCTUnwrap(from.reserve("mine.txt"))
        await from.finishImport(id, data: Data("Mine".utf8), name: "mine.txt", mime: "text/plain")
        from.text += "Keep this"
        let text = from.text
        // A file where the folder of the draft has to come.
        try Data().write(to: to.files.directory)
        await from.move(to: to).value
        XCTAssertNotNil(to.storageProblem)
        XCTAssertTrue(to.text.contains("Keep this"))
        let restored = ChatComposition(machineID: "machine", chatID: "from", root: root, defaults: defaults)
        XCTAssertEqual(restored.text, text)
        XCTAssertEqual(restored.uploads.map(\.name), ["mine.txt"])
        XCTAssertEqual(Set(restored.uploads.map(\.id)).count, 1)
        XCTAssertEqual(try Data(contentsOf: XCTUnwrap(restored.uploads.first).url), Data("Mine".utf8))
    }

    @MainActor func testAFileThatCannotBeCopiedStaysAndIsNamedWhereItsMessageWent() async throws {
        let root = temporaryPath()
        let from = ChatComposition(machineID: "machine", chatID: "from", root: root, defaults: defaults)
        let to = ChatComposition(machineID: "machine", chatID: "to", root: root, defaults: defaults)
        let id = try XCTUnwrap(from.reserve("mine.txt"))
        await from.finishImport(id, data: Data("Mine".utf8), name: "mine.txt", mime: "text/plain")
        from.text += "Keep this"
        try FileManager.default.removeItem(at: from.uploads[0].url)
        await from.move(to: to).value
        XCTAssertEqual(to.text.trimmingCharacters(in: .whitespaces), "Keep this")
        XCTAssertEqual(to.imports.map(\.name), ["mine.txt"])
        XCTAssertNotNil(to.imports.first?.error)
        XCTAssertEqual(from.uploads.map(\.name), ["mine.txt"])
        XCTAssertTrue(from.text.isEmpty)
    }

    @MainActor func testAnImportOnItsWayWhereAMessageMovesToIsKeptOverTheLimit() async throws {
        let root = temporaryPath()
        let from = ChatComposition(machineID: "machine", chatID: "from", root: root, defaults: defaults)
        let to = ChatComposition(machineID: "machine", chatID: "to", root: root, defaults: defaults)
        for index in 1..<MessageLimits.files {
            let id = try XCTUnwrap(to.reserve("\(index).txt"))
            await to.finishImport(id, data: Data("There".utf8), name: "\(index).txt", mime: "text/plain")
        }
        let last = try XCTUnwrap(to.reserve("last.txt"))
        let mine = try XCTUnwrap(from.reserve("mine.txt"))
        await from.finishImport(mine, data: Data("Mine".utf8), name: "mine.txt", mime: "text/plain")
        await from.move(to: to).value
        await to.finishImport(last, data: Data("Last".utf8), name: "last.txt", mime: "text/plain")
        XCTAssertTrue(to.imports.isEmpty)
        XCTAssertEqual(to.uploads.count, MessageLimits.files + 1)
        XCTAssertEqual(try Data(contentsOf: XCTUnwrap(to.uploads.last).url), Data("Last".utf8))
        XCTAssertNotNil(to.validation, "A person takes one out before it is sent")
    }

    /// The save clears away files no draft holds, on another thread than the one that copies.
    @MainActor func testACopyOutlivesTheSavesAroundIt() async throws {
        let root = temporaryPath()
        let from = ChatComposition(machineID: "machine", chatID: "from", root: root, defaults: defaults)
        let id = try XCTUnwrap(from.reserve("mine.txt"))
        await from.finishImport(id, data: Data("Mine".utf8), name: "mine.txt", mime: "text/plain")
        let files = ChatDraftFiles(machineID: "machine", chatID: "to", root: root)
        let saves = Task.detached {
            var revision = 0
            while !Task.isCancelled {
                try await files.save(ChatDraftRecord(), revision: revision)
                revision += 1
            }
        }
        var copies: [ChatUpload] = []
        for _ in 0..<500 { copies.append(try files.copy(from.uploads[0])) }
        saves.cancel()
        _ = await saves.result
        XCTAssertEqual(copies.filter { !FileManager.default.fileExists(atPath: $0.url.path) }.count, 0)
    }

    @MainActor func testAnImportKeepsItsPlaceWhenTheFileBeforeItCannotBeCopied() async throws {
        let root = temporaryPath()
        for quote in ["", "Since when?"] {
            let from = ChatComposition(
                machineID: "machine", chatID: "from\(quote.count)", root: root, defaults: defaults)
            let to = ChatComposition(machineID: "machine", chatID: "to\(quote.count)", root: root, defaults: defaults)
            if !quote.isEmpty { from.take(DraftContent(text: "", quote: quote), rev: 1) }
            let first = try XCTUnwrap(from.reserve("first.txt"))
            await from.finishImport(first, data: Data("A".utf8), name: "first.txt", mime: "text/plain")
            from.text += "one two"
            let text = from.text as NSString
            from.selection = NSRange(location: text.range(of: "two").location, length: 0)
            let second = try XCTUnwrap(from.reserve("second.txt"))
            try FileManager.default.removeItem(at: from.uploads[0].url)
            await from.move(to: to).value
            await from.finishImport(second, data: Data("B".utf8), name: "second.txt", mime: "text/plain")
            XCTAssertEqual(to.text.trimmingCharacters(in: .whitespaces), "one \(ChatAttachmentText.object) two")
            XCTAssertEqual(to.quote, quote)
            await to.flush()
        }
    }

    @MainActor func testAnImportThatEndsDuringAMoveKeepsItsPlace() async throws {
        let root = temporaryPath()
        let from = ChatComposition(machineID: "machine", chatID: "from", root: root, defaults: defaults)
        let to = ChatComposition(machineID: "machine", chatID: "to", root: root, defaults: defaults)
        to.text = "Below"
        let first = try XCTUnwrap(from.reserve("first.txt"))
        await from.finishImport(first, data: Data("A".utf8), name: "first.txt", mime: "text/plain")
        from.text += "and "
        from.selection = NSRange(location: (from.text as NSString).length, length: 0)
        let second = try XCTUnwrap(from.reserve("second.txt"))
        let move = from.move(to: to)
        await from.finishImport(second, data: Data("B".utf8), name: "second.txt", mime: "text/plain")
        await move.value
        let pill = ChatAttachmentText.object
        XCTAssertEqual(to.text, "\(pill) and \(pill)\n\nBelow")
        XCTAssertEqual(
            to.pills.compactMap { pill in to.uploads.first { $0.id == pill.upload }?.name },
            ["first.txt", "second.txt"])
        await to.flush()
    }

    @MainActor func testAnImportThatEndsAfterAMoveLandsWhereItsMessageWent() async throws {
        let root = temporaryPath()
        let from = ChatComposition(machineID: "machine", chatID: "from", root: root, defaults: defaults)
        let to = ChatComposition(machineID: "machine", chatID: "to", root: root, defaults: defaults)
        to.text = "Below"
        from.text = "Look at "
        from.selection = NSRange(location: 8, length: 0)
        let (kept, broken, removed) = (
            from.reserve("kept.txt"), from.reserve("broken.txt"), from.reserve("removed.txt")
        )
        await from.move(to: to).value
        XCTAssertTrue(from.isEmpty)
        to.imports.removeAll { $0.id == removed }
        for (id, name) in [(kept, "kept.txt"), (removed, "removed.txt")] {
            await from.finishImport(try XCTUnwrap(id), data: Data("A".utf8), name: name, mime: "text/plain")
        }
        from.failImport(try XCTUnwrap(broken), error: DraftFailure("Broken"))
        XCTAssertEqual(to.text, "Look at \(ChatAttachmentText.object)\n\nBelow")
        XCTAssertEqual(to.uploads.map(\.name), ["kept.txt"])
        XCTAssertEqual(to.imports.map(\.error), ["Broken"])
        XCTAssertTrue(from.isEmpty)
        await to.flush()
    }

    func testFindsModelAndAccountTokensByTheirPattern() {
        let text = "Use @model:claude/claude-opus-5-5[1m], on @account:codex/codex_work. `@model:codex/gpt-5`"
        XCTAssertEqual(
            ChatDraftSyntax.namedTokens(in: text),
            [
                ChatDraftToken(
                    range: NSRange(location: 4, length: 33), value: "claude/claude-opus-5-5[1m]", kind: "model"),
                ChatDraftToken(range: NSRange(location: 42, length: 25), value: "codex/codex_work", kind: "account"),
            ])
        XCTAssertTrue(ChatDraftSyntax.namedTokens(in: "mail@model:claude/x").isEmpty)
    }

    @MainActor func testModelTokensStayOutOfTheMentionLimit() async {
        let root = temporaryPath()
        let draft = ChatComposition(machineID: "machine", chatID: "chat", root: root, defaults: defaults)
        draft.text = (0..<70).map { "@model:claude/model-\($0)" }.joined(separator: " ")
        XCTAssertNil(draft.validation)
        await draft.flush()
    }
}
