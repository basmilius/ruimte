import Foundation
import Testing

@testable import RuimtePulsar

struct PushCryptoTests {
    @Test func activityContentDecodesItsAgentRows() throws {
        let state = try JSONDecoder().decode(
            PushActivityContent.self, from: #require(wireFixture()["pushActivity"]).encoded())
        #expect(state.agents?.count == 2)
        #expect(state.agents?.first?.title == "Review café 🚀")
        #expect(state.agents?.first?.startedAt == 900)
        #expect(state.agents?.last?.startedAt == nil)
    }

    @Test func readWatermarksPreserveNewerNotificationsAndIgnoreLateClaims() throws {
        let folder = try temporaryFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let ledger = PushReplayLedger(directory: folder)
        try ledger.claim(id: "new", expiresAt: 1000, now: 300, unseenNode: "node", issuedAt: 200)
        #expect(try ledger.markRead(node: "node", through: 100) == 1)
        #expect(try ledger.markRead(node: "node", through: 200) == 0)
        #expect(try ledger.claim(id: "late", expiresAt: 1000, now: 400, unseenNode: "node", issuedAt: 100) == 0)
        #expect(
            try ledger.claim(id: "other", expiresAt: 1000, now: 400, unseenNode: "other-machine", issuedAt: 100) == 1)
        #expect(try ledger.claim(id: "next", expiresAt: 1000, now: 500, unseenNode: "node", issuedAt: 400) == 2)
    }

