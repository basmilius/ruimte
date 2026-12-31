import Foundation
import RuimtePulsar
import Testing

@testable import RuimteIntelligentUI

/// Answers each `ui.query` with the next reading it was handed, the last one again once they run out.
private actor UiQueryScript {
    private var answers: [JSONValue] = []
    /// The readings each choice named, and all of them are refused.
    private(set) var choices: [JSONValue?] = []

    func next(_ answer: JSONValue) { answers.append(answer) }

    func request(_ request: WireRequest, _ payload: JSONValue) async throws -> JSONValue {
        if request == .chatUiChoice {
            choices.append(payload["reads"])
            throw UiInterpreterError.invalid("stale-read")
        }
        return answers.count > 1 ? answers.removeFirst() : answers.first ?? .null
    }
}

private final class UiPlace {}

private func fresh(_ value: JSONValue, at: Double) -> JSONValue {
    .object(["state": .string("fresh"), "value": value, "readId": .string("read-\(Int(at))"), "readAt": .number(at)])
}

private func failed(_ code: String, at: Double = 9_000) -> JSONValue {
    .object(["state": .string("failed"), "code": .string(code), "readAt": .number(at)])
}

private func status(files: Int, rows: [(String, String)]) -> JSONValue {
    .object([
        "files": .array(Array(repeating: .string("f"), count: files)),
        "rows": .array(rows.map { .object(["name": .string($0.0), "state": .string($0.1)]) }),
    ])
}

@MainActor struct UiBlockLiveTests {
    /// A visible block after its first read. It never polls, so no read in the background races the reads a test
    /// asks for.
    private func model(_ script: UiQueryScript) async throws -> UiBlockModel {
        let block = try parityBlock("live table")
        let model = UiBlockModel(
            chatID: "chat", itemID: "item", block: block, readInterval: .zero, pollInterval: nil,
            request: script.request)
        await model.update(block: block)
        model.setActive(visible: true, connected: true)
        await model.refresh()
        try #require(model.readings["$status"]?["readAt"] == .number(1_000))
        return model
    }

    private func node(_ type: String, in model: UiBlockModel) throws -> JSONValue {
        func find(_ nodes: [JSONValue]) -> JSONValue? {
            for node in nodes {
                if node["type"] == .string(type) { return node }
                if let found = find(node["children"]?.arrayValue ?? []) { return found }
            }
            return nil
        }
        return try #require(find(model.nodes))
    }

    @Test func aFailedReadKeepsItsValueAndReadTimeAndDimsOnlyTheNodesThatReadIt() async throws {
        let script = UiQueryScript()
        await script.next(fresh(status(files: 2, rows: [("core", "ok")]), at: 1_000))
        await script.next(failed("unreadable"))
        let model = try await model(script)
        let stat = try node("Stat", in: model)
        let statID = try #require(stat["id"]?.stringValue)
        #expect(model.liveState(sourceID: statID) == .live)
        #expect(model.liveState(sourceID: try #require(node("Summary", in: model)["id"]?.stringValue)) == nil)

        await model.refresh()
        #expect(try node("Stat", in: model)["props"]?["value"] == .number(2))
        #expect(model.liveState(sourceID: statID) == .stale)
        #expect(model.lastReadAt["$status"] == 1_000)
    }

    @Test func aReadTheDaemonNeverTriedChangesNothingWhileAValueStands() async throws {
        let script = UiQueryScript()
        await script.next(fresh(status(files: 2, rows: []), at: 1_000))
        await script.next(failed("busy"))
        await script.next(failed("refresh-limit"))
        let model = try await model(script)
        await model.refresh()
        let statID = try #require(node("Stat", in: model)["id"]?.stringValue)
        #expect(model.liveState(sourceID: statID) == .live)
        await model.refresh()
        #expect(model.liveState(sourceID: statID) == .live)
        #expect(model.readings["$status"]?["state"] == .string("fresh"))
    }

    @Test func aRefusedReadingClosesTheChoicesUntilAReadSucceeds() async throws {
        let script = UiQueryScript()
        await script.next(fresh(status(files: 1, rows: []), at: 1_000))
        await script.next(.object(["state": .string("refused"), "readAt": .number(2_000)]))
        await script.next(failed("busy"))
        await script.next(fresh(status(files: 1, rows: []), at: 3_000))
        let model = try await model(script)
        #expect(model.canChoose)
        await model.refresh()
        #expect(!model.canChoose)
        await model.refresh()
        #expect(!model.canChoose, "A read the machine never tried changes nothing")
        await model.refresh()
        #expect(model.canChoose)
    }

