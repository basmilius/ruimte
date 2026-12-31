import RuimtePulsar
import RuimteTransport
import XCTest

@testable import Ruimte

@MainActor
final class ChatProposalTests: XCTestCase {
    private func tunnel(
        _ id: String, chat: String = "chat", action: String = "add", kind: String = "dev", stale: Bool = false,
        createdAt: Double = 2
    ) -> JSONValue {
        .object([
            "proposalId": .string(id), "chatId": .string(chat), "action": .string(action), "kind": .string(kind),
            "hostname": .string("app.example.com"), "port": kind == "mcp" ? .null : .number(5173),
            "origin": .object(["https": .bool(true), "hostHeader": .string("localhost")]),
            "reason": .string("To try it on a phone"), "stale": .bool(stale), "createdAt": .number(createdAt),
            "expiresAt": .number(createdAt + 600),
        ])
    }

    private func project(_ id: String, chat: String = "chat", createdAt: Double = 1) -> JSONValue {
        .object([
            "proposalId": .string(id), "chatId": .string(chat), "name": .string("Garden planner"),
            "folder": .string("/Users/person/Garden"), "reason": .string("It has grown into an app"),
            "createdAt": .number(createdAt), "expiresAt": .number(createdAt + 600),
        ])
    }

    private func card(_ value: JSONValue) throws -> ChatProposal {
        try XCTUnwrap(ChatProposal(tunnel: value.decoded(as: TunnelProposal.self)))
    }

    func testTheStoreReadsBothListsAndKeepsOnlyTheCardsItCanName() async throws {
        let machine = ProposalMachine(answering: [.chatProposals, .tunnelProposals])
        machine.lists[.chatProposals] = .object(["proposals": .array([project("p1"), project("p2", chat: "other")])])
        machine.lists[.tunnelProposals] = .object([
            "proposals": .array([
                tunnel("t1"), tunnel("t2", action: "rename"), .object(["proposalId": .string("broken")]),
            ])
        ])
        let store = ProposalStore(client: machine)
        store.start()
        defer { store.stop() }
        let read = await waitUntil(timeout: .seconds(1)) { !store.projects.isEmpty && !store.tunnels.isEmpty }
        XCTAssertTrue(read, "Both lists reach the store")

        XCTAssertEqual(Set(machine.sent.map(\.0)), [.chatProposals, .tunnelProposals])
        XCTAssertEqual(store.tunnels.map(\.proposalId), ["t1", "t2"], "a card that does not decode stays out alone")
        XCTAssertEqual(
            store.cards(for: "chat").map(\.id), ["project:p1", "tunnel:t1"],
            "a change this app has no words for stays out, and the oldest card leads")
        guard case .project(let proposal) = store.cards(for: "chat").first else {
            return XCTFail("The project card is missing")
        }
        XCTAssertEqual(proposal.folder, "/Users/person/Garden")
    }

    func testAFailedFirstReadIsReadAgainWhenAChatShowsItsCards() async throws {
        let machine = ProposalMachine(answering: [.chatProposals, .tunnelProposals])
        machine.lists[.chatProposals] = .object(["proposals": .array([project("p1")])])
        machine.lists[.tunnelProposals] = .object(["proposals": .array([tunnel("t1")])])
        machine.failing = [.chatProposals, .tunnelProposals]
        let store = ProposalStore(client: machine)
        store.start()
        defer { store.stop() }
        let failed = await waitUntil(timeout: .seconds(1)) { store.unread == [.chatProposals, .tunnelProposals] }
        XCTAssertTrue(failed, "Both failed reads reach the store")
        await store.readAgainIfFailed()
        XCTAssertTrue(store.cards(for: "chat").isEmpty)

        machine.failing = []
        await store.readAgainIfFailed()
        XCTAssertEqual(store.cards(for: "chat").map(\.id), ["project:p1", "tunnel:t1"])
        XCTAssertTrue(store.unread.isEmpty)
        let reads = machine.sent.count
        await store.readAgainIfFailed()
        XCTAssertEqual(machine.sent.count, reads, "a store that read everything asks nothing again")
    }

