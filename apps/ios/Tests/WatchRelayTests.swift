import RuimtePulsar
import RuimteTransport
import RuimteWatchLink
import XCTest

@testable import Ruimte

/// The rules of an answer from the watch, against a machine that answers from a table.
@MainActor final class WatchRelayTests: XCTestCase {
    private static let noon = Date(timeIntervalSince1970: 1_800_000_000)
    private var clock = WatchRelayTests.noon
    private var defaults: UserDefaults!
    private let suite = "ruimte.watch-relay-tests"

    override func setUp() async throws {
        defaults = UserDefaults(suiteName: suite)
        defaults.removePersistentDomain(forName: suite)
        clock = Self.noon
    }

    override func tearDown() async throws { defaults.removePersistentDomain(forName: suite) }

    private func approval(_ fields: [String: JSONValue] = ["command": .string("bun run build")]) -> JSONValue {
        var approval: [String: JSONValue] = [
            "toolName": .string("Bash"), "subject": .string("bun run build"), "description": .string("Build the app"),
            "canAllowAlways": .bool(true),
        ]
        approval.merge(fields) { _, new in new }
        return .object([
            "requestId": .string("r1"), "itemId": .string("i1"), "kind": .string("approval"),
            "createdAt": .number(5), "approval": .object(approval),
        ])
    }

    private func question(count: Int = 1) -> JSONValue {
        let one = JSONValue.object([
            "id": .string("q"), "header": .string("Backoff"), "question": .string("Which backoff?"),
            "choices": .array([.object(["label": .string("None"), "description": .string("")])]),
            "multiSelect": .bool(false),
        ])
        return .object([
            "requestId": .string("r1"), "itemId": .string("i1"), "kind": .string("question"),
            "createdAt": .number(5), "question": .object(["questions": .array(Array(repeating: one, count: count))]),
        ])
    }

    private func machine(_ requests: [JSONValue], chatID: String = "chat") -> ScriptedMachine {
        ScriptedMachine([
            .chatList: { _ in
                .object([
                    "chats": .array([ChatWire.info(["chatId": .string(chatID), "requests": .array(requests)])])
                ])
            },
            .chatSend: { _ in .object(["queued": .bool(false)]) },
        ])
    }

    private func reference(_ request: JSONValue, chatID: String = "chat") throws -> WatchRequestReference {
        let read = try XCTUnwrap(ChatWire.info(["requests": .array([request])]).chatInfo.requests?.first)
        return WatchRequestReference(
            machineID: "mac", chatID: chatID, requestID: "r1",
            revision: WatchState.revision(of: try XCTUnwrap(NowRequest(read))))
    }

    private func command(_ action: WatchCommand.Action, id: String = "c1") -> WatchCommand {
        WatchCommand(id: id, action: action, issuedAt: Self.noon)
    }

    private func allow(_ request: JSONValue, _ decision: WatchDecision = .allow, id: String = "c1") throws
        -> WatchCommand
    {
        command(.approve(WatchApprove(request: try reference(request), decision: decision)), id: id)
    }

    private func desk(
        _ machine: ScriptedMachine?, signedIn: Bool = true, sleep: (@Sendable (Duration) async throws -> Void)? = nil
    )
        -> WatchDesk
    {
        WatchDesk(
            machines: FakeMachines(client: machine, account: signedIn), ledger: WatchLedger(defaults: defaults),
            now: { [unowned self] in clock },
            sleep: sleep ?? { _ in try await Task.sleep(for: .seconds(3_600)) })
    }

    // MARK: Chats

    private func thread(_ items: [JSONValue]) -> JSONValue {
        .object(["info": ChatWire.info(), "items": .array(items)])
    }

    private func said(_ kind: String, _ text: String, parent: JSONValue = .null) -> JSONValue {
        var item: [String: JSONValue] = [
            "id": .string(UUID().uuidString), "createdAt": .number(1), "turnId": .null, "kind": .string(kind),
            "text": .string(text),
        ]
        if kind == "assistant" {
            item["streaming"] = .bool(false)
            item["parentToolUseId"] = parent
        }
        return .object(item)
    }

