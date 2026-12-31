import RuimtePulsar
import RuimteTransport
import UIKit
import XCTest

@testable import Ruimte

private let address = "http://localhost/a"

private func step(_ word: String, _ fields: [String: String] = [:]) -> JSONValue {
    .object(fields.merging(["do": word]) { given, _ in given }.mapValues(JSONValue.string))
}

private func call(
    _ id: String, url: String? = nil, session: String? = nil, browsers: [String] = [], steps: [JSONValue] = [],
    _ output: String? = nil, state: String = "done", createdAt: Double = 1
) -> JSONValue {
    var input: [String: JSONValue] = [:]
    input["url"] = url.map(JSONValue.string)
    input["session"] = session.map(JSONValue.string)
    if !browsers.isEmpty { input["browsers"] = .array(browsers.map(JSONValue.string)) }
    if !steps.isEmpty { input["steps"] = .array(steps) }
    return ChatWire.item([
        "id": .string(id), "kind": .string("tool"), "name": .string("mcp__ruimte__browser_run"),
        "input": .object(input), "output": output.map(JSONValue.string) ?? .null, "state": .string(state),
        "createdAt": .number(createdAt),
    ])
}

/// The answer of a call on session `s1`, a line per page.
private func answer(_ pages: String..., ended: Bool = false) -> String {
    (["session\ts1\t\(address)\(ended ? "\tended" : "")"] + pages.map { "page\t\($0)" }).joined(separator: "\n")
}

private func session(
    _ id: String = "s1", startedAt: Double = 5, paused: Bool = false, busy: Bool = true,
    pages: [BrowserSessionPage] = [BrowserSessionPage(name: "chrome", state: .working, done: 1, total: 2)]
) -> BrowserSession {
    BrowserSession(
        id: id, nodeID: "chat", address: "localhost/a", paused: paused, busy: busy, startedAt: startedAt, pages: pages)
}

final class ChatBrowserRunTests: XCTestCase {
    private let build = [step("click", ["text": "Build"]), step("wait", ["text": "Built"])]
    private let waiting = "chrome\twaiting\t2/2\tworking\tstill at that step"

    private func read(_ calls: [JSONValue], _ sessions: [BrowserSession] = []) -> BrowserRunView {
        ChatBrowserRun.read(calls.compactMap(\.chatItem.toolItem), sessions: sessions)
    }

    private func told(_ run: BrowserRunView, _ id: String) -> [String] {
        (run.lines[id] ?? []).map { "\($0.verb) \($0.state)" }
    }

    func testACallThatRanOutOfTimeIsOneWithTheCallThatWaitsForIt() {
        let first = call("a", url: address, steps: build, answer(waiting))
        let now = read([first], [session()])
        XCTAssertEqual(now.now, BrowserLine(verb: .wait, object: "Built", state: .running))
        XCTAssertEqual(told(now, "a"), ["open done", "click done"])

        let done = read([first, call("b", session: "s1", answer("chrome\tdone\t2/2\tDone"))])
        XCTAssertNil(done.now)
        XCTAssertEqual(Array(done.lines.keys), ["a"])
        XCTAssertEqual(told(done, "a"), ["open done", "click done", "wait done"])
    }

    func testABrowserIsOfThisRunOnceACallNamedItOrACallWithoutAnAnswerOpenedIt() {
        let sessions = [session(), session("s2", startedAt: 0)]
        XCTAssertEqual(
            read([call("a", url: address, state: "running")], sessions).open.map(\.id), ["s1"])
        XCTAssertEqual(
            read([call("a", session: "s2", "session\ts2\t\(address)")], sessions).open.map(\.id), ["s2"])
        let refused = call(
            "a", url: address, "refused\ttoo-many-sessions: You have 2 open\nsession\ts1\t\(address)", state: "error")
        XCTAssertEqual(read([refused], sessions).open, [])
    }

    func testARefusalWhileTheLastCallStillRanStandsNowhere() {
        let first = call("a", url: address, steps: build, answer(waiting))
        let refused = call(
            "b", session: "s1", steps: [step("click", ["text": "Deploy"]), step("click", ["text": "Confirm"])],
            "refused busy: chrome still runs the steps of the last call", state: "error")
        let run = read([first, refused], [session()])
        XCTAssertEqual(run.now?.object, "Built")
        XCTAssertEqual(run.failed, 0)
    }