    @Test func aRefusedChoiceReadsAgainSoARetryNamesTheNewReading() async throws {
        let script = UiQueryScript()
        await script.next(fresh(status(files: 1, rows: []), at: 1_000))
        await script.next(fresh(status(files: 2, rows: []), at: 2_000))
        let model = try await model(script)
        await model.choose(nodeID: "go")
        #expect(model.failedChoiceID == "go")
        #expect(model.choiceFailure != nil, "The read after it leaves the reason standing")
        await model.choose(nodeID: "go")
        #expect(
            await script.choices == [
                .object(["$status": .string("read-1000")]), .object(["$status": .string("read-2000")]),
            ])
    }

    @Test func aFailedChoiceLeavesWithTheBlockItWasMadeOn() async throws {
        let script = UiQueryScript()
        await script.next(fresh(status(files: 1, rows: []), at: 1_000))
        let model = try await model(script)
        await model.choose(nodeID: "go")
        #expect(model.failed("go"))
        guard case .object(var next) = try parityBlock("live table") else { return }
        next["revision"] = .string("later")
        await model.update(block: .object(next))
        #expect(!model.failed("go"))
        #expect(model.choiceFailure == nil)
    }

    @Test func aChangedValueLightsOnceAndAnAddedRowLightsNothing() async throws {
        let script = UiQueryScript()
        await script.next(fresh(status(files: 2, rows: [("core", "ok")]), at: 1_000))
        await script.next(fresh(status(files: 2, rows: [("core", "bad")]), at: 2_000))
        await script.next(failed("unreadable"))
        await script.next(fresh(status(files: 3, rows: [("core", "bad")]), at: 4_000))
        await script.next(fresh(status(files: 3, rows: [("new", "fine"), ("core", "bad")]), at: 5_000))
        let model = try await model(script)
        #expect(model.lit.isEmpty)
        let statID = try #require(node("Stat", in: model)["id"]?.stringValue)
        let tableID = try #require(node("Table", in: model)["id"]?.stringValue)

        await model.refresh()
        #expect(Set(model.lit.keys) == [UiBlockModel.litKey(nodeID: tableID, row: 0, column: "state")])
        await model.refresh()
        let dimmed = model.lit
        await model.refresh()
        let stat = UiBlockModel.litKey(nodeID: statID)
        #expect(model.lit[stat] != nil && dimmed[stat] == nil)
        let before = model.lit
        await model.refresh()
        #expect(model.lit == before)
    }

    @Test(arguments: [true, false])
    func aReadThatIsCutOffIsAskedAgainAtOnce(hidesBetween: Bool) async throws {
        let block = try parityBlock("live table")
        let answer = fresh(status(files: 2, rows: []), at: 1_000)
        var asked = 0
        let model = UiBlockModel(
            chatID: "chat", itemID: "item", block: block, readInterval: .seconds(3_600), pollInterval: .seconds(3_600)
        ) { _, _ in
            asked += 1
            if asked == 1 {
                for await _ in AsyncStream<Never>.makeStream().stream {}
                throw CancellationError()
            }
            return answer
        }
        await model.update(block: block)
        model.setActive(visible: true, connected: true)
        for _ in 0..<1_000 where asked < 1 { await Task.yield() }
        if hidesBetween { model.setActive(visible: false, connected: true) }
        model.setActive(visible: true, connected: true)
        for _ in 0..<1_000 where asked < 2 { await Task.yield() }
        #expect(asked == 2)
        model.stop()
    }
}

private actor UiRequestRecorder {
    private(set) var calls: [(WireRequest, JSONValue)] = []
    var queued = false
    private var failingLinks = 0
    func setQueued() { queued = true }
    func failLinks(_ count: Int) { failingLinks = count }
    func request(_ name: WireRequest, _ payload: JSONValue) async throws -> JSONValue {
        calls.append((name, payload))
        if name == .uiLink, failingLinks > 0 {
            failingLinks -= 1
            throw UiInterpreterError.invalid("busy")
        }
        if name == .chatUiChoice {
            try await Task.sleep(for: .milliseconds(20))
            return .object(["queued": .bool(queued)])
        }
        if name == .uiQuery {
            return .object([
                "state": .string("fresh"), "readId": .string("read-ticket"), "readAt": .number(1),
                "value": .object(["files": .array([.string("a")])]),
            ])
        }
        return .object(["state": .string("plain"), "reason": .string("The file was removed")])
    }
}

@MainActor struct UiBlockModelTests {
    private func block(_ index: Int) throws -> JSONValue {
        try #require(parityFixtures()[index]["request"]?["block"])
    }

    @Test func choicesSendOnceAndPreserveTheQueuedState() async throws {
        let recorder = UiRequestRecorder()
        await recorder.setQueued()
        let block = try block(2)
        let model = UiBlockModel(chatID: "chat", itemID: "item", block: block, request: recorder.request)
        await model.update(block: block)
        model.setActive(visible: false, connected: true)
        let choiceID = try #require(model.nodes.last?["children"]?.arrayValue?.first?["id"]?.stringValue)
        async let first: Void = model.choose(nodeID: choiceID)
        async let second: Void = model.choose(nodeID: choiceID)
        _ = await (first, second)
        let calls = await recorder.calls
        #expect(calls.count == 1)
        #expect(calls.first?.0 == .chatUiChoice)
        #expect(calls.first?.1["choiceId"] == .string(choiceID))
        #expect(calls.first?.1["itemId"] == .string("item"))
        #expect(model.answer?["state"] == .string("queued"))
        #expect(!model.canChoose)
        await model.choose(nodeID: choiceID)
        #expect(await recorder.calls.count == 1)
    }