    func testAChatGivesTheLastQuestionAndTheLastAnswerAndIsLeftAgain() async throws {
        let machine = machine([])
        machine.answers[.chatAttach] = { [unowned self] _ in
            thread([
                said("user", "First"), said("assistant", "Old"), said("user", "Second"), said("assistant", "Looking"),
                said("assistant", "Done"), said("assistant", "From a subagent", parent: .string("tool")),
            ])
        }
        let machines = FakeMachines(client: machine, account: true)
        let desk = WatchDesk(machines: machines, ledger: WatchLedger(defaults: defaults))
        let read = await desk.read(WatchChatRead(machineID: "mac", chatID: "chat"), for: "c1")
        XCTAssertEqual(read.outcome, .done)
        XCTAssertEqual(read.chat, WatchChat(asked: "Second", answered: "Done"))
        XCTAssertEqual(machine.requests, [.chatList, .chatAttach, .chatDetach])
        XCTAssertEqual(machines.read, ["chat"])

        let gone = await desk.read(WatchChatRead(machineID: "mac", chatID: "terminal"), for: "c2")
        XCTAssertEqual(gone.outcome, .refused)
        XCTAssertNil(gone.chat)
    }

    func testAnAnswerKeepsItsProseAndSaysWhatWasLeftOut() {
        let whole = WatchProse.readable("## Result\n\n- **One**\n- Two", limit: 100)
        XCTAssertEqual(whole.text, "**Result**\n\n• **One**\n• Two")
        XCTAssertFalse(whole.shortened)

        let code = WatchProse.readable("Before\n\n```swift\nlet x = 1\n```\n\n| a | b |\n\nAfter", limit: 100)
        XCTAssertEqual(code.text, "Before\n\nAfter")
        XCTAssertTrue(code.shortened)

        let long = WatchProse.readable("one two three", limit: 9)
        XCTAssertEqual(long.text, "one two…")
        XCTAssertTrue(long.shortened)
    }

    // MARK: Decisions

    func testAnApprovalIsReadAgainAndThenAllowed() async throws {
        let machine = machine([approval()])
        let outcome = await desk(machine).perform(try allow(approval()))
        XCTAssertEqual(outcome, .done)
        XCTAssertEqual(machine.requests, [.chatList, .chatApprove])
        XCTAssertEqual(
            machine.sent.last?.payload,
            .object(["chatId": .string("chat"), "requestId": .string("r1"), "decision": .string("allow")]))
    }

    func testARequestThatSaysSomethingElseByNowIsRefused() async throws {
        let machine = machine([approval(["command": .string("rm -rf build")])])
        let outcome = await desk(machine).perform(try allow(approval()))
        XCTAssertEqual(outcome, .changed)
        XCTAssertEqual(machine.requests, [.chatList])
    }

    func testARequestThatIsGoneCountsAsAnswered() async throws {
        let gone = machine([])
        let outcome = await desk(gone).perform(try allow(approval()))
        XCTAssertEqual(outcome, .answered)
        XCTAssertEqual(gone.requests, [.chatList])

        let raced = machine([approval()])
        raced.refusals[.chatApprove] = "request-not-found"
        let late = await desk(raced).perform(try allow(approval(), id: "c2"))
        XCTAssertEqual(late, .answered)
    }

    func testACommandThatComesTooLateReachesNoMachine() async throws {
        let machine = machine([approval()])
        clock = Self.noon.addingTimeInterval(WatchLink.answerWindow)
        let outcome = await desk(machine).perform(try allow(approval()))
        XCTAssertEqual(outcome, .expired)
        XCTAssertEqual(machine.requests, [])
    }

    func testACommandThatExpiresWhileTheRequestIsReadIsNotSent() async throws {
        let machine = machine([approval()])
        let answer = machine.answers[.chatList]
        machine.answers[.chatList] = { [unowned self] payload in
            clock = Self.noon.addingTimeInterval(WatchLink.answerWindow)
            return try answer?(payload) ?? .null
        }
        let outcome = await desk(machine).perform(try allow(approval()))
        XCTAssertEqual(outcome, .expired)
        XCTAssertEqual(machine.requests, [.chatList])
    }

    func testAShortenedApprovalCanOnlyBeDenied() async throws {
        let shortened = [
            approval(["command": .string("bun run"), "truncated": .bool(true)]),
            approval(["path": .string("a.ts"), "diff": .string("+a"), "files": .number(3)]),
            approval(["path": .string("…/deep/a.ts"), "diff": .string("+a")]),
            approval(["path": .string("a.ts")]),
            approval(["toolName": .string("mcp__db__drop"), "subject": .string("orders")]),
        ]
        for request in shortened {
            defaults.removePersistentDomain(forName: suite)
            let machine = machine([request])
            let allowed = await desk(machine).perform(try allow(request))
            XCTAssertEqual(allowed, .incomplete)
            XCTAssertEqual(machine.requests, [.chatList])
            let denied = await desk(machine).perform(try allow(request, .deny, id: "c2"))
            XCTAssertEqual(denied, .done)
        }
    }

