import Foundation
import XCTest

@testable import RuimteShared

final class ShareStoreTests: XCTestCase {
    private let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    private var store: ShareStore { ShareStore(directory: root.appendingPathComponent("Shares")) }

    override func setUpWithError() throws {
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    }

    override func tearDown() { try? FileManager.default.removeItem(at: root) }

    private func source(_ name: String = "note.txt", bytes: Int = 4) throws -> URL {
        let url = root.appendingPathComponent(name)
        try Data(repeating: 65, count: bytes).write(to: url)
        return url
    }

    private func share(_ machineID: String = "mac", at date: Date = .now) throws -> SharedContent {
        let id = UUID()
        let file = try store.add(source(), name: "note.txt", mime: "text/plain", to: id)
        let content = SharedContent(
            id: id, machineID: machineID, chatID: "chat", text: "Look", files: [file], createdAt: date)
        try store.commit(content)
        return content
    }

    func testAShareWaitsWithItsFilesOnlyOnceItIsWhole() throws {
        let id = UUID()
        _ = try store.add(source(), name: "note.txt", mime: "text/plain", to: id)
        XCTAssertEqual(store.waiting(), [])
        let content = try share()
        XCTAssertEqual(store.waiting(), [content])
        XCTAssertEqual(try Data(contentsOf: store.url(of: content.files[0], in: content.id)), Data("AAAA".utf8))
        try store.remove(content.id)
        XCTAssertEqual(store.waiting(), [])
        XCTAssertNoThrow(try store.remove(content.id))
    }

    func testWaitingComesOldestFirst() throws {
        let later = try share(at: Date(timeIntervalSince1970: 200))
        let earlier = try share(at: Date(timeIntervalSince1970: 100))
        XCTAssertEqual(store.waiting().map(\.id), [earlier.id, later.id])
    }

    func testRefusesWhatAMessageCannotHold() throws {
        let large = try source("large.mov", bytes: MessageLimits.bytes + 1)
        for (url, expected) in [
            (large, ShareStoreError.tooLarge), (try source("empty", bytes: 0), .empty), (root, .notAFile),
        ] {
            XCTAssertThrowsError(try store.add(url, name: "file", mime: "text/plain", to: UUID())) {
                XCTAssertEqual($0 as? ShareStoreError, expected)
            }
        }
    }

    func testSweepTakesOldSharesAndAbandonedOnes() throws {
        let content = try share()
        _ = try store.add(source(), name: "note.txt", mime: "text/plain", to: UUID())
        store.sweep(now: .now.addingTimeInterval(ShareStore.writtenWithin + 60))
        XCTAssertEqual(store.waiting(), [content])
        XCTAssertEqual(
            try FileManager.default.contentsOfDirectory(atPath: root.appendingPathComponent("Shares").path).count, 1)
        store.sweep(now: .now.addingTimeInterval(ShareStore.keptFor + 60))
        XCTAssertEqual(store.waiting(), [])
    }

    func testAMachineThatLeftAndASignOutTakeTheirShares() throws {
        let kept = try share("mac")
        _ = try share("gone")
        store.keep(machineIDs: ["mac"])
        XCTAssertEqual(store.waiting(), [kept])
        _ = try store.add(source(), name: "note.txt", mime: "text/plain", to: UUID())
        store.keep(machineIDs: [])
        XCTAssertFalse(FileManager.default.fileExists(atPath: root.appendingPathComponent("Shares").path))
    }
}
