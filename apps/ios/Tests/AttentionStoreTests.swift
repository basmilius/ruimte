import Observation
import RuimtePulsar
import RuimteTransport
import XCTest

@testable import Ruimte

final class AttentionStoreTests: XCTestCase {
    @MainActor func testUnreadEntriesFromWhenTheMachineMarksBecomeMarks() async {
        let machine = ScriptedMachine.attention(
            .object([
                "marksFrom": .number(100),
                "entries": .array([
                    entry("failed-task", issued: 150, read: 0),
                    entry("read-turn", issued: 160, read: 160),
                    entry("before-marks", issued: 50, read: 0),
                ]),
            ]))
        let store = AttentionStore(client: machine)
        let refresh = NativeTaskDrain { store.start() }
        defer { store.stop() }
        await refresh.finish()
        XCTAssertEqual(store.unseen, ["failed-task"])
        machine.emit(.pushAttention, entry("failed-task", issued: 150, read: 150))
        XCTAssertTrue(store.unseen.isEmpty)
    }

    @MainActor func testAMachineThatKeepsFinishedTurnsSaysWhenEachEnded() async {
        let machine = ScriptedMachine.attention(
            .object([
                "marksFrom": .number(100), "turns": .bool(true),
                "entries": .array([
                    entry("read-turn", issued: 300, read: 300, finished: 200),
                    entry("older-machine", issued: 400, read: 400),
                ]),
            ]))
        let store = AttentionStore(client: machine)
        let refresh = NativeTaskDrain { store.start() }
        defer { store.stop() }
        await refresh.finish()
        XCTAssertEqual(store.finishedAt, ["read-turn": 200, "older-machine": 400])
        XCTAssertTrue(store.unseen.isEmpty)

        store.update("read-turn", status: .running)
        store.update("read-turn", status: .idle)
        XCTAssertEqual(store.finishedAt["read-turn"], 200)
        XCTAssertTrue(store.unseen.isEmpty)

        machine.emit(.pushAttention, entry("read-turn", issued: 500, read: 300, finished: 500))
        XCTAssertEqual(store.finishedAt["read-turn"], 500)
        XCTAssertEqual(store.unseen, ["read-turn"])
        XCTAssertEqual(store.readAt, [:])
        machine.emit(.pushAttention, entry("read-turn", issued: 500, read: 500, finished: 500, looked: 900))
        XCTAssertEqual(store.readAt, ["read-turn": 900])
        machine.emit(.pushAttention, entry("read-turn", issued: 600, read: 500))
        XCTAssertEqual(store.readAt, ["read-turn": 900], "An entry that leaves it out takes nothing back")

        store.update("read-turn", status: .running)
        store.update("read-turn", status: .needsYou)
        XCTAssertGreaterThan(store.finishedAt["read-turn"] ?? 0, 500, "A wait is timed from when it began")
    }

    @MainActor func testAChatsLastTurnStaysFailedUntilTheNextOneOpens() async {
        let machine = ScriptedMachine.attention()
        let store = AttentionStore(client: machine)
        let refresh = NativeTaskDrain { store.start() }
        defer { store.stop() }
        await refresh.finish()
        let tell = { (fields: [String: JSONValue]) in
            let info = ChatWire.info(fields.merging(["chatId": .string("chat-1")]) { $1 })
            machine.emit(.chatStatus, .object(["chatId": .string("chat-1"), "info": info]))
        }
        tell([
            "status": .string("idle"), "failure": .object(["at": .number(70), "kind": .string("error")]),
        ])
        XCTAssertEqual(store.stops, ["chat-1": .failed(at: 70)])
        tell(["status": .string("running")])
        XCTAssertTrue(store.stops.isEmpty)
    }

    @MainActor func testOnlyASilentWarningSaysSinceWhenANodeIsSilent() async {
        let alert = { (id: String, kind: String, node: JSONValue) -> JSONValue in
            .object([
                "id": .string(id), "kind": .string(kind), "nodeId": node, "pid": .null, "startTime": .null,
                "name": .null, "since": .number(40), "value": .null,
            ])
        }
        let machine = ScriptedMachine.attention()
        let store = ProcessAlertStore(client: machine)
        let refresh = NativeTaskDrain { store.start() }
        await refresh.finish()
        machine.emit(
            .processesAlerts,
            .object([
                "alerts": .array([
                    alert("a", "silent", .string("chat-1")), alert("b", "memory", .string("chat-2")),
                    alert("c", "orphan", .null),
                ])
            ]))
        XCTAssertEqual(store.nodes, ["chat-1", "chat-2"])
        XCTAssertEqual(store.silentSince, ["chat-1": 40])
        store.stop()
        XCTAssertTrue(store.nodes.isEmpty)
    }