    func testAReasonGoesToTheWatchAndIsPartOfWhatWasRead() throws {
        let plain = try XCTUnwrap(NowRequest(approval(["path": .string("a.ts"), "diff": .string("+a")])))
        let outside = try XCTUnwrap(
            NowRequest(
                approval(["path": .string("a.ts"), "diff": .string("+a"), "reason": .string("Leads to /b.ts.")])))
        XCTAssertEqual(WatchState.watchApproval(try XCTUnwrap(outside.approval)).reason, "Leads to /b.ts.")
        XCTAssertNotEqual(WatchState.revision(of: plain), WatchState.revision(of: outside))
    }

    func testATerminalIsNeverAnswered() async throws {
        let machine = machine([approval()])
        let desk = desk(machine)
        let decision = command(
            .approve(WatchApprove(request: try reference(approval(), chatID: "terminal"), decision: .allow)))
        let decided = await desk.perform(decision)
        XCTAssertEqual(decided, .refused)
        let words = command(.send(WatchSend(machineID: "mac", chatID: "terminal", text: "y")), id: "c2")
        let sent = await desk.perform(words)
        XCTAssertEqual(sent, .refused)
        XCTAssertEqual(machine.requests, [.chatList, .chatList])
    }

    func testAnAnswerGoesToTheOneQuestionThatWasShown() async throws {
        let one = machine([question()])
        let answer = WatchAnswer(request: try reference(question()), questionID: "q", text: " None ")
        let outcome = await desk(one).perform(command(.answer(answer)))
        XCTAssertEqual(outcome, .done)
        XCTAssertEqual(one.sent.last?.type, .chatAnswer)
        XCTAssertEqual(one.sent.last?.payload["answers"], .object(["q": .string("None")]))

        let several = machine([question(count: 2)])
        let other = WatchAnswer(request: try reference(question(count: 2)), questionID: "q", text: "None")
        let refused = await desk(several).perform(command(.answer(other), id: "c2"))
        XCTAssertEqual(refused, .refused)
        XCTAssertEqual(several.requests, [.chatList])
    }

    func testAMessageCarriesTheIdOfItsCommand() async throws {
        let machine = machine([])
        let send = WatchSend(machineID: "mac", chatID: "chat", text: "Go ahead")
        let outcome = await desk(machine).perform(command(.send(send)))
        XCTAssertEqual(outcome, .done)
        XCTAssertEqual(machine.sent.last?.type, .chatSend)
        XCTAssertEqual(machine.sent.last?.payload["requestId"], .string("c1"))
    }

    // MARK: Once

    func testARepeatRunsNothingAlsoAfterTheAppStartedAgain() async throws {
        let machine = machine([approval()])
        let command = try allow(approval())
        let first = await desk(machine).perform(command)
        clock = Self.noon.addingTimeInterval(60)
        let second = await desk(machine).perform(command)
        XCTAssertEqual([first, second], [.done, .done])
        XCTAssertEqual(machine.requests, [.chatList, .chatApprove])
    }

    func testARepeatDuringTheFirstRunWaitsForItsOutcome() async throws {
        let machine = machine([approval()])
        machine.hold(.chatApprove)
        let desk = desk(machine)
        let command = try allow(approval())
        async let first = desk.perform(command)
        await machine.waitForRequest(.chatApprove)
        async let second = desk.perform(command)
        machine.release(.chatApprove)
        let outcomes = await [first, second]
        XCTAssertEqual(outcomes, [.done, .done])
        XCTAssertEqual(machine.requests, [.chatList, .chatApprove])
    }

    func testAnAnswerCutOffOnItsWayIsUnconfirmedAndNeverSentAgain() async throws {
        let machine = machine([approval()])
        machine.answers[.chatApprove] = { _ in throw MachineClientError.disconnected }
        let command = try allow(approval())
        let first = await desk(machine).perform(command)
        let again = await desk(machine).perform(command)
        let settled = await desk(machine).settle(command.id)
        XCTAssertEqual([first, again, settled], [.unconfirmed, .unconfirmed, .unconfirmed])
        XCTAssertEqual(machine.requests, [.chatList, .chatApprove])
    }

