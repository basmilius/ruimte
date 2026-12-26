import Observation
import RuimtePulsar
import RuimteTransport
import XCTest

@testable import Ruimte

final class AttentionStoreTests: XCTestCase {
    @MainActor func testUnreadEntriesFromWhenTheMachineMarksBecomeMarks() async {
        let machine = AttentionMachine(
            snapshot: .object([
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
        machine.push?(entry("failed-task", issued: 150, read: 150))
        XCTAssertTrue(store.unseen.isEmpty)
    }

    @MainActor func testAMachineThatKeepsFinishedTurnsSaysWhenEachEnded() async {
        let machine = AttentionMachine(
            snapshot: .object([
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

        machine.push?(entry("read-turn", issued: 500, read: 300, finished: 500))
        XCTAssertEqual(store.finishedAt["read-turn"], 500)
        XCTAssertEqual(store.unseen, ["read-turn"])

        store.update("read-turn", status: .running)
        store.update("read-turn", status: .needsYou)
        XCTAssertGreaterThan(store.finishedAt["read-turn"] ?? 0, 500, "A wait is timed from when it began")
    }

    @MainActor func testAMachineThatNeverSaysWhenMarksStartLeavesEntriesUnmarked() async {
        let machine = AttentionMachine(snapshot: .object(["entries": .array([entry("old", issued: 150, read: 0)])]))
        let store = AttentionStore(client: machine)
        let refresh = NativeTaskDrain { store.start() }
        defer { store.stop() }
        await refresh.finish()
        XCTAssertTrue(store.unseen.isEmpty)
    }

    @MainActor func testAChatNobodyHasOpenSaysWhatItDoesThroughChatStatus() async {
        let machine = AttentionMachine(snapshot: .object([:]))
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
        XCTAssertEqual(machine.chatLists, 1)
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
        let store = AttentionStore(client: AttentionMachine(snapshot: .object([:])))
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

    private func entry(_ id: String, issued: Double, read: Double, finished: Double? = nil) -> JSONValue {
        var fields: [String: JSONValue] = [
            "nodeId": .string(id), "issuedAt": .number(issued), "readThrough": .number(read),
        ]
        if let finished { fields["finishedAt"] = .number(finished) }
        return .object(fields)
    }
}

@MainActor private final class AttentionMachine: MachineRequesting {
    let snapshot: JSONValue
    var push: (@MainActor @Sendable (JSONValue) -> Void)?
    private(set) var chatLists = 0
    private var handlers: [WireEvent: @MainActor @Sendable (JSONValue) -> Void] = [:]

    init(snapshot: JSONValue) { self.snapshot = snapshot }

    func request(_ type: WireRequest, payload: JSONValue) async throws -> JSONValue {
        switch type {
        case .pushAttention: return snapshot
        case .sessionList: return .object(["sessions": .array([])])
        case .chatList:
            chatLists += 1
            return .object(["chats": .array([])])
        default: return .object([:])
        }
    }

    func subscribe(_ event: WireEvent, handler: @escaping @MainActor @Sendable (JSONValue) -> Void) -> () -> Void {
        if event == .pushAttention { push = handler }
        handlers[event] = handler
        return {}
    }

    func emit(_ event: WireEvent, _ payload: JSONValue) { handlers[event]?(payload) }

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
        let store = AttentionStore(client: AttentionMachine(snapshot: .object([:])))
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