    func testAListThatFailedIsAskedAgainWhileTheOtherListIsStillOnItsWay() async throws {
        let machine = ProposalMachine(answering: [.chatProposals, .tunnelProposals])
        machine.lists[.chatProposals] = .object(["proposals": .array([project("p1")])])
        machine.lists[.tunnelProposals] = .object(["proposals": .array([tunnel("t1")])])
        machine.failing = [.chatProposals]
        machine.suspended = [.tunnelProposals]
        let store = ProposalStore(client: machine)
        store.start()
        defer { store.stop() }
        let failed = await waitUntil(timeout: .seconds(1)) { !store.unread.isEmpty }
        XCTAssertTrue(failed, "The failed project read reaches the store")

        machine.failing = []
        let retry = Task { await store.readAgainIfFailed() }
        await Task.yield()
        machine.resume(.tunnelProposals)
        await retry.value

        XCTAssertEqual(store.cards(for: "chat").map(\.id).first, "project:p1")
        XCTAssertFalse(store.unread.contains(.chatProposals))
    }

    func testACardShowsWhileTheListsBeforeItAreStillOnTheirWay() async {
        let machine = ProposalMachine(answering: [.chatProposals, .tunnelProposals])
        machine.lists[.tunnelProposals] = .object(["proposals": .array([tunnel("t1")])])
        machine.suspended = [.chatProposals]
        let store = ProposalStore(client: machine)
        store.start()
        defer {
            machine.resume(.chatProposals)
            store.stop()
        }
        let shown = await waitUntil(timeout: .seconds(1)) { !store.tunnels.isEmpty }
        XCTAssertTrue(shown, "The tunnel card waited on the list of projects")
    }

    func testAListAnEventBringsIsNoLongerUnread() async {
        let machine = ProposalMachine(answering: [.chatProposals])
        machine.failing = [.chatProposals]
        let store = ProposalStore(client: machine)
        store.start()
        defer { store.stop() }
        let failed = await waitUntil(timeout: .seconds(1)) { !store.unread.isEmpty }
        XCTAssertTrue(failed, "The failed read reaches the store")
        machine.emit(.chatProposals, .object(["proposals": .array([project("p1")])]))
        XCTAssertEqual(store.cards(for: "chat").map(\.id), ["project:p1"])
        XCTAssertTrue(store.unread.isEmpty)
    }

    func testEventsReplaceTheWholeList() throws {
        let machine = ProposalMachine(answering: [])
        let store = ProposalStore(client: machine)
        store.start()
        defer { store.stop() }
        machine.emit(.tunnelProposals, .object(["proposals": .array([tunnel("t1")])]))
        machine.emit(.chatProposals, .object(["proposals": .array([project("p1")])]))
        XCTAssertEqual(store.cards(for: "chat").map(\.id), ["project:p1", "tunnel:t1"])
        machine.emit(.tunnelProposals, .object(["proposals": .array([])]))
        XCTAssertEqual(store.cards(for: "chat").map(\.id), ["project:p1"])
    }

    func testAnOlderMachineIsNotAskedForCards() async {
        let machine = ProposalMachine(answering: [])
        let store = ProposalStore(client: machine)
        store.start()
        defer { store.stop() }
        await Task.yield()
        await Task.yield()
        XCTAssertTrue(machine.sent.isEmpty)
        XCTAssertTrue(store.cards(for: "chat").isEmpty)
    }