    func testTheTimeLimitEndsACommandThatStillWaitsForTheMachine() async throws {
        let machine = machine([approval()])
        machine.hold(.chatApprove)
        let desk = desk(machine, sleep: { [machine] _ in await machine.waitForRequest(.chatApprove) })
        let outcome = await desk.perform(try allow(approval()))
        XCTAssertEqual(outcome, .unconfirmed)
        machine.release(.chatApprove)
    }

    func testACommandGivenUpOnIsRefusedWhenItStillArrives() async throws {
        let machine = machine([approval()])
        let command = try allow(approval())
        let settled = await desk(machine).settle(command.id)
        let arrived = await desk(machine).perform(command)
        XCTAssertEqual([settled, arrived], [.expired, .expired])
        XCTAssertEqual(machine.requests, [])
    }

    // MARK: Without a machine

    func testWithoutAMachineOrAnAccountNothingIsKeptForLater() async throws {
        let offline = desk(nil)
        let outcome = await offline.perform(try allow(approval()))
        XCTAssertEqual(outcome, .offline)
        let signedOut = await desk(machine([approval()]), signedIn: false).perform(try allow(approval(), id: "c2"))
        XCTAssertEqual(signedOut, .signedOut)
    }

    func testACommandThisAppDoesNotKnowIsUnsupported() async {
        let machine = machine([])
        let outcome = await desk(machine).perform(command(.unsupported("fs.write")))
        XCTAssertEqual(outcome, .unsupported)
        XCTAssertEqual(machine.requests, [])
    }

    // MARK: The state

    private func board(
        _ requests: [JSONValue], status: AgentStatus = .needsYou, cards: [WaitingCard] = []
    ) throws -> NowBoard {
        let read = ChatWire.info(["requests": .array(requests)]).chatInfo.requests ?? []
        let project = ProjectRowWire.sidebarEntry(
            ProjectRowWire.summary("app", name: "ruimte", opened: 1, scratch: false),
            views: [
                ProjectRowWire.sidebarView("chat", kind: "chat", name: "Release", nodes: []),
                ProjectRowWire.sidebarView("term", kind: "terminal", name: "Review PR", nodes: []),
                ProjectRowWire.sidebarView("busy", kind: "chat", name: "Fix test", nodes: []),
                ProjectRowWire.sidebarView("ended", kind: "chat", name: "Import", nodes: []),
            ]
        ).sidebarEntry
        return NowBoard.build([
            NowMachineInput(
                machineID: "mac", machineName: "Mac Studio", projects: [project],
                attention: NowAttention(
                    statuses: ["chat": status, "term": .needsYou, "busy": .running, "ended": .error],
                    unseen: ["ended"], requests: ["chat": read.compactMap(NowRequest.init)],
                    cards: ["chat": cards],
                    agents: ["chat": ChatAgentIdentity(provider: "claude", model: "opus")],
                    finishedAt: ["ended": 1_800_000_000_000]))
        ])
    }

    func testTheStateHasAPagePerRequestAndNoAnswerForATerminal() throws {
        let mac = WatchMachine(id: "mac", name: "Mac Studio", online: true, readAt: Self.noon)
        let state = WatchState.snapshot(
            board: try board([approval(), question(count: 2)]), machines: [mac], read: ["mac"], last: nil,
            at: Self.noon)
        XCTAssertEqual(state.requests.map(\.kind), [.approval, .phone, .terminal])
        XCTAssertEqual(state.requests[0].approval?.command, "bun run build")
        XCTAssertEqual(state.requests[0].approval?.complete, true)
        XCTAssertEqual(state.requests[0].provider, "claude")
        XCTAssertEqual(state.requests[1].questions, 2)
        XCTAssertNil(state.requests[2].chatID)
        XCTAssertNil(WatchRequestReference(state.requests[2]))
        XCTAssertEqual(state.working.map(\.title), ["Fix test"])
        XCTAssertEqual(state.finished.map(\.failed), [true])
        XCTAssertEqual(state.finished.first?.since, Self.noon)
    }

