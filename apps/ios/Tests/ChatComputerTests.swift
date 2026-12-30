import RuimtePulsar
import RuimteTransport
import UIKit
import XCTest

@testable import Ruimte

/// A call of one of the machine's computer tools, as Claude Code names it.
private func call(
    _ id: String, _ tool: String, _ input: [String: JSONValue] = [:], _ output: String? = nil, state: String = "done",
    createdAt: Double = 0
) -> JSONValue {
    ChatWire.item([
        "id": .string(id), "kind": .string("tool"), "name": .string("mcp__ruimte__\(tool)"), "input": .object(input),
        "output": output.map(JSONValue.string) ?? .null, "state": .string(state), "createdAt": .number(createdAt),
    ])
}

private func act(
    _ id: String, _ action: String, _ input: [String: JSONValue] = [:], _ output: String? = nil,
    state: String = "done"
) -> JSONValue {
    call(id, "computer_act", input.merging(["action": .string(action)]) { given, _ in given }, output, state: state)
}

final class ChatComputerRunTests: XCTestCase {
    private func actions(_ calls: [JSONValue]) -> [ComputerAction] {
        ChatComputerRun.actions(calls.compactMap(\.chatItem.toolItem))
    }

    private func told(_ calls: [JSONValue]) -> [String] {
        actions(calls).map { "\($0.verb) \($0.object ?? "-") \($0.app?.name ?? "-") \($0.state)" }
    }

    func testARunIsToldWithTheAppAndTheElementAlsoWhereACallNamesThemByNumber() {
        let calls = [
            call(
                "a", "computer_state", ["app": .string("com.apple.mail")],
                [
                    "app\tMail\tcom.apple.mail\t812", "tree\t[0] Window:StandardWindow \"Inbox\" (0,0 900x600)",
                    "tree\t  [4] Button \"New Message\" (10,10 20x20)",
                    "tree\t  [9] TextField \"Subject\" value=\"\" (10,40 200x20)",
                ].joined(separator: "\n")),
            act(
                "b", "click", ["app": .number(812), "element": .number(4)],
                "done\tclick\tMail\ntarget\tButton\tNew Message\t-\tInbox"),
            call(
                "c", "computer_menu", ["app": .string("Mail"), "item": .array([.string("File > Save")])],
                "done\tmenu\tMail"),
            act(
                "d", "type", ["app": .string("812"), "element": .number(9), "text": .string("Final headcount")],
                state: "running"),
        ]
        XCTAssertEqual(
            told(calls),
            [
                "look - Mail done", "click New Message Mail done", "menu File > Save Mail done",
                "type Subject Mail running",
            ])
        XCTAssertEqual(
            ChatComputerRun.apps(actions(calls)), [ComputerApp(name: "Mail", bundleID: "com.apple.mail")])
    }

    func testAMenuItemChosenByItsNumberGoesByItsTitleUntilTheMacSaysItsPath() {
        func choose(_ id: String, _ output: String?, state: String = "done") -> JSONValue {
            call(id, "computer_menu", ["app": .string("Mail"), "item": .array([.string("7")])], output, state: state)
        }
        let list = call(
            "a", "computer_menu", ["app": .string("Mail")],
            "done\tmenu\tMail\nmenu\t[6] Window >\nmenu\t  [7] Inbox (cmd+1) checked")
        let calls = [
            list, choose("b", nil, state: "running"),
            choose("c", "done\tmenu\tMail\ndetail\tmethod\tAXPress\ndetail\tmenu\tWindow > Inbox"),
        ]
        XCTAssertEqual(actions(calls).map(\.object), [nil, "Inbox", "Window > Inbox"])
        XCTAssertEqual(actions([choose("d", nil, state: "running")]).map(\.object), [nil])
    }

    func testAMenuItemNeverGoesByWhatWasTyped() {
        let title = "Budget for the garden"
        let chosen: [JSONValue] = [
            call("list", "computer_menu", ["app": .string("Mail")], "done\tmenu\tMail\nmenu\t  [7] \(title)"),
            call("run", "computer_menu", ["app": .string("Mail"), "item": .array([.string("7")])], state: "running"),
            call(
                "done", "computer_menu", ["app": .string("Mail"), "item": .array([.string("7")])],
                "done\tmenu\tMail\ndetail\tmenu\tWindow > \(title)"),
        ]
        let step: JSONValue = .object(["element": .number(1), "value": .string(title)])
        for typing in [
            act("t", "type", ["app": .string("Mail"), "text": .string("\(title) and the shed")], "done\ttype\tMail"),
            call("t", "computer_sequence", ["app": .string("Mail"), "steps": .array([step])], "done\tsequence\tMail"),
        ] {
            XCTAssertEqual(actions([typing] + chosen).compactMap(\.object), [])
        }
    }

