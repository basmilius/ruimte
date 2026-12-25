import UIKit
import XCTest

#if canImport(Ruimte)
    @testable import Ruimte
#else
    @testable import ComposerChecks
#endif

final class ChatDraftTests: XCTestCase {
    private let suite = "ChatDraftTests.\(UUID().uuidString)"
    private lazy var defaults = UserDefaults(suiteName: suite)!

    override func tearDown() {
        defaults.removePersistentDomain(forName: suite)
        super.tearDown()
    }

    @MainActor func testRestoresCompleteDraftAndScopesItToMachine() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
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
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let suite = UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer {
            try? FileManager.default.removeItem(at: root)
            defaults.removePersistentDomain(forName: suite)
        }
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
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let draft = ChatComposition(machineID: "machine", chatID: "chat", root: root, defaults: defaults)
        let id = try XCTUnwrap(draft.reserve("photo.png"))
        draft.imports.removeAll()
        await draft.finishImport(id, data: Data([1, 2, 3]), name: "photo.png", mime: "image/png")
        XCTAssertTrue(draft.uploads.isEmpty)
        XCTAssertFalse(draft.importing)
    }

    @MainActor func testAPhotoIsAttachedInAFormatTheAgentCanSee() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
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
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let draft = ChatComposition(machineID: "machine", chatID: "chat", root: root, defaults: defaults)
        let png = try noise(width: 1900, height: 1000)
        XCTAssertGreaterThan(png.count * 2, ChatDraftLimits.bytes)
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
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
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
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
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
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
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
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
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
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let files = ChatDraftFiles(machineID: "machine", chatID: "chat", root: root)
        try await files.save(ChatDraftRecord(text: "New"), revision: 2)
        try await files.save(ChatDraftRecord(text: "Old"), revision: 1)
        XCTAssertEqual(try files.read()?.text, "New")
    }

    @MainActor func testUnreadableDraftIsPreservedBeforeSavingNewWork() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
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
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let draft = ChatComposition(machineID: "machine", chatID: "chat", root: root, defaults: defaults)
        draft.text = String(repeating: "🌍", count: 60_000)
        XCTAssertNil(draft.validation)
        draft.text += "a"
        XCTAssertNotNil(draft.validation)
        await draft.flush()
    }

    func testFindsModelAndAccountTokensByTheirPattern() {
        let text = "Use @model:claude/claude-opus-5-5[1m], on @account:codex/codex_work. `@model:codex/gpt-5`"
        XCTAssertEqual(
            ChatDraftSyntax.namedTokens(in: text),
            [
                ChatDraftToken(range: NSRange(location: 4, length: 33), value: "claude/claude-opus-5-5[1m]", kind: "model"),
                ChatDraftToken(range: NSRange(location: 42, length: 25), value: "codex/codex_work", kind: "account"),
            ])
        XCTAssertTrue(ChatDraftSyntax.namedTokens(in: "mail@model:claude/x").isEmpty)
    }

    @MainActor func testModelTokensStayOutOfTheMentionLimit() async {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let draft = ChatComposition(machineID: "machine", chatID: "chat", root: root, defaults: defaults)
        draft.text = (0..<70).map { "@model:claude/model-\($0)" }.joined(separator: " ")
        XCTAssertNil(draft.validation)
        await draft.flush()
    }
}