    func testAFailedTurnAndAPausedChatDoNotReadAsFinishedOnTheWatch() {
        let project = ProjectRowWire.sidebarEntry(
            ProjectRowWire.summary("app", name: "App", opened: 1),
            views: ["failed", "paused", "done"].map { ProjectRowWire.sidebarView($0, kind: "chat") }
        ).sidebarEntry
        let board = NowBoard.build([
            NowMachineInput(
                machineID: "mac", machineName: "Mac Studio", projects: [project],
                attention: NowAttention(
                    statuses: ["failed": .idle, "paused": .idle, "done": .idle],
                    finishedAt: ["failed": 3_000, "paused": 2_000, "done": 1_000],
                    stops: [
                        "failed": .failed(at: 3_000),
                        "paused": .paused(overload: false, resetsAt: nil, resumeAt: 9_000),
                    ]))
        ])
        let mac = WatchMachine(id: "mac", name: "Mac Studio", online: true, readAt: Self.noon)
        let state = WatchState.snapshot(board: board, machines: [mac], read: ["mac"], last: nil, at: Self.noon)
        XCTAssertEqual(state.finished.map(\.nodeID), ["failed", "paused", "done"])
        XCTAssertEqual(state.finished.map(\.failed), [true, nil, nil])
        XCTAssertEqual(state.finished.map(\.paused), [nil, true, nil])
        XCTAssertEqual(state.finished[1].resumesAt, Date(timeIntervalSince1970: 9))
    }

    func testACardIsAPageThatSaysItsKindAndCarriesNothingToAnswer() throws {
        let mac = WatchMachine(id: "mac", name: "Mac Studio", online: true, readAt: Self.noon)
        let cards = try ["s1", "s2"].map { id in
            WaitingCard.secret(
                try JSONValue.object([
                    "requestId": .string(id), "nodeId": .string("chat"), "projectId": .string("app"),
                    "label": .string("Stripe test key"), "reason": .string("To try the checkout"),
                    "replaces": .bool(false), "createdAt": .number(2_000_000), "expiresAt": .number(3_000_000),
                ]).decoded(as: SecretRequest.self))
        }
        let state = WatchState.snapshot(
            board: try board([approval()], cards: cards), machines: [mac], read: ["mac"], last: nil, at: Self.noon)
        XCTAssertEqual(
            Set(state.requests.map(\.id)).count, state.requests.count, "every page has an id of its own")
        let pages = state.requests.filter { $0.line != nil }
        XCTAssertEqual(pages.map(\.kind), [.phone, .phone])
        XCTAssertEqual(pages.map(\.line), ["Asks for a secret", "Asks for a secret"])
        XCTAssertTrue(pages.allSatisfy { WatchRequestReference($0) == nil && $0.nodeID == "chat" })
        XCTAssertEqual(pages.first?.waitingSince, Date(timeIntervalSince1970: 2_000))
        let sent = try String(decoding: JSONEncoder().encode(pages), as: UTF8.self)
        XCTAssertFalse(sent.contains("Stripe") || sent.contains("checkout"))
    }

    func testAMachineThatWasNotReadKeepsWhatTheWatchHadOfIt() throws {
        let online = WatchMachine(id: "mac", name: "Mac Studio", online: true, readAt: Self.noon)
        let last = WatchState.snapshot(
            board: try board([approval()]), machines: [online], read: ["mac"], last: nil, at: Self.noon)
        var away = online
        away.online = false
        let later = WatchState.snapshot(
            board: NowBoard(), machines: [away], read: [], last: last, at: Self.noon.addingTimeInterval(60))
        XCTAssertEqual(later.requests, last.requests)
        XCTAssertEqual(later.machine("mac")?.readAt, Self.noon)

        let removed = WatchState.snapshot(board: NowBoard(), machines: [], read: [], last: last, at: Self.noon)
        XCTAssertTrue(removed.requests.isEmpty && removed.working.isEmpty && removed.finished.isEmpty)
    }

    func testAnAnsweredRequestLeavesTheStateWithoutANewRead() throws {
        let mac = WatchMachine(id: "mac", name: "Mac Studio", online: true, readAt: Self.noon)
        let state = WatchState.snapshot(
            board: try board([approval()]), machines: [mac], read: ["mac"], last: nil, at: Self.noon)
        let answered = try XCTUnwrap(WatchRequestReference(state.requests[0]))
        XCTAssertEqual(state.without(answered).requests.map(\.kind), [.terminal])
    }
}

@MainActor private final class FakeMachines: WatchMachines {
    private let client: ScriptedMachine?
    private let account: Bool

    init(client: ScriptedMachine?, account: Bool) {
        self.client = client
        self.account = account
    }

    private(set) var read: [String] = []

    func signedIn() async -> Bool { account }

    func seen(_ machineID: String, _ chatID: String) async { read.append(chatID) }

    func link(
        _ machineID: String, _ work: @escaping @MainActor (any MachineRequesting) async throws -> WatchOutcome
    ) async throws -> WatchOutcome {
        guard let client else { throw WatchMachineError.offline }
        return try await work(client)
    }
}