    @Test func invisibleBlocksNeverReadAndVisibleReadsAreThrottled() async throws {
        let recorder = UiRequestRecorder()
        let block = try block(3)
        let model = UiBlockModel(chatID: "chat", itemID: "item", block: block, request: recorder.request)
        await model.update(block: block)
        model.setActive(visible: false, connected: true)
        #expect(!model.canChoose)
        await model.refresh()
        #expect(await recorder.calls.isEmpty)
        model.setActive(visible: true, connected: true)
        await model.refresh()
        await model.refresh()
        #expect(model.canChoose)
        model.stop()
        #expect(await recorder.calls.count == 1)
        #expect(model.readings["$status"]?["readId"] == .string("read-ticket"))
        let stat = try #require(model.nodes.first?["children"]?.arrayValue?.first)
        #expect(stat["props"]?["value"] == .number(1))
    }

    @Test func linkRequestContainsIdentityAndValuesButNoClientTarget() async throws {
        let recorder = UiRequestRecorder()
        let block = try block(2)
        let model = UiBlockModel(chatID: "chat", itemID: "item", block: block, request: recorder.request)
        await model.update(block: block)
        model.setActive(visible: false, connected: true)
        let nodeID = try #require(model.nodes.first?["id"]?.stringValue)
        let result = try await model.link(nodeID: nodeID)
        #expect(result["state"] == .string("plain"))
        let call = try #require(await recorder.calls.first)
        #expect(call.0 == .uiLink)
        #expect(call.1["nodeId"] == .string(nodeID))
        #expect(call.1["target"] == nil)
        #expect(call.1["path"] == nil)
    }

    @Test func aLinkWhoseCheckFailedIsAskedAgain() async throws {
        let recorder = UiRequestRecorder()
        await recorder.failLinks(1)
        let block = try block(2)
        let model = UiBlockModel(chatID: "chat", itemID: "item", block: block, request: recorder.request)
        await model.update(block: block)
        model.setActive(visible: false, connected: true)
        let nodeID = try #require(model.nodes.first?["id"]?.stringValue)
        await model.checkLinks(pause: .zero) { model.resolvedLinks[nodeID] == nil ? [nodeID] : [] }
        #expect(model.resolvedLinks[nodeID]?["state"] == .string("plain"))
        #expect(await recorder.calls.count == 2)
    }

    @Test(arguments: [("project-not-open", true), ("outside-project", false)])
    func onlyARefusalThatCanPassIsAskedAgain(code: String, again: Bool) async throws {
        let block = try block(3)
        let refusal: JSONValue = .object(["state": .string("refused"), "code": .string(code)])
        let model = UiBlockModel(
            chatID: "chat", itemID: "item", block: block, readInterval: .zero, pollInterval: nil
        ) { request, _ in
            request == .uiLink
                ? refusal : fresh(.object(["files": .array([.string("a")])]), at: 1_000)
        }
        await model.update(block: block)
        model.setActive(visible: true, connected: true)
        await model.refresh()
        _ = try await model.link(nodeID: "link")
        #expect(!model.asksLink("link"))
        await model.refresh()
        #expect(model.asksLink("link") == again, "With the next reading of the card")
        _ = try await model.link(nodeID: "link")
        model.setActive(visible: true, connected: false)
        #expect(!model.asksLink("link"))
        model.setActive(visible: true, connected: true)
        #expect(model.asksLink("link") == again, "And when the connection comes back")
    }

    @Test func aTapOnALinkWithOldReadingsReadsOnceMore() async throws {
        let block = try block(3)
        var calls: [WireRequest] = []
        let model = UiBlockModel(chatID: "chat", itemID: "item", block: block, pollInterval: nil) { request, _ in
            calls.append(request)
            guard request == .uiLink else { return fresh(.object(["files": .array([])]), at: 1_000) }
            let first = calls.filter { $0 == .uiLink }.count == 1
            return .object(
                first ? ["state": .string("refused"), "code": .string("stale-read")] : ["state": .string("chip")])
        }
        await model.update(block: block)
        model.setActive(visible: true, connected: true)
        let reading = try await model.follow(nodeID: "link")
        #expect(reading["state"] == .string("chip"))
        #expect(calls == [.uiLink, .uiQuery, .uiLink])
    }