    func testAnAppKeepsOneNameWhateverTheAgentCallsIt() {
        let calls = [
            call("a", "computer_open", ["app": .string("Rekenmachine")], "done\topen\tRekenmachine"),
            call(
                "b", "computer_state", ["app": .string("Calculator")], "app\tRekenmachine\tcom.apple.calculator\t91"),
            act("c", "click", ["app": .string("Calculator"), "element": .number(1)], state: "running"),
        ]
        XCTAssertEqual(
            ChatComputerRun.apps(actions(calls)),
            [ComputerApp(name: "Rekenmachine", bundleID: "com.apple.calculator")])
    }

    func testAnAppAskedForByItsBundleIDHasANameBeforeTheMacAnswers() {
        let calls = [call("a", "computer_open", ["app": .string("com.apple.Chess")], state: "running")]
        XCTAssertEqual(
            ChatComputerRun.apps(actions(calls)), [ComputerApp(name: "Chess", bundleID: "com.apple.Chess")])
    }

    func testWhatWasTypedIsNeverTold() {
        let secret = "hunter2 is the word"
        let field: [String: JSONValue] = ["app": .string("Mail"), "element": .number(1)]
        let calls = [
            act(
                "a", "type", field.merging(["text": .string(secret)]) { $1 },
                "done\ttype\tMail\ntarget\tTextField\t\(secret)\t-\t-"),
            act(
                "b", "type", field.merging(["text": .string(secret)]) { $1 },
                "done\ttype\tMail\ntarget\tTextField\thunter2\t-\t-"),
            act(
                "c", "key", ["app": .string("Mail"), "combo": .array("hunter".map { .string(String($0)) })],
                "done\tkey\tMail"),
            act("d", "click", field, "done\tclick\tMail\ntarget\tTextField\t\(secret)\t-\t-"),
        ]
        XCTAssertEqual(actions(calls).compactMap(\.object), [])
        XCTAssertEqual(
            told([
                act("e", "key", ["app": .string("Mail"), "combo": .array([.string("cmd+s")])], "done\tkey\tMail")
            ]), ["key cmd+s Mail done"])
    }

    func testACallThatWentWrongIsToldApartFromOneTheAgentMakesAgain() {
        let calls = [
            act("a", "click", [:], "refused awaiting-approval: A card is up", state: "error"),
            act("b", "click", [:], "refused app-refused: the button is disabled", state: "error"),
            act("c", "click", [:], "The connection closed", state: "error"),
            call("d", "computer_wait", [:], "refused timeout: Waited 20 s", state: "error"),
        ]
        XCTAssertEqual(actions(calls).map(\.state), [.held, .failed, .failed, .held])
        XCTAssertEqual(actions(calls).map(\.code), ["awaiting-approval", "app-refused", nil, "timeout"])
    }
}

@MainActor final class ChatComputerRowsTests: XCTestCase {
    private func presentation(_ items: [JSONValue], hidden: Bool = false) -> ChatPresentation {
        let presentation = ChatPresentation()
        presentation.setHidesToolCalls(hidden)
        presentation.replace(items.map { $0.setting("turnId", .string("turn")).chatItem }, info: nil)
        return presentation
    }

    private var turn: JSONValue { ChatWire.item(["id": .string("turn"), "kind": .string("turn")]) }

    private func item(_ id: String, _ kind: String, _ extra: [String: JSONValue] = [:]) -> JSONValue {
        ChatWire.item(
            ["id": .string(id), "kind": .string(kind), "text": .string("Some words.")].merging(extra) { $1 })
    }

    private func bash(_ id: String, state: String = "done") -> JSONValue {
        item(id, "tool", ["name": .string("Bash"), "state": .string(state), "toolUseId": .string("use-\(id)")])
    }

