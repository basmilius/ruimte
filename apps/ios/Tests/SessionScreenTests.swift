import Observation
import RuimtePulsar
import RuimteTransport
import Synchronization
import XCTest

@testable import Ruimte

final class SessionScreenTests: XCTestCase {
    @MainActor func testChatDeltasAppendToTextAndToolProgressWithoutLosingOrder() {
        let model = ChatModel(client: SessionClientFake(), chatID: UUID().uuidString)
        model.attached(
            .object([
                "info": ChatWire.info(),
                "items": .array([
                    ChatWire.item(["id": .string("reply"), "kind": .string("assistant"), "text": .string("Hello")]),
                    ChatWire.item([
                        "id": .string("tool"), "kind": .string("tool"), "state": .string("running"),
                        "progress": .object([
                            "startedAt": .null, "description": .null, "output": .string("first"),
                        ]),
                    ]),
                ]),
            ]), since: nil)
        model.receive(.object(["type": .string("delta"), "itemId": .string("reply"), "text": .string(" 🌍")]))
        model.receive(.object(["type": .string("delta"), "itemId": .string("tool"), "text": .string(" second")]))
        XCTAssertEqual(model.items[0].assistantItem?.text, "Hello 🌍")
        XCTAssertEqual(model.items[1].toolItem?.progress?.output, "first second")
        model.receive(
            .object([
                "type": .string("item"),
                "item": ChatWire.item(["id": .string("reply"), "kind": .string("assistant"), "text": .string("Final")]),
            ]))
        XCTAssertEqual(model.items.count, 2)
        XCTAssertEqual(model.items[0].assistantItem?.text, "Final")
    }

    @MainActor func testResetRemovesOldDeltaTargetsAndPendingApproval() {
        let model = ChatModel(client: SessionClientFake(), chatID: UUID().uuidString)
        model.attached(
            .object([
                "info": ChatWire.info(),
                "items": .array([
                    ChatWire.item(["id": .string("old"), "kind": .string("approval"), "decision": .string("pending")])
                ]),
            ]), since: nil)
        XCTAssertEqual(model.pending.count, 1)
        model.receive(
            .object(["type": .string("reset"), "items": .array([]), "info": ChatWire.info()]))
        model.receive(.object(["type": .string("delta"), "itemId": .string("old"), "text": .string("stale")]))
        XCTAssertTrue(model.items.isEmpty)
        XCTAssertTrue(model.pending.isEmpty)
    }

    @MainActor func testSendFailureKeepsDraftAndAttachments() async {
        let client = SessionClientFake()
        client.failure = true
        let id = UUID().uuidString
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let model = ChatModel(client: client, chatID: id, draftRoot: root)
        model.connected = true
        model.draft = "Keep this draft"
        await model.addAttachment(data: Data("file".utf8), name: "note.txt", mime: "text/plain")
        await model.send()
        // The attachment stands in the draft as a pill at the caret.
        let kept = "\(ChatAttachmentText.object) Keep this draft"
        XCTAssertEqual(model.draft, kept)
        XCTAssertEqual(model.attachments.count, 1)
        XCTAssertNotNil(model.sendProblem)
        XCTAssertTrue(model.sendUncertain)
        await model.composition.flush()
        let restored = ChatModel(client: client, chatID: id, draftRoot: root)
        XCTAssertEqual(restored.draft, kept)
        XCTAssertEqual(restored.attachments.count, 1)
    }

    @MainActor func testInputIsSerializedAndNeverResizesRemoteTerminal() async {
        let client = SessionClientFake()
        client.holdWrites = true
        let model = TerminalModel(client: client, sessionID: "terminal")
        model.connected = true
        model.write("a")
        await client.waitForRequest(.sessionWrite, count: 1)
        model.write("b")
        model.write("c")
        XCTAssertEqual(client.requests.filter { $0.0 == .sessionWrite }.count, 1)
        client.finishWrite()
        await client.waitForRequest(.sessionWrite, count: 2)
        XCTAssertEqual(
            client.requests.filter { $0.0 == .sessionWrite }.map { $0.1["data"]?.stringValue }, ["a", "bc"])
        XCTAssertFalse(client.requests.contains { $0.0 == .sessionResize })
        client.finishWrite()
    }

    @MainActor func testTerminalFollowAttachAndResyncReplaceBufferedOutput() async {
        let client = SessionClientFake()
        client.responses[.sessionAttach] = .object([
            "screen": .string("snapshot"), "cols": .number(132), "rows": .number(48), "exited": .bool(false),
        ])
        client.responses[.sessionList] = .object(["sessions": .array([])])
        let model = TerminalModel(client: client, sessionID: "terminal")
        var displayed: [(String, Bool)] = []
        model.render = { text, reset in
            displayed.append((text, reset))
        }
        model.start()
        await client.waitForRequest(.sessionList, count: 1)
        let attach = client.requests.first { $0.0 == .sessionAttach }!.1
        XCTAssertEqual(attach["follow"], .bool(true))
        XCTAssertNil(attach["cols"])
        XCTAssertEqual(model.cols, 132)
        client.emit(.sessionOutput, .object(["sessionId": .string("terminal"), "data": .string("live")]))
        client.emit(.sessionResync, .object(["sessionId": .string("terminal"), "screen": .string("replacement")]))
        XCTAssertEqual(displayed.map(\.0), ["snapshot", "live", "replacement"])
        XCTAssertEqual(displayed.map(\.1), [true, false, true])
        var resized: [Int] = []
        model.resizeDisplay = { cols, rows in resized += [cols, rows] }
        client.emit(.sessionSize, .object(["sessionId": .string("other"), "cols": .number(90), "rows": .number(20)]))
        client.emit(
            .sessionSize, .object(["sessionId": .string("terminal"), "cols": .number(100), "rows": .number(30)]))
        XCTAssertEqual(resized, [100, 30])
        XCTAssertEqual(model.cols, 100)
        model.stop()
        XCTAssertTrue(client.handlers.values.allSatisfy(\.isEmpty))
    }