    func testItSaysItClosedTheBrowserOnlyOnceEveryPageGotThere() {
        func verbs(_ other: String) -> [String] {
            let made = call(
                "a", url: address, browsers: ["chrome", "firefox"],
                steps: [step("click", ["text": "Build"]), step("close")], answer("chrome\tdone\t2/2\tA", other))
            return told(read([made]), "a")
        }
        XCTAssertEqual(
            verbs("firefox\tfailed\t1/2\tcovered\tbutton"),
            ["open done", "click done", "click failed", "kept done"])
        XCTAssertEqual(verbs("firefox\tfailed\t1/2\tcrashed\tgone"), ["open done", "click done", "click failed"])
        XCTAssertEqual(verbs("firefox\twaiting\t1/2\tworking\tstill"), ["open done", "click done"])
        XCTAssertEqual(verbs("firefox\tdone\t2/2\tA"), ["open done", "click done", "close done"])
        XCTAssertEqual(verbs("firefox\tmissing\tNo browser"), ["open done", "click done", "close done"])
    }

    func testAPageThatALaterCallLeftAloneKeepsHowFarItGot() {
        let click = step("click", ["text": "Build"])
        let run = read([
            call(
                "a", url: address, browsers: ["chrome", "firefox"], steps: [click],
                answer("chrome\tdone\t1/1\tA", "firefox\tfailed\t1/1\tcovered\tbutton")),
            call("b", session: "s1", browsers: ["chrome"], steps: [click, click], answer("chrome\tdone\t2/2\tA")),
        ])
        XCTAssertEqual(
            run.pages.map { "\($0.name) \($0.state) \($0.done)/\($0.total)" },
            ["chrome idle 2/2", "firefox failed 0/1"])
    }

    func testAPageWhoseBrowserIsNotThereIsNoneToLookAt() {
        let missing = BrowserSessionPage(name: "firefox", state: .missing, done: 0, total: 0)
        let running = call(
            "a", url: address, browsers: ["chrome", "firefox"], steps: build, state: "running")
        let run = read([running], [session(pages: session().pages + [missing])])
        XCTAssertEqual(run.pages.map(\.live), [true, false])
        XCTAssertEqual(run.now?.object, "Built")
    }

    func testAStopByThePersonIsNoFailure() {
        let first = call("a", url: address, steps: build, answer(waiting))
        for (code, stopped, failed) in [("stopped", true, 0), ("browsers-off", true, 0), ("crashed", false, 1)] {
            let run = read([first, call("b", session: "s1", "refused\t\(code): it is over", state: "error")])
            XCTAssertEqual(run.stopped, stopped, code)
            XCTAssertEqual(run.failed, failed, code)
        }
    }

    func testACallTheAgentWroteWrongCountsOnlyWhenItDidNotWriteItAgain() {
        let wrong = call("a", url: address, steps: [step("wait")], "refused bad-step: step 1, wait", state: "error")
        XCTAssertEqual(read([wrong]).failed, 1)
        XCTAssertEqual(read([wrong, call("b", url: address, answer("chrome\tdone\t0/0\tA"))]).failed, 0)
    }

    func testAWordThatRepeatsWhatWasTypedIsLeftOut() {
        let steps = [
            step("fill", ["label": "Name", "value": "Ada Lovelace"]),
            step("wait", ["text": "Hello Ada Lovelace"]), step("click", ["role": "button", "name": "Ada"]),
            step("click", ["text": "Save"]),
        ]
        let run = read([call("a", url: address, steps: steps, answer("chrome\tdone\t4/4\t"))])
        XCTAssertEqual(run.lines["a"]?.map(\.object), ["localhost/a", "Name", nil, nil, "Save"])
    }

    func testAnAddressLosesItsQuery() {
        XCTAssertEqual(ChatBrowserRun.shortAddress("https://example.com/a?token=1#x"), "example.com/a")
        XCTAssertEqual(ChatBrowserRun.shortAddress("https://example.com/"), "example.com")
        XCTAssertEqual(ChatBrowserRun.shortAddress("http://localhost:3000/"), "localhost:3000")
        XCTAssertNil(ChatBrowserRun.shortAddress("about:blank"))
    }
}