    func testThePhoneConfirmsAndDeclinesATunnelCard() throws {
        let both: (WireRequest) -> Bool = { [.tunnelProposalDecline, .tunnelProposalConfirm].contains($0) }
        let actions = try card(tunnel("t1")).actions(answers: both)
        XCTAssertEqual(actions, ChatProposalActions(declines: true, confirms: true, note: nil))

        let stale = try card(tunnel("t1", stale: true)).actions(answers: both)
        XCTAssertEqual(
            stale, ChatProposalActions(declines: true, confirms: false, note: nil), "a stale card says so itself")

        let proposal = try ChatProposal.project(project("p1").decoded(as: ProjectProposal.self))
        XCTAssertEqual(
            proposal.actions { $0 == .chatProposalDecline },
            ChatProposalActions(declines: true, confirms: false, note: "Make it a project in Ruimte on the machine."))
    }

    func testACardOfAMachineWithoutDeclineHasNoActions() throws {
        let actions = try card(tunnel("t1")).actions { _ in false }
        XCTAssertEqual(
            actions,
            ChatProposalActions(
                declines: false, confirms: false,
                note: "Answer this in Ruimte on the machine, or update Ruimte to answer here."))
    }

    func testConfirmSendsTheCardsIdAndHidesIt() async throws {
        let machine = ProposalMachine(answering: [.tunnelProposalConfirm])
        machine.replies[.tunnelProposalConfirm] = .object(["accepted": .bool(true)])
        let tunnelCard = try card(tunnel("t1"))
        let answers = ChatProposalAnswers()
        answers.update([tunnelCard])

        await answers.answer(tunnelCard, .confirm, client: machine)

        XCTAssertEqual(machine.sent.map(\.0), [.tunnelProposalConfirm])
        XCTAssertEqual(machine.sent.map(\.1), [.object(["proposalId": .string("t1")])])
        XCTAssertTrue(answers.cards.isEmpty)
    }

    func testAnOlderMachineThatRefusesTheConfirmSaysWhere() async throws {
        let machine = ProposalMachine(answering: [.tunnelProposalConfirm])
        machine.failure = MachineClientError.server(
            code: "forbidden", message: "Only a person on this machine may ask this")
        let tunnelCard = try card(tunnel("t1"))
        let answers = ChatProposalAnswers()
        answers.update([tunnelCard])

        await answers.answer(tunnelCard, .confirm, client: machine)

        XCTAssertEqual(
            answers.errors[tunnelCard.id], "Update Ruimte on the machine to confirm here, or confirm it there.")
        XCTAssertEqual(answers.cards, [tunnelCard])
    }

    private func merge(_ id: String, strategy: String = "merge", stale: Bool = false, createdAt: Double = 3)
        -> JSONValue
    {
        .object([
            "proposalId": .string(id), "chatId": .string("chat"), "branch": .string("lexer"), "into": .string("main"),
            "target": .string("/Users/person/repo"), "strategy": .string(strategy),
            "hooks": .array([
                .object([
                    "name": .string("post-merge"), "events": .array([.string("post-merge")]),
                    "path": .string("/Users/person/repo/.git/hooks/post-merge"),
                ]),
                .object([
                    "name": .string("lint"), "events": .array([.string("post-merge")]),
                    "command": .string("npx lint"),
                ]),
            ]),
            "stale": .bool(stale), "createdAt": .number(createdAt), "expiresAt": .number(createdAt + 600),
        ])
    }