    func testARunHoldsTheThoughtsBetweenItsCallsAndFoldsAwayWithItsTurn() {
        let presentation = presentation([
            turn, item("before", "thinking"), call("a", "computer_state"), item("between", "thinking"),
            call("b", "computer_act"), item("after", "thinking"), item("answer", "assistant"),
        ])
        XCTAssertEqual(presentation.entries.map(\.id), ["fold-turn", "answer"])
        XCTAssertEqual(presentation.entries[0].counts?.steps, 2)
        presentation.toggleTurn("turn")
        XCTAssertEqual(
            presentation.entries.map(\.id), ["fold-turn", "before", "computer-a", "after", "answer"])
        XCTAssertEqual(presentation.entries[2].items.map(\.id), ["a", "between", "b"])
        XCTAssertEqual(presentation.latestComputerRun, "computer-a")
    }

    func testOneCardGoesOnOverOtherCallsAndShortRepliesAndLeavesTheClosingOneOutside() {
        let presentation = presentation([
            call("a", "computer_state"), item("reply", "assistant"), bash("read", state: "error"),
            call("b", "computer_act"), item("thought", "thinking"), call("c", "computer_act"),
            bash("after"), item("closing", "assistant"),
        ])
        XCTAssertEqual(presentation.entries.map(\.id), ["computer-a", "after", "closing"])
        XCTAssertEqual(presentation.entries[0].items.map(\.id), ["a", "b", "thought", "c"])
        XCTAssertEqual(presentation.entries[0].asides.map(\.after), ["a"])
        XCTAssertEqual(presentation.entries[0].asides[0].rows.map(\.id), ["reply", "read"])
        XCTAssertEqual(presentation.entries[0].asides[0].tools.map(\.state), [.error])
        XCTAssertEqual(presentation.latestComputerRun, "computer-a")
    }

    func testWhatAPersonHasToSeeEndsTheCard() {
        let long = String(repeating: "a", count: 200)
        let ends: [JSONValue] = [
            item("x", "assistant", ["text": .string(long)]), item("x", "assistant", ["text": .string("```\nls\n```")]),
            item("x", "note", ["level": .string("error")]), item("x", "user"), item("x", "compaction"),
            item("x", "approval", ["toolUseId": .string("use-read"), "decision": .string("deny")]),
        ]
        for end in ends {
            let presentation = presentation([call("a", "computer_state"), end, call("b", "computer_act")])
            XCTAssertEqual(presentation.entries.map(\.id), ["computer-a", "x", "computer-b"], "\(end)")
        }
        let allowed = item("x", "approval", ["toolUseId": .string("use-read"), "decision": .string("allow")])
        XCTAssertEqual(
            presentation([call("a", "computer_state"), allowed, call("b", "computer_act")]).entries.map(\.id),
            ["computer-a"])
    }

    func testAJumpToAReplyInsideACardOpensTheCardAndLightsTheReply() {
        let presentation = presentation([
            turn, call("a", "computer_state"), item("reply", "assistant"), call("b", "computer_act"),
            item("closing", "assistant"),
        ])
        XCTAssertTrue(presentation.revealItem("reply", flashing: true))
        XCTAssertEqual(presentation.requestedItemID, "computer-a")
        XCTAssertEqual(presentation.entries.first { $0.id == "computer-a" }?.expanded, true)
        XCTAssertEqual(presentation.flash?.entryID, "reply")
        XCTAssertEqual(presentation.revealedInside?.entryID, "reply")
    }

    func testACommandAPersonOpenedStaysInSightWhenTheCardGoesOnOverIt() {
        let presentation = presentation([call("a", "computer_state"), bash("one")])
        func come(_ items: JSONValue...) {
            for item in items { presentation.upsert(item.setting("turnId", .string("turn")).chatItem) }
        }
        func toggle() {
            presentation.toggleComputer(presentation.entries[0], open: !presentation.entries[0].expanded)
        }
        presentation.toggleCall("one")
        come(call("b", "computer_act"))
        XCTAssertEqual(presentation.entries.map(\.id), ["computer-a"])
        XCTAssertTrue(presentation.entries[0].expanded)
        toggle()
        XCTAssertFalse(presentation.entries[0].expanded)

        come(bash("two"))
        presentation.toggleCall("two")
        come(call("c", "computer_act"))
        XCTAssertEqual(presentation.entries[0].openAfter, "b", "one opened after the card was closed opens it again")
    }