    @MainActor func testARequestThatEndsWithTheLinkShowsNoError() async {
        let machine = ScriptedMachine()
        machine.refusals = [.sessionList: "disconnected", .sessionClear: "disconnected"]
        let model = TerminalModel(client: machine, sessionID: "terminal")
        model.connected = true
        for (type, run) in [(WireRequest.sessionList, model.refreshInfo), (.sessionClear, model.clear)] {
            machine.hold(type)
            let request = Task { await run() }
            await machine.waitForRequest(type)
            model.connected = false
            machine.release(type)
            await request.value
            XCTAssertNil(model.error)
            model.connected = true
            await run()
            XCTAssertNotNil(model.error)
            model.error = nil
        }
    }

    /// The terminal view flushes output from its update. While SwiftUI tracked the buffer, every flush invalidated the
    /// update it ran in, which ran again without end and froze the app as soon as a terminal opened.
    @MainActor func testFlushingOutputNeverInvalidatesTheViewThatFlushedIt() {
        let model = TerminalModel(client: SessionClientFake(), sessionID: "terminal")
        var displayed: [String] = []
        model.render = { text, _ in displayed.append(text) }
        let invalidated = InvalidationFlag()
        withObservationTracking {
            _ = (model.cols, model.rows, model.connected, model.loading, model.exited)
            model.flushOutput()
        } onChange: {
            invalidated.raised = true
        }
        model.flushOutput()
        model.deliver("live", reset: false)
        XCTAssertEqual(displayed, ["live"])
        XCTAssertFalse(invalidated.raised)
    }

    @MainActor func testAttentionMarksOnlyUnseenCompletionsAndClearsOnFocus() {
        let store = AttentionStore(client: SessionClientFake())
        store.update("terminal", status: .idle)
        XCTAssertFalse(store.unseen.contains("terminal"))
        store.update("terminal", status: .running)
        store.update("terminal", status: .needsYou)
        XCTAssertTrue(store.needsYou("terminal"))
        XCTAssertTrue(store.unseen.contains("terminal"))
        store.focus("terminal")
        XCTAssertFalse(store.unseen.contains("terminal"))
        store.update("terminal", status: .running)
        store.update("terminal", status: .idle)
        XCTAssertFalse(store.unseen.contains("terminal"))
        store.blur("terminal")
    }

    func testMarkdownPreservesFencesTablesAndStreamingUnclosedCode() {
        let blocks = MarkdownBlock.parse(
            "# Title\n\n| File | State |\n| --- | --- |\n| App.swift | Done |\n\n```swift\nlet value = 42")
        XCTAssertEqual(blocks.count, 3)
        XCTAssertEqual(blocks[0].kind, .heading(1))
        XCTAssertEqual(blocks[1].rows, [["File", "State"], ["App.swift", "Done"]])
        XCTAssertEqual(blocks[2].kind, .code("swift"))
        XCTAssertEqual(blocks[2].text, "let value = 42")
    }
}

final class InvalidationFlag: Sendable {
    private let state = Mutex(false)
    var raised: Bool {
        get { state.withLock { $0 } }
        set { state.withLock { $0 = newValue } }
    }
}

@MainActor private final class SessionClientFake: MachineRequesting {
    var requests: [(WireRequest, JSONValue)] = []
    var responses: [WireRequest: JSONValue] = [:]
    var handlers: [WireEvent: [UUID: @MainActor @Sendable (JSONValue) -> Void]] = [:]
    var failure = false
    var holdWrites = false
    private var writeContinuation: CheckedContinuation<JSONValue, any Error>?
    private var waiters: [(WireRequest, Int, CheckedContinuation<Void, Never>)] = []

    func request(_ type: WireRequest, payload: JSONValue) async throws -> JSONValue {
        requests.append((type, payload))
        let ready = waiters.filter { target, count, _ in requests.filter { $0.0 == target }.count >= count }
        waiters.removeAll { target, count, _ in requests.filter { $0.0 == target }.count >= count }
        ready.forEach { $0.2.resume() }
        if failure { throw MachineClientError.disconnected }
        if holdWrites && type == .sessionWrite {
            return try await withCheckedThrowingContinuation { writeContinuation = $0 }
        }
        return responses[type] ?? .object([:])
    }
    func subscribe(_ event: WireEvent, handler: @escaping @MainActor @Sendable (JSONValue) -> Void) -> () -> Void {
        let id = UUID()
        handlers[event, default: [:]][id] = handler
        return { [weak self] in self?.handlers[event]?[id] = nil }
    }
    func emit(_ event: WireEvent, _ value: JSONValue) {
        for handler in handlers[event, default: [:]].values { handler(value) }
    }
    func finishWrite() {
        let continuation = writeContinuation
        writeContinuation = nil
        continuation?.resume(returning: .object([:]))
    }
    func waitForRequest(_ type: WireRequest, count: Int) async {
        if requests.filter({ $0.0 == type }).count >= count { return }
        await withCheckedContinuation { waiters.append((type, count, $0)) }
    }
}