    func testTheStoreKeepsTheMergeCardsItCanNameAndThePhoneAnswersThem() async throws {
        let machine = ProposalMachine(answering: [
            .gitMergeProposals, .gitMergeProposalConfirm, .gitMergeProposalDecline,
        ])
        machine.lists[.gitMergeProposals] = .object([
            "proposals": .array([merge("m1"), merge("m2", strategy: "octopus")])
        ])
        machine.replies[.gitMergeProposalConfirm] = .object(["accepted": .bool(true)])
        let store = ProposalStore(client: machine)
        store.start()
        defer { store.stop() }
        let read = await waitUntil(timeout: .seconds(1)) { !store.merges.isEmpty }
        XCTAssertTrue(read, "The merge list reaches the store")

        let cards = store.cards(for: "chat")
        XCTAssertEqual(cards.map(\.id), ["merge:m1"], "a strategy this app cannot name stays out")
        let card = try XCTUnwrap(cards.first)
        XCTAssertEqual(card.heading, "Merge lexer into main")
        XCTAssertEqual(
            card.actions(answers: machine.answers), ChatProposalActions(declines: true, confirms: true, note: nil))

        let stale = try XCTUnwrap(ChatProposal(merge: merge("m3", stale: true).decoded(as: MergeProposal.self)))
        XCTAssertEqual(
            stale.actions(answers: machine.answers), ChatProposalActions(declines: true, confirms: false, note: nil))

        let answers = ChatProposalAnswers()
        answers.update(cards)
        await answers.answer(card, .confirm, client: machine)

        XCTAssertEqual(machine.sent.last?.0, .gitMergeProposalConfirm)
        XCTAssertEqual(machine.sent.last?.1, .object(["proposalId": .string("m1")]))
        XCTAssertTrue(answers.cards.isEmpty)
    }

    func testALaunchCardStandsUnderItsChatAndTheYesSendsItsId() async throws {
        func launch(_ id: String, chat: String?, restart: Bool = false, changed: Bool = false) -> JSONValue {
            var card: [String: JSONValue] = [
                "requestId": .string(id), "projectId": .string("p"), "launchId": .string("dev"),
                "name": .string("dev\u{202e}"), "held": .array([]), "restart": .bool(restart),
                "changed": .bool(changed), "createdAt": .number(1), "expiresAt": .number(2),
            ]
            if let chat { card["chatId"] = .string(chat) }
            return .object(card)
        }
        let machine = ProposalMachine(answering: [.launchApprove, .launchDecline])
        machine.replies[.launchApprove] = .object(["accepted": .bool(true)])
        let store = ProposalStore(client: machine)
        store.setLaunches(
            LaunchApprovals(
                approvals: .array([
                    launch("l1", chat: "chat", restart: true), launch("l2", chat: "chat", changed: true),
                    launch("l3", chat: nil),
                ])))

        let cards = store.cards(for: "chat")
        XCTAssertEqual(cards.map(\.id), ["launch:l1", "launch:l2"])
        XCTAssertEqual(store.launchCards(ofProject: "p").map(\.requestId), ["l3"])
        let card = try XCTUnwrap(cards.first)
        XCTAssertEqual(card.heading, "Run dev<U+202E> on this machine?")
        XCTAssertEqual(card.label(.confirm, sending: false), "Approve and restart")
        XCTAssertEqual(
            card.actions(answers: machine.answers), ChatProposalActions(declines: true, confirms: true, note: nil))
        XCTAssertEqual(
            cards.last?.actions(answers: machine.answers),
            ChatProposalActions(declines: true, confirms: false, note: nil))

        let answers = ChatProposalAnswers()
        answers.update(cards)
        let reply = await answers.answer(card, .confirm, client: machine)
        XCTAssertNotNil(reply)
        XCTAssertEqual(machine.sent.last?.0, .launchApprove)
        XCTAssertEqual(machine.sent.last?.1, .object(["requestId": .string("l1")]))
        XCTAssertEqual(answers.cards.map(\.id), ["launch:l2"])
    }