    func testTheStepsAboveACommandAPersonOpenedStayAsTheyWereWhenTheCardTakesItIn() {
        let steps = (1...20).map { call("s\($0)", "computer_act") }
        let presentation = presentation([call("s0", "computer_state"), bash("early")] + steps + [bash("open")])
        func shown() -> ComputerCardSteps { ComputerCardSteps(presentation.entries[0], tail: 3) }
        XCTAssertEqual(shown().lines, 18..<21)
        presentation.toggleCall("open")
        presentation.upsert(call("next", "computer_act").setting("turnId", .string("turn")).chatItem)

        XCTAssertEqual(presentation.entries.map(\.id), ["computer-s0"])
        XCTAssertEqual(presentation.entries[0].openAfter, "s20")
        XCTAssertEqual(shown().lines, 18..<21)
        XCTAssertEqual(shown().whole.map(\.id), ["next"])
        presentation.toggleCall("open")
        XCTAssertEqual(presentation.entries[0].openAfter, "s20", "folding the command leaves the card as it is")

        presentation.toggleComputer(presentation.entries[0], open: true)
        XCTAssertEqual(shown().whole.count, 22)
        XCTAssertFalse(shown().folds)
    }

    func testACardNeverNamesWhatWasTypedInAnEarlierOne() throws {
        let title = "Budget for the garden"
        let presentation = presentation([
            act("t", "type", ["app": .string("Mail"), "text": .string(title)], "done\ttype\tMail"),
            item("asked", "user"),
            call("list", "computer_menu", ["app": .string("Mail")], "done\tmenu\tMail\nmenu\t  [7] \(title)"),
            call("pick", "computer_menu", ["app": .string("Mail"), "item": .array([.string("7")])], state: "running"),
        ])
        let card = try XCTUnwrap(presentation.entries.first { $0.id == "computer-list" })
        let tools = card.items.compactMap(\.item.toolItem)
        XCTAssertEqual(ChatComputerRun.actions(tools).map(\.object), [nil, title])
        XCTAssertEqual(ChatComputerRun.actions(tools, typed: card.typedBefore).map(\.object), [nil, nil])
    }

    func testACardThatIsDoneIsTheSameRowWhileALaterAnswerIsWritten() {
        let running = turn.setting("state", .string("running"))
        let presentation = presentation([
            running, call("a", "computer_state"), item("reply", "assistant"), call("b", "computer_act"),
        ])
        let card = presentation.entries[1]
        let answer = item("long", "assistant", ["text": .string("Some"), "streaming": .bool(true)])
        presentation.upsert(answer.setting("turnId", .string("turn")).chatItem)
        presentation.upsert(bash("later").setting("turnId", .string("turn")).chatItem)
        XCTAssertEqual(presentation.entries.map(\.id), ["working-turn", "computer-a", "long", "later"])
        XCTAssertEqual(card.asides.count, 1)
        XCTAssertEqual(presentation.entries[1], card, "an equal row is not drawn or measured again")
    }

    func testWithoutToolLinesThereIsNoCard() {
        let presentation = presentation([call("a", "computer_state"), item("reply", "assistant")], hidden: true)
        XCTAssertEqual(presentation.entries.map(\.id), ["reply"])
    }
}

@MainActor final class ComputerStoreTests: XCTestCase {
    private func status(_ fields: [String: JSONValue]) -> JSONValue {
        .object(
            [
                "enabled": .bool(true), "present": .bool(true), "running": .bool(true), "accessibility": .bool(true),
                "screenRecording": .bool(true),
            ].merging(fields) { $1 })
    }

    func testTheStoreTellsTheAgentsAtWorkApart() throws {
        let machine = ScriptedMachine()
        let store = ComputerStore(client: machine)
        store.start()
        defer { store.stop() }
        machine.emit(
            .computerStatus,
            status([
                "sessions": .array([
                    .object([
                        "nodeId": .string("one"), "mode": .string("paused"),
                        "app": .object(["name": .string("Mail"), "bundleId": .string("com.apple.mail")]),
                    ]),
                    .object(["nodeId": .string("two"), "mode": .string("running"), "app": .null]),
                ])
            ]))
        XCTAssertEqual(store.mode(of: "one"), .paused)
        XCTAssertEqual(store.app(of: "one"), ComputerApp(name: "Mail", bundleID: "com.apple.mail"))
        XCTAssertEqual(store.mode(of: "two"), .running)
        XCTAssertNil(store.mode(of: "three"))

        machine.emit(
            .computerStatus,
            status(["session": .object(["nodeId": .string("three"), "mode": .string("running")])]))
        XCTAssertEqual(store.mode(of: "three"), .running, "a machine that lets one agent at a time names only that one")
    }