    /// A live list with one node per row, which holds the name of its row in `prop`.
    private func list(of type: String, prop: String, revision: String) throws -> JSONValue {
        try JSONValue.decode(
            Data(
                #"""
                {"id": "list", "catalogVersion": 1, "start": 0, "end": 1, "complete": true, "defaults": {},
                 "queries": {"$status": {"source": "git.status", "args": {}}}, "diagnostics": [], "fallback": "",
                 "revision": "\#(revision)", "nodes": [
                    {"id": "each", "type": "Each", "props": {"as": "row"}, "bindings": {}, "complete": true,
                     "fallback": "", "start": 0, "end": 1, "expressions": {"items": {"kind": "member",
                        "object": {"kind": "reference", "name": "$status"},
                        "key": {"kind": "literal", "value": "rows"}}}, "children": [
                        {"id": "row", "type": "\#(type)", "props": {}, "bindings": {}, "children": [],
                         "complete": true, "fallback": "", "start": 0, "end": 1, "expressions": {"\#(prop)": {
                            "kind": "member", "object": {"kind": "reference", "name": "row"},
                            "key": {"kind": "literal", "value": "name"}}}}]}]}
                """#.utf8))
    }

    /// A card outside a chat reads on after its answer, and its next rows ask something else.
    @Test func anAnswerHoldsWhileAChoiceSaysWhatThePressedOneSaid() async throws {
        let block = try list(of: "Choice", prop: "context", revision: "choices")
        var names = ["core", "docs"]
        var pressed: [JSONValue?] = []
        let model = UiBlockModel(
            chatID: "", itemID: "card", block: block, readInterval: .zero, pollInterval: nil, reopens: true
        ) { request, payload in
            guard request == .chatUiChoice else {
                return fresh(status(files: 0, rows: names.map { ($0, "") }), at: 1_000)
            }
            pressed.append(payload["choiceId"])
            return .object(["queued": .bool(false)])
        }
        func read(_ next: [String]) async {
            names = next
            await model.refresh()
            while model.reading { await Task.yield() }
        }
        await model.update(block: block)
        model.setActive(visible: true, connected: true)
        await read(["core", "docs"])
        await model.choose(nodeID: "row:0")
        #expect(model.chose("row:0") && !model.canChoose)
        await read(["docs", "core"])
        #expect(model.chose("row:1") && !model.chose("row:0") && !model.canChoose, "It moved along with its row")
        await read(["docs", "api"])
        #expect(model.answer == nil && model.canChoose)
        await model.choose(nodeID: "row:0")
        #expect(pressed == [.string("row:0"), .string("row:0")])
        #expect(model.chose("row:0"))
    }

    /// The machine names a choice by its place alone, so what the phone kept of the press has to outlive its answer.
    @Test func theAnswerOfTheMachineLeavesSentWithTheRowThatWasPressed() async throws {
        let block = try list(of: "Choice", prop: "context", revision: "answered")
        var names = ["core", "docs"]
        let model = UiBlockModel(
            chatID: "chat", itemID: "item", block: block, readInterval: .zero, pollInterval: nil
        ) { request, _ in
            guard request == .chatUiChoice else {
                return fresh(status(files: 0, rows: names.map { ($0, "") }), at: 1_000)
            }
            return .object(["queued": .bool(true)])
        }
        await model.update(block: block)
        model.setActive(visible: true, connected: true)
        await model.refresh()
        while model.reading { await Task.yield() }
        await model.choose(nodeID: "row:0", label: "Fix core")
        #expect(model.answerState == "queued")
        let answered: JSONValue = .object([
            "revision": .string("answered"), "choiceId": .string("row:0"), "queued": .bool(false), "at": .number(5),
        ])
        await model.update(block: block, answered: answered)
        #expect(model.answerState == "sent" && model.chose("row:0"))
        names = ["docs", "core"]
        await model.refresh()
        await model.update(block: block, answered: answered)
        #expect(!model.chose("row:0") && !model.canChoose)
        #expect(model.answer?["label"] == .string("Fix core"))
        #expect(model.answer?["at"] == .number(5))
    }

    /// A chat that opens again, or a choice made on another device, leaves only what the machine kept.
    @Test func anAnswerWithoutItsPressGoesByTheLabel() async throws {
        let block = try list(of: "Choice", prop: "context", revision: "reopened")
        let model = UiBlockModel(
            chatID: "chat", itemID: "item", block: block, readInterval: .zero, pollInterval: nil
        ) { _, _ in fresh(status(files: 0, rows: [("core", ""), ("docs", "")]), at: 1_000) }
        let answered: JSONValue = .object([
            "revision": .string("reopened"), "choiceId": .string("row:0"), "queued": .bool(false),
            "label": .string("Fix core"),
        ])
        await model.update(block: block, answered: answered)
        model.setActive(visible: true, connected: true)
        await model.refresh()
        while model.reading { await Task.yield() }
        #expect(model.chose("row:0", label: "Fix core"))
        #expect(!model.chose("row:0", label: "Fix docs"))
        #expect(!model.chose("row:1", label: "Fix core"))
    }

    /// A list of choices whose query asks for what `$limit` says, 1 to begin with.
    private func limitedChoices(revision: String) throws -> JSONValue {
        var fields = try #require(list(of: "Choice", prop: "context", revision: revision).objectValue)
        fields["defaults"] = .object(["$limit": .number(1)])
        fields["queries"] = .object([
            "$status": .object([
                "source": .string("git.status"), "args": .object([:]),
                "expression": .object(["kind": .string("reference"), "name": .string("$limit")]),
            ])
        ])
        let input: JSONValue = .object([
            "id": .string("limit"), "type": .string("NumberField"), "props": .object([:]), "expressions": .object([:]),
            "bindings": .object(["value": .string("$limit")]), "children": .array([]), "complete": .bool(true),
            "fallback": .string(""), "start": .number(0), "end": .number(1),
        ])
        fields["nodes"] = .array([input] + (fields["nodes"]?.arrayValue ?? []))
        return .object(fields)
    }

    /// The conversation of a delegated agent has only the readings of the reply, which an answer on another `$limit`
    /// never saw.
    @Test(arguments: [(1, true), (3, false)])
    func aConversationThatReadsNothingKeepsTheAnswerOfItsChoice(answered: Int, hasRows: Bool) async throws {
        let block = try limitedChoices(revision: "delegated")
        let model = UiBlockModel(
            chatID: "delegated\(answered)", itemID: "item", block: block, pollInterval: nil, rereads: false
        ) { _, _ in .null }
        let frozen: JSONValue = .object([
            "revision": .string("delegated"),
            "readings": .object(["$status": fresh(status(files: 0, rows: [("core", ""), ("docs", "")]), at: 1_000)]),
        ])
        let answer: JSONValue = .object([
            "revision": .string("delegated"), "choiceId": .string("row:0"), "queued": .bool(false),
            "label": .string("Fix core"), "values": .object(["$limit": .number(Double(answered))]),
        ])
        // A page of the conversation that comes in later brings the same reply again.
        for _ in 1...2 {
            await model.update(block: block, frozen: frozen, answered: answer)
            #expect((model.shown(choice: "row:0") != nil) == hasRows)
            #expect(model.chose("row:0", label: "Fix core"))
            #expect(!model.chose("row:0", label: "Fix docs"))
            #expect(model.answer == answer && model.answerState == "sent" && !model.canChoose)
        }
    }

    /// The connection can drop after the machine took the choice, whose answer comes with the next one.
    @Test func aPressWhoseAnswerNeverCameStillTellsItsRow() async throws {
        let block = try list(of: "Choice", prop: "context", revision: "dropped")
        var names = ["core", "docs"]
        let model = UiBlockModel(
            chatID: "chat", itemID: "item", block: block, readInterval: .zero, pollInterval: nil
        ) { request, _ in
            guard request == .chatUiChoice else {
                return fresh(status(files: 0, rows: names.map { ($0, "") }), at: 1_000)
            }
            throw CancellationError()
        }
        await model.update(block: block)
        model.setActive(visible: true, connected: true)
        await model.refresh()
        while model.reading { await Task.yield() }
        await model.choose(nodeID: "row:0", label: "Review")
        #expect(model.answer == nil)
        let answered: JSONValue = .object([
            "revision": .string("dropped"), "choiceId": .string("row:0"), "queued": .bool(false),
            "label": .string("Review"),
        ])
        await model.update(block: block, answered: answered)
        #expect(model.chose("row:0", label: "Review"))
        names = ["docs", "core"]
        await model.refresh()
        #expect(!model.chose("row:0", label: "Review"), "Every row has this label")
    }

    /// The first tap to notice that a read was cut off starts the next, which the others then wait for.
    /// Two devices answer one block with other input. The machine tells the second the choice was sent, as it was, by
    /// the first.
    @Test func anAnswerThatCameInDuringTheRequestStands() async throws {
        let block = try limitedChoices(revision: "raced")
        let answered: JSONValue = .object([
            "revision": .string("raced"), "choiceId": .string("row:0"), "queued": .bool(true),
            "label": .string("Fix docs"), "values": .object(["$limit": .number(3)]),
        ])
        var model: UiBlockModel!
        model = UiBlockModel(
            chatID: "chat", itemID: "item", block: block, readInterval: .zero, pollInterval: nil
        ) { request, _ in
            guard request == .chatUiChoice else {
                return fresh(status(files: 0, rows: [("core", ""), ("docs", "")]), at: 1_000)
            }
            await model.update(block: block, answered: answered)
            return .object(["queued": .bool(false)])
        }
        await model.update(block: block)
        model.setActive(visible: true, connected: true)
        await model.refresh()
        try #require(model.canChoose)
        await model.choose(nodeID: "row:0", label: "Fix core")
        #expect(model.answer == answered && model.answerState == "queued")
        #expect(!model.chose("row:0", label: "Fix core"))
    }

    @Test func aChoiceOnItsWayLeavesARowThatTookItsPlace() async throws {
        let block = try list(of: "Choice", prop: "context", revision: "sending")
        var names = ["core", "docs"]
        var sends: [[Bool]] = []
        var model: UiBlockModel!
        model = UiBlockModel(
            chatID: "chat", itemID: "item", block: block, readInterval: .zero, pollInterval: nil
        ) { request, _ in
            guard request == .chatUiChoice else {
                return fresh(status(files: 0, rows: names.map { ($0, "") }), at: 1_000)
            }
            for next in [["core", "docs"], ["docs", "core"]] {
                names = next
                await model.refresh()
                sends.append([model.sends("row:0"), model.sends("row:1")])
            }
            return .object(["queued": .bool(false)])
        }
        await model.update(block: block)
        model.setActive(visible: true, connected: true)
        await model.refresh()
        await model.choose(nodeID: "row:0", label: "Review")
        #expect(sends == [[true, false], [false, false]])
        #expect(!model.sends("row:0"))
    }

    /// The press this phone keeps for an answer that never came is not the one another device made since.
    @Test(arguments: [(true, 1), (false, 3)])
    func aPressTheMachineNeverTookSaysNothingOfAnotherAnswer(refused: Bool, limit: Int) async throws {
        let block = try limitedChoices(revision: "refused \(refused)")
        let refuses = { @MainActor (_: any Error) in refused }
        var names = ["core", "docs"]
        let model = UiBlockModel(
            chatID: "chat", itemID: "item", block: block, readInterval: .zero, pollInterval: nil,
            refuses: refuses
        ) { request, _ in
            guard request == .chatUiChoice else {
                return fresh(status(files: 0, rows: names.map { ($0, "") }), at: 1_000)
            }
            throw CancellationError()
        }
        await model.update(block: block)
        model.setActive(visible: true, connected: true)
        await model.refresh()
        await model.choose(nodeID: "row:0", label: "Review")
        try #require(model.failed("row:0"))
        names = ["docs", "core"]
        await model.refresh()
        await model.update(
            block: block,
            answered: .object([
                "revision": .string("refused \(refused)"), "choiceId": .string("row:0"), "queued": .bool(false),
                "label": .string("Review"), "values": .object(["$limit": .number(Double(limit))]),
            ]))
        #expect(model.chose("row:0", label: "Review"))
    }

    /// Two windows and a sheet can show one chat.
    @Test func aBlockReadsUntilTheLastPlaceThatShowsItIsGone() async throws {
        let block = try list(of: "Choice", prop: "context", revision: "places")
        var reads = 0
        let model = UiBlockModel(
            chatID: "chat", itemID: "item", block: block, readInterval: .zero, pollInterval: nil
        ) { _, _ in
            reads += 1
            return fresh(status(files: 0, rows: [("core", "")]), at: 1_000)
        }
        await model.update(block: block)
        let places = [UiPlace(), UiPlace(), UiPlace()]
        for place in places { model.setActive(visible: true, connected: true, viewer: place) }
        var expected = 0
        func readsOn(_ still: Bool) async -> Bool {
            await model.refresh()
            expected += still ? 1 : 0
            return reads == expected
        }
        #expect(await readsOn(true))
        model.setActive(visible: false, connected: true, viewer: places[0])
        #expect(await readsOn(true))
        model.leave(viewer: places[1])
        #expect(await readsOn(true))
        model.leave(viewer: places[2])
        #expect(await readsOn(false))
        model.setActive(visible: true, connected: true, viewer: places[0])
        #expect(await readsOn(true))
        do {
            let gone = UiPlace()
            model.setActive(visible: true, connected: true, viewer: gone)
            model.leave(viewer: places[0])
        }
        #expect(await readsOn(false), "A place that went without a word")
    }

    @Test func everyTapWaitsForTheReadAfterOneThatWasCutOff() async throws {
        let block = try list(of: "File", prop: "path", revision: "cut")
        let gate = Gate<Void>()
        var queries = 0
        let model = UiBlockModel(
            chatID: "chat", itemID: "item", block: block, readInterval: .zero, pollInterval: nil
        ) { request, payload in
            guard request == .uiLink else {
                queries += 1
                let query = queries
                if query == 2 { await gate.wait() }
                if query == 3 { for _ in 0..<50 { await Task.yield() } }
                return fresh(status(files: 0, rows: [("a.swift", ""), ("b.swift", "")]), at: Double(query))
            }
            return .object(
                payload["reads"]?["$status"] == .string("read-3")
                    ? ["state": .string("chip")] : ["state": .string("refused"), "code": .string("stale-read")])
        }
        await model.update(block: block)
        model.setActive(visible: true, connected: true)
        await model.refresh()
        while model.reading { await Task.yield() }
        let read = Task { await model.refresh() }
        while queries < 2 { await Task.yield() }
        let taps = ["row:0", "row:1"].map { id in Task { try await model.follow(nodeID: id) } }
        for _ in 0..<50 { await Task.yield() }
        read.cancel()
        await gate.release(())
        for tap in taps { #expect(try await tap.value["state"] == .string("chip")) }
        #expect(queries == 3)
    }

    /// The machine takes a new ticket for each reading, so the one a tap goes out with can pass while it reads.
    @Test func aTapWhileTheBlockIsReadWaitsForThatRead() async throws {
        let block = try list(of: "File", prop: "path", revision: "reading")
        let gate = Gate<Void>()
        var queries = 0
        let model = UiBlockModel(
            chatID: "chat", itemID: "item", block: block, readInterval: .zero, pollInterval: nil
        ) { request, payload in
            guard request == .uiLink else {
                queries += 1
                if queries > 1 { await gate.wait() }
                return fresh(status(files: 0, rows: [("a.swift", "")]), at: Double(queries))
            }
            return .object(
                payload["reads"]?["$status"] == .string("read-2")
                    ? ["state": .string("chip")] : ["state": .string("refused"), "code": .string("stale-read")])
        }
        await model.update(block: block)
        model.setActive(visible: true, connected: true)
        await model.refresh()
        while model.reading { await Task.yield() }
        let read = Task { await model.refresh() }
        while queries < 2 { await Task.yield() }
        let tap = Task { try await model.follow(nodeID: "row:0") }
        for _ in 0..<50 { await Task.yield() }
        await gate.release(())
        #expect(try await tap.value["state"] == .string("chip"))
        await read.value
        #expect(queries == 2)
    }

    /// A view that draws again starts its checks anew while the one before still waits on the machine.
    @Test(arguments: [WireRequest.uiLink, .uiDiff])
    func aLinkOrDiffUnderWayIsNotAskedAgain(request: WireRequest) async throws {
        let block = try list(of: "File", prop: "path", revision: "once-\(request.rawValue)")
        let gate = Gate<Void>()
        var asked = 0
        let model = UiBlockModel(
            chatID: "chat", itemID: "item", block: block, readInterval: .zero, pollInterval: nil
        ) { type, _ in
            guard type == request else { return fresh(status(files: 0, rows: [("a.swift", "")]), at: 1_000) }
            asked += 1
            await gate.wait()
            return .object(["state": .string("chip")])
        }
        await model.update(block: block)
        model.setActive(visible: true, connected: true)
        await model.refresh()
        while model.reading { await Task.yield() }
        func ask() async {
            if request == .uiLink {
                _ = try? await model.link(nodeID: "row:0")
            } else {
                await model.readDiff(nodeID: "row:0")
            }
        }
        let first = Task { await ask() }
        while asked < 1 { await Task.yield() }
        first.cancel()
        let second = Task { await ask() }
        for _ in 0..<50 { await Task.yield() }
        await gate.release(())
        await first.value
        await second.value
        #expect(asked == 1)
        #expect((request == .uiLink ? model.resolvedLinks : model.diffs)["row:0"]?["state"] == .string("chip"))
        await ask()
        #expect(asked == 2, "Only while the first is under way")
    }

    /// The place of a row in a live list says nothing about which row it is.
    @Test(arguments: [("a.swift", [WireRequest.uiLink, .uiQuery, .uiLink]), ("b.swift", [.uiLink, .uiQuery])])
    func aTapFollowsOnlyTheLinkItWasOn(pathAfter: String, asked: [WireRequest]) async throws {
        let block = try list(of: "File", prop: "path", revision: "links-\(pathAfter)")
        var path = "a.swift"
        var calls: [WireRequest] = []
        let model = UiBlockModel(
            chatID: "chat", itemID: "item", block: block, readInterval: .zero, pollInterval: nil
        ) { request, _ in
            calls.append(request)
            guard request == .uiLink else { return fresh(status(files: 0, rows: [(path, "")]), at: 1_000) }
            return .object(["state": .string("refused"), "code": .string("stale-read")])
        }
        await model.update(block: block)
        model.setActive(visible: true, connected: true)
        await model.refresh()
        while model.reading { await Task.yield() }
        #expect(model.nodes.first?["props"]?["path"] == .string("a.swift"))
        calls = []
        path = pathAfter
        let reading = try await model.follow(nodeID: "row:0")
        #expect(reading["code"] == .string("stale-read"))
        #expect(calls == asked)
    }

    @Test func aDiffIsReadByItsNodeAndAFailedReadStandsAsARefusal() async throws {
        let recorder = UiRequestRecorder()
        let block = try block(2)
        let model = UiBlockModel(chatID: "chat", itemID: "item", block: block, request: recorder.request)
        await model.update(block: block)
        let nodeID = try #require(model.nodes.first?["id"]?.stringValue)
        await model.readDiff(nodeID: nodeID)
        #expect(await recorder.calls.isEmpty)
        model.setActive(visible: false, connected: true)
        await model.readDiff(nodeID: nodeID)
        let call = try #require(await recorder.calls.first)
        #expect(call.0 == .uiDiff)
        #expect(call.1["nodeId"] == .string(nodeID))
        #expect(call.1["path"] == nil)
        #expect(model.diffs[nodeID]?["state"] == .string("plain"))
        let failing = UiBlockModel(chatID: "chat", itemID: "item", block: block) { _, _ in
            throw UiInterpreterError.invalid("timed out")
        }
        await failing.update(block: block)
        failing.setActive(visible: false, connected: true)
        await failing.readDiff(nodeID: nodeID)
        #expect(failing.diffs[nodeID] == .object(["state": .string("refused")]))
    }

    @Test func aCanceledEvaluationLeavesTheBlockReadable() async throws {
        let recorder = UiRequestRecorder()
        let block = try parityBlock("local input")
        let model = UiBlockModel(chatID: "chat", itemID: "item", block: block, request: recorder.request)
        let update = Task { await model.update(block: block) }
        update.cancel()
        await update.value
        #expect(model.error == nil)
        await model.update(block: block)
        #expect(model.error == nil)
        #expect(!model.nodes.isEmpty)
    }

    @Test func twoFastTogglesBothLand() async throws {
        let recorder = UiRequestRecorder()
        let block = try parityBlock("values and change")
        let model = UiBlockModel(chatID: "chat", itemID: "item", block: block, request: recorder.request)
        await model.update(block: block)
        let checklist = try #require(model.nodes.first { $0["type"] == .string("Checklist") }?["id"]?.stringValue)
        func toggle(_ item: JSONValue) -> @MainActor (JSONValue?) -> JSONValue {
            { current in
                let values = current?.arrayValue ?? []
                return .array(values.contains(item) ? values.filter { $0 != item } : values + [item])
            }
        }
        async let first: Void = model.change(nodeID: checklist, prop: "value", update: toggle(.string("b")))
        async let second: Void = model.change(nodeID: checklist, prop: "value", update: toggle(.string("a")))
        _ = await (first, second)
        #expect(model.values["$picked"] == .array([.string("b")]))
        #expect(model.error == nil)
    }

    @Test func aButtonChangesLocalValues() async throws {
        let recorder = UiRequestRecorder()
        let block = try parityBlock("button action")
        let model = UiBlockModel(chatID: "chat", itemID: "item", block: block, request: recorder.request)
        await model.update(block: block)
        let button = try #require(model.nodes.first { $0["type"] == .string("Button") }?["id"]?.stringValue)
        await model.act(nodeID: button)
        #expect(model.values["$mode"] == .string("b"))
        await model.act(nodeID: "missing")
        #expect(model.values["$mode"] == .string("b"))
        #expect(model.error == nil)
    }

    @Test func aChangedInputReadsAgainSoonInDeclarationOrder() async throws {
        let recorder = UiRequestRecorder()
        let block = try parityBlock("live input")
        let model = UiBlockModel(
            chatID: "chat", itemID: "item", block: block, inputSettle: .zero, request: recorder.request)
        await model.update(block: block)
        #expect(model.queryNames == ["$alpha", "$zeta"])
        let source = "$limit = 1\n$zeta = @Query(\"git.status\", {})\n$alpha = @Query(\"git.status\", {})"
        await model.update(block: block, source: source)
        #expect(model.queryNames == ["$zeta", "$alpha"])
        model.setActive(visible: true, connected: true)
        await model.refresh()
        while model.reading { await Task.yield() }
        #expect(await recorder.calls.map { $0.1["query"] } == [.string("$zeta"), .string("$alpha")])
        let slider = try #require(model.nodes.first?["id"]?.stringValue)
        await model.change(nodeID: slider, prop: "value", value: .number(3))
        #expect(model.queryInputsDirty)
        await model.inputRead?.value
        let calls = await recorder.calls
        model.stop()
        #expect(calls.count == 4)
        #expect(calls.last?.1["values"]?["$limit"] == .number(3))
        #expect(!model.queryInputsDirty)
    }

    /// A card without nodes folds shut, which showed for a frame at the end of a turn and when a chat opened.
    /// `$zeta` asks for what `$limit` says, `$alpha` always for the same.
    @Test(arguments: [(3, false, false), (1, false, true), (3, true, true)])
    func anAnswerOnOtherValuesLeavesOutTheReadingsItDidNotSee(answered: Int, rereads: Bool, keeps: Bool) async throws {
        var fields = try #require(parityBlock("live input").objectValue)
        fields["queries"] = .object([
            "$alpha": .object(["source": .string("git.status"), "args": .object([:])]),
            "$zeta": .object([
                "source": .string("git.status"), "args": .object(["limit": .number(1)]),
                "expression": .object([
                    "kind": .string("object"),
                    "entries": .array([
                        .object([
                            "key": .string("limit"),
                            "value": .object(["kind": .string("reference"), "name": .string("$limit")]),
                        ])
                    ]),
                ]),
            ]),
        ])
        let block = JSONValue.object(fields)
        let reading = fresh(status(files: 2, rows: []), at: 1_000)
        let frozen = JSONValue.object([
            "revision": block["revision"] ?? .null, "readings": .object(["$alpha": reading, "$zeta": reading]),
        ])
        let answer = JSONValue.object([
            "revision": block["revision"] ?? .null, "choiceId": .string("ship"),
            "values": .object(["$limit": .number(Double(answered))]),
        ])
        let model = { (chat: String) in
            UiBlockModel(chatID: chat, itemID: "item", block: block, rereads: rereads) { _, _ in .null }
        }
        // The answer is there when the conversation opens, or comes while it is open.
        let opened = model("opened \(answered) \(rereads)")
        await opened.update(block: block, frozen: frozen, answered: answer)
        let open = model("open \(answered) \(rereads)")
        await open.update(block: block, frozen: frozen)
        #expect(open.readings["$zeta"] == reading)
        await open.update(block: block, frozen: frozen, answered: answer)
        for model in [opened, open] {
            #expect(model.values["$limit"] == .number(Double(answered)))
            #expect(model.readings["$alpha"] == reading)
            #expect(model.readings["$zeta"] == (keeps ? reading : nil))
            #expect(model.lastReadAt["$zeta"] == (keeps ? 1_000 : nil))
            let stat = try #require(model.nodes.last?["children"]?.arrayValue?.first)
            #expect(stat["props"]?["value"] == (keeps ? .number(4) : nil))
        }
    }

    @Test func aFinishedBlockKeepsWhatItShowedUntilItIsRead() async throws {
        guard case .object(let finished) = try block(2) else { return }
        var written = finished
        written["complete"] = .bool(false)
        written["revision"] = nil
        written["id"] = .string("kept")
        let last = JSONValue.object(finished.merging(["id": .string("kept")]) { _, id in id })
        func model(_ block: JSONValue) -> UiBlockModel {
            UiBlockModel(chatID: "chat", itemID: "kept", block: block) { _, _ in .null }
        }
        let first = model(.object(written))
        #expect(!first.isCurrent)
        await first.update(block: .object(written))
        #expect(!first.nodes.isEmpty)
        let update = Task { await first.update(block: last) }
        while !first.complete { await Task.yield() }
        #expect(!first.nodes.isEmpty)
        #expect(!first.canChoose)
        await update.value
        #expect(first.isCurrent)

        let reopened = model(last)
        #expect(reopened.nodes == first.nodes)
        var other = finished
        other["id"] = .string("other")
        let next = Task { await reopened.update(block: .object(other)) }
        while reopened.block["id"] != .string("other") { await Task.yield() }
        #expect(reopened.nodes.isEmpty || reopened.isCurrent, "Another block is another card")
        await next.value
    }
}