    func testAYesFromHomeFollowsTheStartOfAProjectThisPhoneDoesNotHaveOpen() async throws {
        let approval = try JSONValue.object([
            "requestId": .string("l1"), "projectId": .string("elsewhere"), "launchId": .string("dev"),
            "name": .string("Dev"), "held": .array([]), "restart": .bool(false), "changed": .bool(false),
            "createdAt": .number(1), "expiresAt": .number(2),
        ]).decoded(as: LaunchApproval.self)
        let busy: JSONValue = .object([
            "projectId": .string("elsewhere"), "launchId": .string("web"), "port": .number(5173),
        ])
        let outcomes: [JSONValue] = [
            .object(["accepted": .bool(true), "start": .object(["outcome": .string("busy"), "busy": busy])]),
            .object(["accepted": .bool(true), "failed": .string("No such folder")]),
        ]
        for outcome in outcomes {
            let machine = ProposalMachine(answering: [.launchApprove, .launchDecline])
            machine.replies[.launchApprove] = outcome
            let store = ProposalStore(client: machine)
            let followUp = LaunchFollowUp()

            await followUp.answer(.launch(approval), .confirm, store: store, client: machine)

            XCTAssertTrue(followUp.isActive)
            XCTAssertFalse(machine.sent.contains { $0.0 == .projectOpen })
        }
    }

    func testHeadingsFollowTheChange() throws {
        XCTAssertEqual(try card(tunnel("t", action: "add")).heading, "Add app.example.com → port 5173")
        XCTAssertEqual(try card(tunnel("t", action: "on", kind: "mcp")).heading, "Turn on app.example.com → Ruimte MCP")
        XCTAssertEqual(try card(tunnel("t", action: "off")).heading, "Turn off app.example.com")
        XCTAssertEqual(try card(tunnel("t", action: "remove")).heading, "Remove app.example.com")
    }

    func testDeclineSendsTheCardsIdAndHidesItWhileTheMachineListsIt() async throws {
        let machine = ProposalMachine(answering: [.tunnelProposalDecline, .chatProposalDecline])
        machine.replies[.tunnelProposalDecline] = .object(["accepted": .bool(true)])
        machine.replies[.chatProposalDecline] = .object(["accepted": .bool(true)])
        let tunnelCard = try card(tunnel("t1"))
        let projectCard = try ChatProposal.project(project("p1").decoded(as: ProjectProposal.self))
        let answers = ChatProposalAnswers()
        answers.update([projectCard, tunnelCard])

        await answers.answer(tunnelCard, .decline, client: machine)
        await answers.answer(projectCard, .decline, client: machine)

        XCTAssertEqual(machine.sent.map(\.0), [.tunnelProposalDecline, .chatProposalDecline])
        XCTAssertEqual(
            machine.sent.map(\.1), [.object(["proposalId": .string("t1")]), .object(["proposalId": .string("p1")])])
        XCTAssertTrue(answers.cards.isEmpty)
        XCTAssertTrue(answers.errors.isEmpty)
    }

    func testAFailedDeclineShowsOnItsCard() async throws {
        let machine = ProposalMachine(answering: [.tunnelProposalDecline])
        machine.replies[.tunnelProposalDecline] = .object(["accepted": .bool(false)])
        let tunnelCard = try card(tunnel("t1"))
        let answers = ChatProposalAnswers()
        answers.update([tunnelCard])

        await answers.answer(tunnelCard, .decline, client: machine)
        XCTAssertEqual(answers.errors[tunnelCard.id], "Already answered or expired")
        XCTAssertEqual(answers.cards, [tunnelCard])

        machine.failure = MachineClientError.server(code: "internal", message: "The machine could not answer")
        await answers.answer(tunnelCard, .decline, client: machine)
        XCTAssertEqual(answers.errors[tunnelCard.id], "The machine could not answer")
        XCTAssertTrue(answers.sending.isEmpty)
    }

    func testACardAnsweredOnHomeLeavesItsChatTooAndOneAnsweredElsewhereLeavesBoth() async throws {
        let machine = ProposalMachine(answering: [.tunnelProposalDecline])
        machine.replies[.tunnelProposalDecline] = .object(["accepted": .bool(true)])
        let store = ProposalStore(client: machine)
        store.setTunnels(TunnelProposals(proposals: .array([tunnel("t1"), tunnel("t2", chat: "other")])))
        XCTAssertEqual(store.waiting.map(\.id), ["tunnel:t1", "tunnel:t2"])

        let card = try XCTUnwrap(store.cards(for: "chat").first)
        await store.proposalAnswers.answer(card, .decline, client: machine)
        XCTAssertTrue(store.cards(for: "chat").isEmpty, "the machine still lists it, but it was answered here")
        XCTAssertEqual(store.waiting.map(\.id), ["tunnel:t2"])

        store.setTunnels(TunnelProposals(proposals: .array([])))
        XCTAssertTrue(store.waiting.isEmpty)
    }