    func testTheWindowKeepsAPictureThatDidNotChangeAndAsksAfterItsStamp() async throws {
        let pixel = try XCTUnwrap(
            UIGraphicsImageRenderer(size: CGSize(width: 4, height: 4)).jpegData(withCompressionQuality: 1) {
                $0.fill(CGRect(x: 0, y: 0, width: 4, height: 4))
            }
        ).base64EncodedString()
        func frame(_ image: JSONValue, title: String) -> JSONValue {
            .object([
                "locked": .bool(false),
                "picture": .object([
                    "image": image, "stamp": .string("s1"), "width": .number(4), "height": .number(4),
                    "scale": .number(2), "title": .string(title), "cursor": .null, "still": .bool(false),
                ]),
            ])
        }
        var answers = [
            frame(.string(pixel), title: "Inbox"), frame(.null, title: "Draft"),
            .object(["locked": .bool(true), "picture": .null]),
        ]
        let machine = ScriptedMachine([.computerFrame: { _ in answers.removeFirst() }])
        var seen: [String] = []
        weak var following: ComputerWindow?
        let window = ComputerWindow(client: machine, nodeID: "chat") { _ in
            seen.append("\(following?.shot?.picture.title ?? "-") \(following?.locked == true)")
            if answers.isEmpty { throw CancellationError() }
        }
        following = window
        await window.follow(width: 1_600)

        XCTAssertEqual(seen, ["Inbox false", "Draft false", "Draft true"])
        XCTAssertEqual(machine.sent.map { $0.payload["since"]?.stringValue }, [nil, "s1", "s1"])
    }

    func testTheWindowIsWholeAndInTheMiddleAndNeverLargerThanOnTheMac() {
        func box(_ width: Double, _ height: Double) -> CGRect {
            ComputerStageLayout.box(
                in: CGSize(width: 340, height: 200),
                of: ComputerFramePicture(
                    image: nil, stamp: "", width: width, height: height, scale: 2, title: nil,
                    cursor: ComputerFramePictureCursor(x: 0, y: 1, state: "act"), still: false))
        }
        XCTAssertEqual(box(2_000, 1_600), CGRect(x: 60, y: 12, width: 220, height: 176))
        XCTAssertEqual(box(200, 100), CGRect(x: 120, y: 75, width: 100, height: 50))
    }
}

/// A machine that films, and hands its frames to whoever listens.
@MainActor private final class FilmingMachine: MachineEvents, MachineRequesting, MachineFeatures {
    let asked = NativeArrival()
    let left = NativeArrival()
    private(set) var watchID: String?
    private(set) var requests: [WireRequest] = []
    private var refusal: String?
    private var viewers: [UUID: @MainActor @Sendable (LiveFrame) -> Void] = [:]

    init(refusal: String? = nil) { self.refusal = refusal }

    func answers(_ type: WireRequest) -> Bool { true }

    func request(_ type: WireRequest, payload: JSONValue) async throws -> JSONValue {
        requests.append(type)
        if type == .computerWatch {
            if let refusal { throw MachineClientError.server(code: refusal, message: refusal) }
            watchID = payload["watchId"]?.stringValue
            asked.record()
        }
        if type == .computerUnwatch { left.record() }
        return type == .computerFrame ? .object(["locked": .bool(false), "picture": .null]) : .object([:])
    }

    func subscribeLiveFrames(_ handler: @escaping @MainActor @Sendable (LiveFrame) -> Void) -> () -> Void {
        let id = UUID()
        viewers[id] = handler
        return { [weak self] in self?.viewers[id] = nil }
    }

    func film(_ data: Data, sequence: Int, keyFrame: Bool) {
        let head: JSONValue = .object([
            "watchId": .string(watchID ?? ""), "sequence": .number(Double(sequence)), "keyFrame": .bool(keyFrame),
        ])
        for viewer in viewers.values { viewer(LiveFrame(event: "computer.video", payload: head, data: data)) }
    }

    func view(_ title: String) {
        emit(
            .computerView,
            .object([
                "watchId": .string(watchID ?? ""), "locked": .bool(false),
                "picture": .object([
                    "width": .number(64), "height": .number(48), "scale": .number(1), "title": .string(title),
                    "cursor": .null, "still": .bool(false),
                ]),
            ]))
    }
}