    @Test func aReadOfMoreThanAMonthAgoIsDroppedAndASignOutForgetsTheRest() throws {
        let folder = try temporaryFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let ledger = PushReplayLedger(directory: folder)
        let month: Double = 30 * 24 * 60 * 60 * 1000
        try ledger.markRead(node: "old", through: 100)
        try ledger.markRead(node: "recent", through: 200)
        try ledger.claim(id: "one", expiresAt: month + 1000, now: month + 100, unseenNode: "unseen")
        #expect(try ledger.readThrough(node: "old") == 0)
        #expect(try ledger.readThrough(node: "recent") == 200)
        try ledger.forget()
        #expect(try ledger.readThrough(node: "recent") == 0)
        #expect(try ledger.attentionKeys().isEmpty)
        #expect(throws: PushCryptoError.replay) {
            try ledger.claim(id: "one", expiresAt: month + 1000, now: month + 200)
        }
    }

    @Test func decryptsReadReceiptAndRejectsAlertTypeSubstitution() throws {
        let fixture = try wireFixture()
        let sample = try #require(fixture["pushReadEncryption"])
        let key = try PushDecryptionKey(rawRepresentation: Base64URL.decode(sample["privateKey"]!.stringValue!)!)
        let push = try #require(sample["push"])
        let handle = try #require(push["handle"]?.stringValue)
        let keys = ["machine-1": sample["machinePublicKey"]!.stringValue!]
        let content = try key.decryptBackground(push, handle: handle, machinePublicKeys: keys, now: 2000)
        #expect(content.read?.nodeId == "node-1")
        #expect(content.read?.through == 999)
        #expect(content.widgets == nil)
        #expect {
            try key.decrypt(push, handle: handle, machinePublicKeys: keys, now: 2000)
        } throws: { error in
            if case PushCryptoError.invalid = error { true } else { false }
        }
        #expect(throws: (any Error).self) {
            try key.decryptBackground(push, handle: handle, machinePublicKeys: keys, now: 121001)
        }
        #expect(throws: (any Error).self) {
            try key.decryptBackground(push, handle: "other", machinePublicKeys: keys, now: 2000)
        }
        #expect(throws: (any Error).self) {
            try key.decryptBackground(push, handle: handle, machinePublicKeys: [:], now: 2000)
        }
    }

    @Test func aStateForTheWidgetsCountsHoweverLateIOSDeliversIt() throws {
        let sample = try #require(wireFixture()["pushWidgetEncryption"])
        let key = try PushDecryptionKey(rawRepresentation: Base64URL.decode(sample["privateKey"]!.stringValue!)!)
        let push = try #require(sample["push"])
        let handle = try #require(push["handle"]?.stringValue)
        let keys = ["machine-1": sample["machinePublicKey"]!.stringValue!]
        for now: Double in [2000, 900_000] {
            let content = try key.decryptBackground(push, handle: handle, machinePublicKeys: keys, now: now)
            #expect(content.read == nil)
            #expect(content.widgets?.at == 1000)
            #expect(content.widgets?.projects.first?.waiting.first?.ask?.kind == "command")
            #expect(content.widgets?.projects.first?.working.first?.since == 900)
        }
    }

    @Test func replayClaimsAreAtomicAndExpire() async throws {
        let folder = try temporaryFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let ledger = PushReplayLedger(directory: folder)
        let accepted = await withTaskGroup(of: Bool.self) { group in
            for _ in 0..<8 {
                group.addTask {
                    do {
                        try ledger.claim(id: "one", expiresAt: 100, now: 1)
                        return true
                    } catch { return false }
                }
            }
            var count = 0
            for await claimed in group { if claimed { count += 1 } }
            return count
        }
        #expect(accepted == 1)
        #expect(throws: (any Error).self) { try ledger.claim(id: "one", expiresAt: 100, now: 2) }
        try ledger.claim(id: "two", expiresAt: 200, now: 101)
        let retained = try JSONDecoder().decode(
            [String: Double].self, from: Data(contentsOf: folder.appendingPathComponent("push-receipts.json")))
        #expect(retained == ["two": 200])
    }

    @Test func badgesCountNodesAcrossMachinesAndClearOnOpen() throws {
        let folder = try temporaryFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let ledger = PushReplayLedger(directory: folder)
        let first = try PushReplayLedger.nodeKey(machineID: "one", nodeID: "same-node")
        let second = try PushReplayLedger.nodeKey(machineID: "two", nodeID: "same-node")
        #expect(try ledger.claim(id: "1", expiresAt: 100, now: 1, unseenNode: first) == 1)
        #expect(try ledger.claim(id: "2", expiresAt: 100, now: 2, unseenNode: first) == 1)
        #expect(try ledger.claim(id: "3", expiresAt: 100, now: 3, unseenNode: second) == 2)
        #expect(try ledger.attentionKeys() == [first, second])
        #expect(try ledger.clearAttention(node: first) == 1)
        #expect(try ledger.clearAttention() == 0)
    }

    @Test func aConnectedMachineKeepsOnlyTheMarksItStillHoldsUnread() throws {
        let folder = try temporaryFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let ledger = PushReplayLedger(directory: folder)
        let unread = try PushReplayLedger.nodeKey(machineID: "one", nodeID: "unread")
        let stale = try PushReplayLedger.nodeKey(machineID: "one", nodeID: "stale")
        let elsewhere = try PushReplayLedger.nodeKey(machineID: "two", nodeID: "stale")
        _ = try ledger.claim(id: "1", expiresAt: 100, now: 1, unseenNode: unread)
        _ = try ledger.claim(id: "2", expiresAt: 100, now: 2, unseenNode: stale)
        _ = try ledger.claim(id: "3", expiresAt: 100, now: 3, unseenNode: elsewhere)
        #expect(try ledger.retainAttention(machineID: "one", nodeIDs: ["unread"]) == 2)
        #expect(try ledger.attentionKeys() == [unread, elsewhere])
    }

    @Test func corruptedReceiptsFailClosed() throws {
        let folder = try temporaryFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        try Data("broken".utf8).write(to: folder.appendingPathComponent("push-receipts.json"))
        #expect(throws: (any Error).self) {
            try PushReplayLedger(directory: folder).claim(id: "one", expiresAt: 100, now: 1)
        }
    }

    @Test func decryptsTypeScriptFixtureAndRejectsChanges() throws {
        let fixture = try wireFixture()
        let sample = try #require(fixture["pushEncryption"])
        let push = try #require(sample["push"])
        let key = try PushDecryptionKey(
            rawRepresentation: #require(sample["privateKey"]?.stringValue.flatMap(Base64URL.decode)))
        let machineKey = try #require(sample["machinePublicKey"]?.stringValue)
        let handle = try #require(push["handle"]?.stringValue)
        let keys = ["machine-1": machineKey]
        let content = try key.decrypt(push, handle: handle, machinePublicKeys: keys, now: 2000)
        #expect(try JSONValue.decode(JSONEncoder().encode(content)) == sample["content"])
        for field in ["machineId", "id", "handle", "collapseId", "ciphertext", "ephemeralKey", "signature"] {
            var altered = try #require(push.objectValue)
            altered[field] = .string(String(repeating: "X", count: altered[field]?.stringValue?.count ?? 1))
            #expect(throws: (any Error).self) {
                try key.decrypt(.object(altered), handle: handle, machinePublicKeys: keys, now: 2000)
            }
        }
        #expect(throws: (any Error).self) {
            try key.decrypt(push, handle: handle, machinePublicKeys: keys, now: 121001)
        }
        #expect(
            try key.decrypt(push, handle: handle, machinePublicKeys: keys, now: 121001, allowExpiredRouting: true)
                .nodeId == "node-1")
        #expect(throws: (any Error).self) {
            try PushDecryptionKey().decrypt(push, handle: handle, machinePublicKeys: keys, now: 2000)
        }
        #expect(throws: (any Error).self) { try key.decrypt(push, handle: "other", machinePublicKeys: keys, now: 2000) }
        #expect(throws: (any Error).self) { try key.decrypt(push, handle: handle, machinePublicKeys: [:], now: 2000) }
    }
}