    func testAnAnswerOnItsWayHoldsOnlyItsOwnCard() async throws {
        let machine = ProposalMachine(answering: [.tunnelProposalDecline, .chatProposalDecline])
        machine.replies[.tunnelProposalDecline] = .object(["accepted": .bool(true)])
        machine.replies[.chatProposalDecline] = .object(["accepted": .bool(true)])
        machine.suspended = [.tunnelProposalDecline]
        let slow = try card(tunnel("t1"))
        let other = try ChatProposal.project(project("p1").decoded(as: ProjectProposal.self))
        let answers = ChatProposalAnswers()
        answers.update([slow, other])

        let first = Task { await answers.answer(slow, .decline, client: machine) }
        let asked = await waitUntil(timeout: .seconds(1)) { answers.sending[slow.id] != nil }
        XCTAssertTrue(asked)
        await answers.answer(other, .decline, client: machine)
        XCTAssertEqual(answers.cards, [slow], "a card of another chat is answered meanwhile")

        machine.resume(.tunnelProposalDecline)
        _ = await first.value
        XCTAssertTrue(answers.cards.isEmpty)
    }

    func testACardAskedAgainReplacesTheOldOne() async throws {
        let machine = ProposalMachine(answering: [.tunnelProposalDecline])
        machine.replies[.tunnelProposalDecline] = .object(["accepted": .bool(false)])
        let first = try card(tunnel("t1"))
        let again = try card(tunnel("t2", createdAt: 3))
        let answers = ChatProposalAnswers()
        answers.update([first])
        await answers.answer(first, .decline, client: machine)
        XCTAssertNotNil(answers.errors[first.id])

        answers.update([again])
        XCTAssertEqual(answers.cards, [again])
        XCTAssertTrue(answers.errors.isEmpty, "what was kept for the old card goes with it")
    }

    func testAnAppAnAgentWantsIsAnsweredForThisTimeForGoodOrNotAtAll() async throws {
        func approval(_ id: String, node: String) -> JSONValue {
            .object([
                "requestId": .string(id), "nodeId": .string(node), "surface": .string("chat"),
                "nodeTitle": .string("Bugs"), "projectId": .string("p"), "projectName": .string("Ruimte"),
                "app": .object(["name": .string("Mail"), "bundleId": .string("com.apple.mail")]),
                "command": .string("state"), "createdAt": .number(1), "expiresAt": .number(600),
            ])
        }
        let machine = ProposalMachine(answering: [.computerApprovals, .computerAnswer])
        machine.lists[.computerApprovals] = .object([
            "approvals": .array([
                approval("a1", node: "chat"), approval("a2", node: "chat"), approval("a3", node: "chat"),
                approval("a4", node: "terminal"), .object(["requestId": .string("broken")]),
            ])
        ])
        machine.replies[.computerAnswer] = .object(["accepted": .bool(true)])
        let store = ProposalStore(client: machine)
        store.start()
        defer { store.stop() }
        let read = await waitUntil(timeout: .seconds(1)) { !store.apps.isEmpty }
        XCTAssertTrue(read, "The app cards reach the store")
        let cards = store.cards(for: "chat")
        XCTAssertEqual(cards.map(\.id), ["computer:a1", "computer:a2", "computer:a3"])
        XCTAssertEqual(store.waiting.count, 4, "the card of a terminal waits on Home")

        for (card, answer) in zip(cards, [ChatProposalAnswer.confirm, .always, .decline]) {
            await store.proposalAnswers.answer(card, answer, client: machine)
        }
        XCTAssertEqual(
            machine.sent.filter { $0.0 == .computerAnswer }.map { $0.1["choice"]?.stringValue },
            ["once", "always", "deny"])
        XCTAssertTrue(store.cards(for: "chat").isEmpty)
    }