@MainActor final class ComputerVideoTests: XCTestCase {
    // Two access units of a red 64 by 48 video, as x264 writes H.264 High.
    private static let keyFrame = Data(
        base64Encoded:
            "AAAAAWdkAAqssgj2AiAAAAMAIAAAB4HiRMkAAAABaOvDyyLAAAABZYiEC//+21vzLJYKKrDJscLmrr9cOrL2vgZCbdHRDgubgQ=="
    )!
    private static let nextFrame = Data(base64Encoded: "AAAAAUGaOxCv/jpS")!

    func testAStreamDecodesFromItsKeyFrameOn() throws {
        let stream = H264Stream()
        defer { stream.close() }
        XCTAssertNil(stream.decode(Self.nextFrame), "nothing to refer to yet")
        let picture = try XCTUnwrap(stream.decode(Self.keyFrame))
        XCTAssertEqual(CVPixelBufferGetWidth(picture.buffer), 64)
        XCTAssertEqual(CVPixelBufferGetHeight(picture.buffer), 48)
        XCTAssertNotNil(stream.decode(Self.nextFrame))
    }

    func testAGapWaitsForTheNextKeyFrame() {
        var gate = ComputerVideoGate()
        XCTAssertFalse(gate.accepts(sequence: 0, keyFrame: false))
        XCTAssertTrue(gate.accepts(sequence: 1, keyFrame: true))
        XCTAssertTrue(gate.accepts(sequence: 2, keyFrame: false))
        XCTAssertFalse(gate.accepts(sequence: 4, keyFrame: false))
        XCTAssertFalse(gate.accepts(sequence: 5, keyFrame: false))
        XCTAssertTrue(gate.accepts(sequence: 6, keyFrame: true))
    }

    func testAWindowPlaysOnceItsVideoDrewAndLetsTheMachineGoAfterwards() async {
        let machine = FilmingMachine()
        let window = ComputerWindow(client: machine, nodeID: "chat") { _ in throw CancellationError() }
        let following = Task { await window.follow(width: 1_280) }
        await machine.asked.wait(for: 1)

        machine.view("Inbox")
        XCTAssertNil(window.shot, "a title without a picture shows an empty window")
        let drawn = expectation(description: "The video draws")
        withObservationTracking {
            _ = window.shot
        } onChange: {
            drawn.fulfill()
        }
        machine.film(Self.keyFrame, sequence: 0, keyFrame: true)
        await fulfillment(of: [drawn], timeout: 5)
        XCTAssertEqual(window.shot?.picture.title, "Inbox")
        XCTAssertNil(window.shot?.image)
        XCTAssertNotNil(window.screen.latest)

        machine.view("Draft")
        XCTAssertEqual(window.shot?.picture.title, "Draft")
        machine.setConnected(false)
        await following.value
        await machine.left.wait(for: 1)
        XCTAssertEqual(window.shot?.picture.title, "Draft", "the last picture stays while the link comes back")
        XCTAssertEqual(machine.listeners, 0)
    }

    func testAMachineWithoutVideoNowGivesPictures() async {
        for refusal in ["computer-not-at-work", "computer-old-helper"] {
            let machine = FilmingMachine(refusal: refusal)
            let window = ComputerWindow(client: machine, nodeID: "chat") { _ in throw CancellationError() }
            await window.follow(width: 1_280)
            XCTAssertTrue(machine.requests.contains(.computerFrame), refusal)
        }
    }
}

final class ComputerCardStateTests: XCTestCase {
    private let mail = ComputerApp(name: "Mail", bundleID: "com.apple.mail")

    private func state(
        _ last: ComputerAction.State = .done, code: String? = nil, latest: Bool = true,
        mode: ComputerSessionMode? = nil, locked: Bool = false
    ) -> ComputerCardState {
        ComputerCardState(
            actions: [ComputerAction(id: "a", verb: .click, object: nil, app: mail, state: last, code: code)],
            latest: latest, mode: mode, wait: nil, sessionApp: nil, shows: true, locked: locked)
    }

    func testOnlyTheLastRunOfAnAgentAtWorkIsLive() {
        XCTAssertTrue(state(mode: .running).isLive)
        XCTAssertTrue(state(mode: .running).watches)
        XCTAssertFalse(state(latest: false, mode: .running).isLive)
        XCTAssertFalse(state().isLive)
        XCTAssertFalse(state().watches)
    }

    func testALockShowsOnceTheMachineSaysItIsStillLocked() {
        let left = state(.held, code: "desktop-unavailable")
        XCTAssertTrue(left.watches)
        XCTAssertFalse(left.isLive)
        XCTAssertTrue(state(.held, code: "desktop-unavailable", locked: true).isLive)
    }
}