    @MainActor func testAMachineThatNeverSaysWhenMarksStartLeavesEntriesUnmarked() async {
        let machine = ScriptedMachine.attention(.object(["entries": .array([entry("old", issued: 150, read: 0)])]))
        let store = AttentionStore(client: machine)
        let refresh = NativeTaskDrain { store.start() }
        defer { store.stop() }
        await refresh.finish()
        XCTAssertTrue(store.unseen.isEmpty)
    }

    /// Each wait for an answer is a round trip, which a phone on a slow line pays in full.
    @MainActor func testTheThreeReadsLeaveTogetherAndInOrder() async {
        let machine = ScriptedMachine.attention()
        machine.hold(.pushAttention)
        let store = AttentionStore(client: machine)
        let refresh = NativeTaskDrain { store.start() }
        defer { store.stop() }
        await machine.waitForRequest(.chatList)
        XCTAssertEqual(machine.requests, [.pushAttention, .sessionList, .chatList])
        machine.release(.pushAttention)
        await refresh.finish()
    }

    /// What is not among them loses its notification.
    @MainActor func testAPushThatComesInDuringTheListsIsAmongTheUnread() async {
        let machine = ScriptedMachine.attention(.object(["entries": .array([entry("early", issued: 150, read: 0)])]))
        machine.hold(.chatList)
        let store = AttentionStore(client: machine)
        var unread: [Set<String>] = []
        store.onUnread = { unread.append($0) }
        let refresh = NativeTaskDrain { store.start() }
        defer { store.stop() }
        await machine.waitForRequest(.chatList)
        machine.emit(.pushAttention, entry("late", issued: 200, read: 0))
        machine.release(.chatList)
        await refresh.finish()
        XCTAssertEqual(unread, [["early", "late"]])
    }

    /// What it read may be old by the time another link is up, and would take away the notifications of now.
    @MainActor func testAReadThatWasCalledOffSaysNothingAboutWhatIsUnread() async {
        let machine = ScriptedMachine.attention(.object(["entries": .array([entry("early", issued: 150, read: 0)])]))
        machine.hold(.chatList)
        let store = AttentionStore(client: machine)
        var unread: [Set<String>] = []
        store.onUnread = { unread.append($0) }
        let refresh = NativeTaskDrain { store.start() }
        await machine.waitForRequest(.chatList)
        store.stop()
        machine.answers[.chatList] = { _ in throw MachineClientError.disconnected }
        machine.release(.chatList)
        await refresh.finish()
        XCTAssertTrue(unread.isEmpty)
    }

    /// The refresh is over once every list it asked for is, or the one still on its way writes into a store that stopped.
    @MainActor func testARefreshWaitsForTheChatsWhenTheSessionsCannotBeRead() async {
        let machine = ScriptedMachine.attention(.object(["entries": .array([])]))
        machine.refusals[.sessionList] = "internal"
        machine.hold(.chatList)
        let store = AttentionStore(client: machine)
        var readUnread = false
        store.onUnread = { _ in readUnread = true }
        let refresh = NativeTaskDrain { store.start() }
        defer { store.stop() }
        await machine.waitForRequest(.chatList)
        for _ in 0..<50 { await Task.yield() }
        XCTAssertFalse(readUnread)
        machine.release(.chatList)
        await refresh.finish()
        XCTAssertTrue(readUnread)
    }

    @MainActor func testAChatNobodyHasOpenSaysWhatItDoesThroughChatStatus() async {
        let machine = ScriptedMachine.attention()
        let store = AttentionStore(client: machine)
        let refresh = NativeTaskDrain { store.start() }
        defer { store.stop() }
        await refresh.finish()
        machine.emit(
            .chatStatus,
            .object([
                "chatId": .string("chat-1"),
                "info": ChatWire.info(["chatId": .string("chat-1"), "status": .string("running")]),
            ]))
        XCTAssertEqual(store.statuses["chat-1"], .running)
        machine.emit(
            .chatStatus,
            .object([
                "chatId": .string("chat-1"),
                "info": ChatWire.info(["chatId": .string("chat-1"), "status": .string("idle")]),
            ]))
        XCTAssertEqual(store.statuses["chat-1"], .idle)
        XCTAssertTrue(store.unseen.contains("chat-1"))
        XCTAssertEqual(machine.requests.filter { $0 == .chatList }.count, 1)
    }