    func testAnAddressAnAgentWantsIsAllowedOrNot() async throws {
        func approval(_ id: String) -> JSONValue {
            .object([
                "requestId": .string(id), "sessionId": .string("s-\(id)"), "nodeId": .string("chat"),
                "nodeTitle": .string("Bugs"), "projectId": .string("p"), "projectName": .string("Ruimte"),
                "host": .string("example.com"), "createdAt": .number(1), "expiresAt": .number(600),
            ])
        }
        let machine = ProposalMachine(answering: [.browserRunStatus, .browserRunAnswer])
        machine.lists[.browserRunStatus] = .object([
            "sessions": .array([]),
            "approvals": .array([approval("a1"), approval("a2"), .object(["requestId": .string("broken")])]),
        ])
        machine.replies[.browserRunAnswer] = .object(["accepted": .bool(true)])
        let store = ProposalStore(client: machine)
        store.start()
        defer { store.stop() }
        let read = await waitUntil(timeout: .seconds(1)) { !store.browsers.isEmpty }
        XCTAssertTrue(read, "The browser cards reach the store")
        let cards = store.cards(for: "chat")
        XCTAssertEqual(cards.map(\.id), ["browser:a1", "browser:a2"])
        XCTAssertTrue(cards[0].heading.contains("example.com"))

        await store.proposalAnswers.answer(cards[0], .confirm, client: machine)
        await store.proposalAnswers.answer(cards[1], .decline, client: machine)
        let sent = machine.sent.filter { $0.0 == .browserRunAnswer }.map(\.1)
        XCTAssertEqual(sent.map { $0["requestId"]?.stringValue }, ["a1", "a2"])
        XCTAssertEqual(sent.map { $0["allow"]?.boolValue }, [true, false])
        XCTAssertTrue(store.cards(for: "chat").isEmpty)
    }
}

@MainActor private final class ProposalMachine: MachineRequesting, MachineFeatures {
    let answering: Set<WireRequest>
    var lists: [WireRequest: JSONValue] = [:]
    var replies: [WireRequest: JSONValue] = [:]
    var failure: Error?
    var failing: Set<WireRequest> = []
    var suspended: Set<WireRequest> = []
    private var waiting: [WireRequest: CheckedContinuation<Void, Never>] = [:]
    private(set) var sent: [(WireRequest, JSONValue)] = []
    private var handlers: [WireEvent: @MainActor @Sendable (JSONValue) -> Void] = [:]

    init(answering: Set<WireRequest>) { self.answering = answering }

    func answers(_ type: WireRequest) -> Bool { answering.contains(type) }

    func emit(_ event: WireEvent, _ payload: JSONValue) { handlers[event]?(payload) }

    /// Lets a suspended request answer, or keeps one that was not asked yet from waiting.
    func resume(_ type: WireRequest) {
        suspended.remove(type)
        waiting.removeValue(forKey: type)?.resume()
    }

    func request(_ type: WireRequest, payload: JSONValue) async throws -> JSONValue {
        sent.append((type, payload))
        if suspended.contains(type) {
            await withCheckedContinuation { waiting[type] = $0 }
        }
        if let failure { throw failure }
        if failing.contains(type) { throw URLError(.timedOut) }
        return lists[type] ?? replies[type] ?? .object([:])
    }

    func subscribe(_ event: WireEvent, handler: @escaping @MainActor @Sendable (JSONValue) -> Void) -> () -> Void {
        handlers[event] = handler
        return {}
    }
}