@MainActor final class ChatBrowserRowsTests: XCTestCase {
    private func item(_ id: String, _ kind: String, _ extra: [String: JSONValue] = [:]) -> JSONValue {
        ChatWire.item(
            ["id": .string(id), "kind": .string(kind), "text": .string("Some words.")].merging(extra) { $1 })
    }

    func testBrowsersAndComputerUseHaveACardEach() {
        let presentation = ChatPresentation()
        let bash = item("bash", "tool", ["name": .string("Bash"), "toolUseId": .string("use-bash")])
        let look = item("look", "tool", ["name": .string("mcp__ruimte__computer_state")])
        presentation.replace(
            [call("a"), bash, call("b"), look, call("c"), item("closing", "assistant")].map {
                $0.setting("turnId", .string("turn")).chatItem
            }, info: nil)
        XCTAssertEqual(
            presentation.entries.map(\.id), ["browser-a", "computer-look", "browser-c", "closing"])
        XCTAssertEqual(presentation.entries[0].items.map(\.id), ["a", "b"])
        XCTAssertEqual(presentation.entries[0].asides.flatMap(\.rows).map(\.id), ["bash"])
        XCTAssertEqual(presentation.latestComputerRun, "computer-look")
        XCTAssertEqual(presentation.latestBrowserRun, "browser-c")
        XCTAssertEqual(presentation.latestRun, "browser-c")
    }

    func testACardStaysOpenWhenTheThreadIsReadAgain() {
        let presentation = ChatPresentation()
        let items = [call("a"), call("b")].map { $0.setting("turnId", .string("turn")).chatItem }
        presentation.replace(items, info: nil)
        presentation.toggleRun(presentation.entries[0], open: true)
        presentation.replace(items, info: nil)
        XCTAssertTrue(presentation.entries[0].expanded)
    }
}

final class BrowserCardStateTests: XCTestCase {
    private func state(
        _ sessions: [BrowserSession], called: Bool = false, asks: Bool = false, inTurn: Bool = true,
        latest: Bool = true, wentOn: Bool = false
    ) -> BrowserCardState {
        let made = call("a", url: address, answer("chrome\tdone\t0/0\tA"))
        let run = ChatBrowserRun.read([made].compactMap(\.chatItem.toolItem), sessions: sessions)
        return BrowserCardState(
            run: run, called: called, asks: asks, inTurn: inTurn, latest: latest, wentOn: wentOn)
    }

    func testAnOpenBrowserIsAtWorkForAsLongAsItsTurnIs() {
        let open = [session(busy: false)]
        XCTAssertTrue(state(open).atWork)
        XCTAssertFalse(state(open, inTurn: false).atWork, "it only waits for a next call")
        XCTAssertFalse(state(open, wentOn: true).atWork, "the agent went on to an app")
        XCTAssertFalse(state([]).atWork)
        XCTAssertTrue(state([session()], inTurn: false).atWork)
        XCTAssertTrue(state([session(paused: true, busy: false)], inTurn: false).atWork, "the person holds it")
        XCTAssertFalse(state([session()], latest: false).atWork)
        XCTAssertTrue(state(open, asks: true).asks)
    }
}

@MainActor final class BrowserRunStoreTests: XCTestCase {
    private func status(paused: Bool = false) -> JSONValue {
        .object([
            "sessions": .array([
                .object([
                    "sessionId": .string("s1"), "nodeId": .string("one"), "address": .string("localhost"),
                    "paused": .bool(paused), "busy": .bool(true), "startedAt": .number(1),
                    "pages": .array([
                        .object([
                            "id": .string("webkit"), "browser": .string("webkit"), "width": .number(1_280),
                            "height": .number(800), "state": .string("dozing"), "done": .number(1),
                            "total": .number(2),
                        ])
                    ]),
                ]),
                .object(["sessionId": .string("broken")]),
            ]),
            "approvals": .array([
                .object([
                    "requestId": .string("r"), "sessionId": .string("s1"), "nodeId": .string("one"),
                    "nodeTitle": .null, "projectId": .null, "projectName": .null,
                    "host": .string("example.com"), "createdAt": .number(1), "expiresAt": .number(600),
                ])
            ]),
        ])
    }

