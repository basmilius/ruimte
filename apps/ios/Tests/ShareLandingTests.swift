import RuimteShared
import XCTest

@testable import Ruimte

@MainActor final class ShareLandingTests: XCTestCase {
    private let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    private var store: ShareStore { ShareStore(directory: root.appendingPathComponent("Shares")) }
    private var drafts: URL { root.appendingPathComponent("Drafts") }

    override func setUp() async throws {
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    }

    override func tearDown() async throws { try? FileManager.default.removeItem(at: root) }

    private func share(_ text: String, files: [Int] = [], to chatID: String = "chat", at date: Date = .now) throws
        -> SharedContent
    {
        let id = UUID()
        let shared = try files.map { bytes in
            let source = root.appendingPathComponent(UUID().uuidString)
            try Data(repeating: 65, count: bytes).write(to: source)
            return try store.add(source, name: "photo.png", mime: "image/png", to: id)
        }
        let content = SharedContent(
            id: id, machineID: "mac", chatID: chatID, text: text, files: shared, createdAt: date)
        try store.commit(content)
        return content
    }

    private func draft(_ chatID: String = "chat") -> ChatComposition {
        ChatComposition(machineID: "mac", chatID: chatID, root: drafts)
    }

    private func saved(_ chatID: String = "chat") throws -> ChatDraftRecord {
        try XCTUnwrap(ChatDraftFiles(machineID: "mac", chatID: chatID, root: drafts).read())
    }

    func testAShareLandsUnderWhatWasWrittenAndLeavesTheAppGroup() async throws {
        let open = draft()
        open.text = "Half a thought"
        _ = try share("https://ruimte.app", files: [4])
        let landing = ShareLanding(store: store, draftRoot: drafts)
        _ = await landing.landAll()
        XCTAssertTrue(open.text.hasPrefix("Half a thought\n\nhttps://ruimte.app"))
        XCTAssertEqual(open.uploads.map(\.name), ["photo.png"])
        XCTAssertEqual(open.pills.map(\.upload), open.uploads.map(\.id))
        XCTAssertEqual(try Data(contentsOf: XCTUnwrap(open.uploads.first).url), Data("AAAA".utf8))
        XCTAssertEqual(try saved().uploads.count, 1)
        XCTAssertEqual(store.waiting(), [])
    }

    /// The app may end after the draft was saved and before the share was removed.
    func testAShareThatStayedBehindIsNotAddedAgain() async throws {
        let content = try share("Look", files: [4])
        let first = draft()
        try await first.add(content, file: { self.store.url(of: $0, in: content.id) })
        XCTAssertEqual(store.waiting().count, 1)
        first.text = ""
        first.uploads = []
        await first.flush()
        _ = await ShareLanding(store: store, draftRoot: drafts).landAll()
        XCTAssertEqual(try saved().text, "")
        XCTAssertEqual(try saved().uploads, [])
        XCTAssertEqual(store.waiting(), [])
    }

    func testAShareWithoutRoomWaitsUntilTheDraftHasIt() async throws {
        let open = draft()
        for index in 0..<ChatDraftLimits.files {
            let id = try XCTUnwrap(open.reserve("file \(index)"))
            await open.finishImport(id, data: Data("A".utf8), name: "file \(index)", mime: "text/plain")
        }
        let before = open.text
        _ = try share("Look", files: [4])
        let landing = ShareLanding(store: store, draftRoot: drafts)
        await landing.land(in: open, machineID: "mac", chatID: "chat")
        XCTAssertEqual(open.text, before)
        XCTAssertNotNil(open.problem)
        XCTAssertEqual(store.waiting().count, 1)
        open.remove(open.uploads[0])
        await landing.land(in: open, machineID: "mac", chatID: "chat")
        XCTAssertTrue(open.text.contains("Look"))
        XCTAssertEqual(open.uploads.count, ChatDraftLimits.files)
        XCTAssertEqual(store.waiting(), [])
    }

    func testAShareStaysOutOfAMessageThatMayHaveGoneOut() async throws {
        let open = draft()
        open.text = "Sent already?"
        open.deliveryUncertain = true
        _ = try share("Look")
        let landing = ShareLanding(store: store, draftRoot: drafts)
        _ = await landing.landAll()
        XCTAssertEqual(open.text, "Sent already?")
        XCTAssertEqual(store.waiting().count, 1)
        open.deliveryUncertain = false
        await landing.land(in: open, machineID: "mac", chatID: "chat")
        XCTAssertEqual(open.text, "Sent already?\n\nLook")
    }

    func testAFreshShareOpensItsChatOnceAndAnOldOneDoesNot() async throws {
        let landing = ShareLanding(store: store, draftRoot: drafts)
        _ = try share("Old", to: "old", at: .now.addingTimeInterval(-ShareLanding.opensWithin - 60))
        let old = await landing.landAll()
        XCTAssertNil(old)
        XCTAssertEqual(try saved("old").text, "Old")
        let fresh = try share("Fresh", to: "fresh")
        let opened = await landing.landAll()
        XCTAssertEqual(opened?.id, fresh.id)
        let again = await landing.landAll()
        XCTAssertNil(again)
    }
}