    @MainActor func testASessionThatStartsBetweenTheTwoListsKeepsItsStatus() async {
        let machine = ScriptedMachine([
            .sessionList: { _ in .object(["sessions": .array([])]) },
            .chatList: { _ in .object(["chats": .array([])]) },
        ])
        machine.hold(.chatList)
        let store = AttentionStore(client: machine)
        store.update("gone", status: .running)
        let refresh = NativeTaskDrain { store.start() }
        defer { store.stop() }
        await machine.waitForRequest(.chatList)
        machine.emit(
            .sessionStatus,
            .object([
                "sessionId": .string("terminal"),
                "agent": .object([
                    "kind": .string("claude"), "agentSessionId": .string("agent"), "transcriptPath": .null,
                    "status": .string("running"), "live": .bool(true), "updatedAt": .number(0),
                ]),
            ]))
        machine.release(.chatList)
        await refresh.finish()
        XCTAssertEqual(store.statuses, ["terminal": .running])
        XCTAssertEqual(store.knownShells, ["terminal"])
    }

    @MainActor func testAnEqualStatusTellsNoReader() {
        let store = AttentionStore(client: ScriptedMachine.attention())
        store.update("chat-1", status: .running)
        let told = InvalidationFlag()
        withObservationTracking {
            _ = store.statuses
        } onChange: {
            told.raised = true
        }
        store.update("chat-1", status: .running)
        XCTAssertFalse(told.raised)
        store.update("chat-1", status: .idle)
        XCTAssertTrue(told.raised)
    }

    private func entry(
        _ id: String, issued: Double, read: Double, finished: Double? = nil, looked: Double? = nil
    ) -> JSONValue {
        var fields: [String: JSONValue] = [
            "nodeId": .string(id), "issuedAt": .number(issued), "readThrough": .number(read),
        ]
        if let finished { fields["finishedAt"] = .number(finished) }
        if let looked { fields["readAt"] = .number(looked) }
        return .object(fields)
    }
}

extension ScriptedMachine {
    /// A machine with nothing running that keeps these marks.
    fileprivate static func attention(_ snapshot: JSONValue = .object([:])) -> ScriptedMachine {
        ScriptedMachine([
            .pushAttention: { _ in snapshot },
            .sessionList: { _ in .object(["sessions": .array([])]) },
            .chatList: { _ in .object(["chats": .array([])]) },
        ])
    }
}

final class SessionReadingTests: XCTestCase {
    func testALiveAgentSaysWhatTheSessionIsDoing() {
        XCTAssertEqual(reading(agent: agent("running", live: true)).status, .running)
        XCTAssertEqual(reading(agent: agent("needs-you", live: true)).status, .needsYou)
    }

    func testARecordLeftBehindByARestartedDaemonIsNotRunning() {
        XCTAssertNil(reading(agent: agent("running", live: false)).status)
        XCTAssertEqual(reading(agent: agent("exited", live: false)).status, .exited)
        XCTAssertEqual(reading(agent: agent("running", live: false), shellExited: true).status, .error)
    }

    func testAShellWithoutAnAgentReadsFromItself() {
        XCTAssertNil(reading().status)
        XCTAssertEqual(reading(attached: true).status, .running)
        XCTAssertEqual(reading(shellExited: true).status, .error)
    }

    @MainActor func testTheStoreStopsCallingADeadAgentRunning() {
        let store = AttentionStore(client: ScriptedMachine.attention())
        store.read("terminal") { $0.agent = agent("running", live: true) }
        XCTAssertEqual(store.statuses["terminal"], .running)
        store.read("terminal") { $0.agent = agent("running", live: false) }
        XCTAssertEqual(store.statuses["terminal"], .idle)
    }

    private func reading(agent: SessionAgent? = nil, shellExited: Bool = false, attached: Bool = false)
        -> SessionReading
    {
        SessionReading(agent: agent, shellExited: shellExited, attached: attached)
    }

    private func agent(_ status: String, live: Bool) -> SessionAgent {
        SessionAgent(
            kind: "claude", agentSessionId: "agent", transcriptPath: nil, status: status, live: live, updatedAt: 0)
    }
}