    func testTheStoreKeepsWhatItCanReadAndHoldsASession() async throws {
        let held = status(paused: true)
        let machine = ScriptedMachine([.browserRunControl: { _ in held }])
        let store = BrowserRunStore(client: machine)
        store.start()
        defer { store.stop() }
        machine.emit(.browserRunStatus, status())
        XCTAssertEqual(store.sessions.map(\.id), ["s1"])
        XCTAssertEqual(store.sessions(of: "one").first?.pages.first?.state, .working)
        XCTAssertEqual(store.sessions(of: "two"), [])
        XCTAssertEqual(store.asking, ["s1"])

        try await store.press("pause", sessions: store.sessions)
        XCTAssertEqual(store.sessions.map(\.paused), [true])
        let sent = machine.sent.last { $0.type == .browserRunControl }
        XCTAssertEqual(sent?.payload["action"]?.stringValue, "pause")
        XCTAssertEqual(sent?.payload["sessionId"]?.stringValue, "s1")
    }

    func testAPageShowsItsPicturesAndLetsTheMachineGoAfterwards() async throws {
        let machine = FilmingBrowsers()
        let film = BrowserPageFilm(client: machine) { _ in throw CancellationError() }
        let drew = expectation(description: "The page draws")
        let following = Task {
            await film.follow(sessionID: "s1", page: "chrome", width: 640) { _ in drew.fulfill() }
        }
        await machine.asked.wait(for: 1)
        machine.film(Data("no picture".utf8))
        machine.film(try XCTUnwrap(Self.picture), watch: "another")
        machine.film(try XCTUnwrap(Self.picture))
        await fulfillment(of: [drew], timeout: 5)
        XCTAssertEqual(film.image?.size, CGSize(width: 4, height: 4))

        machine.setConnected(false)
        await following.value
        await machine.left.wait(for: 1)
        XCTAssertNotNil(film.image, "the last picture stays while the link comes back")
        XCTAssertEqual(machine.listeners, 0)
    }

    func testAPageWithoutAPictureIsAskedAgainAndAMachineThatShowsNoneIsNot() async {
        for (refusal, times) in [("page-not-live", 2), ("streaming-off", 1)] {
            let machine = FilmingBrowsers(refusal: refusal)
            var pauses = 0
            let film = BrowserPageFilm(client: machine) { _ in
                pauses += 1
                if pauses == 2 { throw CancellationError() }
            }
            await film.follow(sessionID: "s1", page: "chrome", width: 640) { _ in }
            XCTAssertEqual(machine.watches, times, refusal)
        }
    }

    private static let picture = UIGraphicsImageRenderer(
        size: CGSize(width: 4, height: 4),
        format: {
            let format = UIGraphicsImageRendererFormat()
            format.scale = 1
            return format
        }()
    ).jpegData(withCompressionQuality: 1) { $0.fill(CGRect(x: 0, y: 0, width: 4, height: 4)) }
}

/// A machine that films the pages of its agents, or refuses to.
@MainActor private final class FilmingBrowsers: MachineEvents, MachineRequesting, MachineFeatures {
    let asked = NativeArrival()
    let left = NativeArrival()
    private(set) var watches = 0
    private var watchID: String?
    private let refusal: String?
    private var viewers: [UUID: @MainActor @Sendable (LiveFrame) -> Void] = [:]

    init(refusal: String? = nil) { self.refusal = refusal }

    func answers(_ type: WireRequest) -> Bool { true }

    func request(_ type: WireRequest, payload: JSONValue) async throws -> JSONValue {
        if type == .browserRunWatch {
            watches += 1
            if let refusal { throw MachineClientError.server(code: refusal, message: refusal) }
            watchID = payload["watchId"]?.stringValue
            asked.record()
        }
        if type == .browserRunUnwatch { left.record() }
        return .object([:])
    }

    func subscribeLiveFrames(_ handler: @escaping @MainActor @Sendable (LiveFrame) -> Void) -> () -> Void {
        let id = UUID()
        viewers[id] = handler
        return { [weak self] in self?.viewers[id] = nil }
    }

    func film(_ data: Data, watch: String? = nil) {
        let head: JSONValue = .object(["watchId": .string(watch ?? watchID ?? "")])
        for viewer in viewers.values { viewer(LiveFrame(event: "browserRun.frame", payload: head, data: data)) }
    }
}
